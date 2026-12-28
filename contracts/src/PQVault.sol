// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount, PackedUserOperation} from "account-abstraction/contracts/core/BaseAccount.sol";
import {SIG_VALIDATION_FAILED, SIG_VALIDATION_SUCCESS} from "account-abstraction/contracts/core/Helpers.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";

/**
 * @title PQVault
 * @notice An ERC-4337 (EntryPoint v0.9) account whose every operation needs two signatures over the same
 *         `userOpHash`: ECDSA secp256k1 and ML-DSA-65 (NIST FIPS 204). TESTNET ONLY: the ML-DSA verifier is
 *         unaudited.
 * @dev    There is no owner bypass, admin, upgrade, pause or key rotation, and no storage. Losing either key locks
 *         the vault for good.
 *
 *         Since EntryPoint v0.8 the `userOpHash` is the EIP-712 digest of the operation, so it already commits to the
 *         chain, the EntryPoint, this vault, the nonce, the calls and every gas field.
 *
 *         `userOp.signature = abi.encode(bytes ecdsaSignature, bytes mldsaSignature, bytes expandedPqKey)`
 */
contract PQVault is BaseAccount {
    /// @dev r || s || v. The 64-byte EIP-2098 form is refused.
    uint256 private constant ECDSA_SIGNATURE_BYTES = 65;
    /// @dev FIPS 204, table 2.
    uint256 private constant MLDSA65_SIGNATURE_BYTES = 3309;

    IEntryPoint private immutable _ENTRY_POINT;

    /// @notice The address that the ECDSA signature must recover to.
    address public immutable ecdsaOwner;

    /// @notice keccak256 of the expanded ML-DSA-65 public key (38,112 bytes). The key itself comes with each operation.
    bytes32 public immutable pqKeyId;

    /// @notice The stateless ML-DSA-65 verifier.
    ISigVerifier public immutable pqVerifier;

    /**
     * @notice Emitted once per operation, during validation, after BOTH signatures verified.
     * @dev Any contract can emit this event. It proves something only when the emitter was created by the known factory.
     */
    event HybridSignatureVerified(
        bytes32 indexed userOpHash,
        bytes32 indexed pqKeyId,
        address indexed ecdsaSigner,
        address pqVerifier,
        bytes32 ecdsaSignatureHash,
        bytes32 mldsaSignatureHash
    );

    error ZeroOwner();
    error ZeroPqKeyId();

    /**
     * @param entryPoint_ The only contract that can validate and execute operations.
     * @param ecdsaOwner_ The address of the ECDSA key.
     * @param pqKeyId_    keccak256 of the expanded ML-DSA-65 key. The vault cannot tell whether an honest key is behind
     *                    it. For a malicious key anyone can forge signatures, so the client must derive this value from
     *                    the raw key itself before it deposits.
     * @param pqVerifier_ The ML-DSA-65 verifier.
     */
    constructor(IEntryPoint entryPoint_, address ecdsaOwner_, bytes32 pqKeyId_, ISigVerifier pqVerifier_) {
        if (ecdsaOwner_ == address(0)) revert ZeroOwner();
        if (pqKeyId_ == bytes32(0)) revert ZeroPqKeyId();
        _ENTRY_POINT = entryPoint_;
        ecdsaOwner = ecdsaOwner_;
        pqKeyId = pqKeyId_;
        pqVerifier = pqVerifier_;
    }

    /// @notice Accepts ETH from anyone.
    receive() external payable {}

    /// @notice What protects this vault, for wallets, explorers and the proof page.
    function securityProfile()
        external
        view
        returns (
            string memory classicalScheme,
            string memory postQuantumScheme,
            string memory standard,
            uint8 nistCategory,
            address pqVerifier_,
            bytes32 pqKeyId_
        )
    {
        return ("ECDSA-secp256k1", "ML-DSA-65", "NIST FIPS 204", 3, address(pqVerifier), pqKeyId);
    }

    /// @inheritdoc BaseAccount
    function entryPoint() public view override returns (IEntryPoint) {
        return _ENTRY_POINT;
    }

    /**
     * @dev Returns SIG_VALIDATION_FAILED for a wrong signature, so that the EntryPoint rejects the operation (AA24).
     *      Bytes that are not a valid ABI encoding revert, which the EntryPoint rejects as well (AA23).
     */
    function _validateSignature(PackedUserOperation calldata userOp, bytes32 userOpHash)
        internal
        override
        returns (uint256 validationData)
    {
        (bytes memory ecdsaSignature, bytes memory mldsaSignature, bytes memory expandedPqKey) =
            abi.decode(userOp.signature, (bytes, bytes, bytes));

        // The verifier does not check that a key is honest: for some keys anyone can sign anything. A valid result
        // means something only because this vault committed to exactly these key bytes. Never remove this comparison.
        if (
            ecdsaSignature.length != ECDSA_SIGNATURE_BYTES || mldsaSignature.length != MLDSA65_SIGNATURE_BYTES
                || keccak256(expandedPqKey) != pqKeyId
        ) return SIG_VALIDATION_FAILED;

        // OpenZeppelin refuses a high `s` and an invalid `v`.
        (address signer, ECDSA.RecoverError recoverError,) = ECDSA.tryRecover(userOpHash, ecdsaSignature);
        bool ecdsaValid = recoverError == ECDSA.RecoverError.NoError && signer == ecdsaOwner;

        // Runs even when ECDSA failed. A bundler estimates gas with a sample signature, and an early return would hide
        // the cost of this call from it.
        bool mldsaValid = pqVerifier.verify(expandedPqKey, userOpHash, mldsaSignature) == ISigVerifier.verify.selector;

        if (!(ecdsaValid && mldsaValid)) return SIG_VALIDATION_FAILED;

        emit HybridSignatureVerified(
            userOpHash, pqKeyId, signer, address(pqVerifier), keccak256(ecdsaSignature), keccak256(mldsaSignature)
        );
        return SIG_VALIDATION_SUCCESS;
    }
}
