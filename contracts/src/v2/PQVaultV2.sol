// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount, PackedUserOperation} from "account-abstraction/contracts/core/BaseAccount.sol";
import {SIG_VALIDATION_FAILED, SIG_VALIDATION_SUCCESS} from "account-abstraction/contracts/core/Helpers.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {Algorithm, Algorithms} from "./Algorithms.sol";

interface IVerifiers {
    function verifierOf(Algorithm algorithm) external view returns (ISigVerifier);
}

/**
 * @title PQVaultV2
 * @notice An ERC-4337 (EntryPoint v0.9) account whose every operation needs two signatures over the same `userOpHash`:
 *         ECDSA secp256k1 and one post-quantum algorithm. The owner picks that algorithm, and can change it later without
 *         a new address. TESTNET ONLY: the post-quantum verifiers are unaudited.
 * @dev    There is no owner bypass, admin, upgrade or pause. {changeAlgorithm} is an operation like any other, so it
 *         needs both current signatures. It is not a recovery: losing either key locks the vault for good.
 *
 *         `userOp.signature = abi.encode(bytes ecdsaSignature, bytes pqSignature, bytes pqKey)`, where the last two are in
 *         the form that the algorithm's verifier takes. See {Algorithms}.
 */
contract PQVaultV2 is BaseAccount {
    using Algorithms for Algorithm;

    /// @dev r || s || v. The 64-byte EIP-2098 form is refused.
    uint256 private constant ECDSA_SIGNATURE_BYTES = 65;

    bytes32 public constant CHANGE_TYPEHASH = keccak256(
        "ChangeAlgorithm(uint256 chainId,address vault,uint256 changeNumber,bytes32 currentKeyId,uint8 newAlgorithm,bytes32 newKeyId)"
    );

    IEntryPoint private immutable _ENTRY_POINT;

    /// @notice The address that the ECDSA signature must recover to. It never changes.
    address public immutable ecdsaOwner;

    /// @notice The factory, whose fixed list says which verifiers a vault can use.
    IVerifiers public immutable verifiers;

    /// @notice The verifier of the current algorithm.
    ISigVerifier public pqVerifier;

    /// @notice The current post-quantum algorithm.
    Algorithm public algorithm;

    /// @notice How often the algorithm or its key was changed.
    uint64 public changeCount;

    /// @notice keccak256 of the current post-quantum key, in the verifier's form. The key comes with each operation.
    bytes32 public pqKeyId;

    /**
     * @notice Emitted once per operation, during validation, after BOTH signatures verified. The same event as in PQVault.
     * @dev Any contract can emit this event. It proves something only when the emitter was created by the known factory.
     */
    event HybridSignatureVerified(
        bytes32 indexed userOpHash,
        bytes32 indexed pqKeyId,
        address indexed ecdsaSigner,
        address pqVerifier,
        bytes32 ecdsaSignatureHash,
        bytes32 pqSignatureHash
    );

    /// @notice `publicKey` is the new key as its standard encodes it, so that anyone can check `newKeyId`.
    event AlgorithmChanged(
        Algorithm indexed previousAlgorithm, Algorithm indexed newAlgorithm, bytes32 indexed newKeyId, bytes publicKey
    );

    error ZeroOwner();
    error ZeroPqKeyId();
    error SameKey();
    error InvalidPublicKeyLength(uint256 length);
    error NewKeySignatureInvalid();

    /**
     * @param pqKeyId_ keccak256 of the key in the verifier's form. The vault cannot tell whether an honest key is behind
     *                 it. For a malicious key anyone can forge signatures, so the client must derive this value from the
     *                 raw key itself before it deposits.
     */
    constructor(
        IEntryPoint entryPoint_,
        address ecdsaOwner_,
        IVerifiers verifiers_,
        Algorithm algorithm_,
        bytes32 pqKeyId_
    ) {
        if (ecdsaOwner_ == address(0)) revert ZeroOwner();
        if (pqKeyId_ == bytes32(0)) revert ZeroPqKeyId();
        _ENTRY_POINT = entryPoint_;
        ecdsaOwner = ecdsaOwner_;
        verifiers = verifiers_;
        algorithm = algorithm_;
        pqVerifier = verifiers_.verifierOf(algorithm_);
        pqKeyId = pqKeyId_;
    }

    /// @notice Accepts ETH from anyone.
    receive() external payable {}

    /**
     * @notice Replaces the post-quantum algorithm, its key, or both. The address, the ETH and the ECDSA owner stay.
     * @dev    Only the EntryPoint can call this, so both CURRENT keys have approved it. The new key has to sign as well,
     *         which proves that its owner holds it and that the verifier accepts it. Otherwise a mistake here would lock
     *         the vault. As at creation, the client must derive `newKey` from `publicKey` itself.
     * @param newAlgorithm    The algorithm to use from the next operation on.
     * @param publicKey       The new key as its standard encodes it. It is only published in the event.
     * @param newKey          The new key in the verifier's form.
     * @param newKeySignature The new key's signature over {changeHash}.
     */
    function changeAlgorithm(
        Algorithm newAlgorithm,
        bytes calldata publicKey,
        bytes calldata newKey,
        bytes calldata newKeySignature
    ) external {
        _requireFromEntryPoint();
        if (publicKey.length != newAlgorithm.rawKeyBytes()) revert InvalidPublicKeyLength(publicKey.length);
        bytes32 newKeyId = keccak256(newKey);
        if (newKeyId == pqKeyId) revert SameKey();
        ISigVerifier newVerifier = verifiers.verifierOf(newAlgorithm);
        if (
            newKey.length != newAlgorithm.keyBytes() || newKeySignature.length != newAlgorithm.signatureBytes()
                || newVerifier.verify(newKey, changeHash(newAlgorithm, newKeyId), newKeySignature)
                    != ISigVerifier.verify.selector
        ) revert NewKeySignatureInvalid();

        emit AlgorithmChanged(algorithm, newAlgorithm, newKeyId, publicKey);
        algorithm = newAlgorithm;
        pqVerifier = newVerifier;
        pqKeyId = newKeyId;
        ++changeCount;
    }

    /// @notice What the new key signs for {changeAlgorithm}. It is good for one change of this vault on this chain only.
    function changeHash(Algorithm newAlgorithm, bytes32 newKeyId) public view returns (bytes32) {
        return keccak256(
            abi.encode(CHANGE_TYPEHASH, block.chainid, address(this), changeCount, pqKeyId, newAlgorithm, newKeyId)
        );
    }

    /// @inheritdoc BaseAccount
    function entryPoint() public view override returns (IEntryPoint) {
        return _ENTRY_POINT;
    }

    /**
     * @dev Returns SIG_VALIDATION_FAILED for a wrong signature, so that the EntryPoint rejects the operation (AA24).
     *      Bytes that are not a valid ABI encoding revert, which the EntryPoint rejects as well (AA23).
     *      It reads only the vault's own storage, as ERC-7562 asks.
     */
    function _validateSignature(PackedUserOperation calldata userOp, bytes32 userOpHash)
        internal
        override
        returns (uint256 validationData)
    {
        (bytes memory ecdsaSignature, bytes memory pqSignature, bytes memory pqKey) =
            abi.decode(userOp.signature, (bytes, bytes, bytes));
        (ISigVerifier verifier, Algorithm current, bytes32 keyId) = (pqVerifier, algorithm, pqKeyId);

        // The verifiers do not check that a key is honest: for some keys anyone can sign anything. A valid result means
        // something only because this vault committed to exactly these key bytes. Never remove this comparison.
        if (
            ecdsaSignature.length != ECDSA_SIGNATURE_BYTES || pqSignature.length != current.signatureBytes()
                || pqKey.length != current.keyBytes() || keccak256(pqKey) != keyId
        ) return SIG_VALIDATION_FAILED;

        // OpenZeppelin refuses a high `s` and an invalid `v`.
        (address signer, ECDSA.RecoverError recoverError,) = ECDSA.tryRecover(userOpHash, ecdsaSignature);
        bool ecdsaValid = recoverError == ECDSA.RecoverError.NoError && signer == ecdsaOwner;

        // Runs even when ECDSA failed. A bundler estimates gas with a sample signature, and an early return would hide
        // the cost of this call from it.
        bool pqValid = verifier.verify(pqKey, userOpHash, pqSignature) == ISigVerifier.verify.selector;

        if (!(ecdsaValid && pqValid)) return SIG_VALIDATION_FAILED;

        emit HybridSignatureVerified(
            userOpHash, keyId, signer, address(verifier), keccak256(ecdsaSignature), keccak256(pqSignature)
        );
        return SIG_VALIDATION_SUCCESS;
    }
}
