// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount, PackedUserOperation} from "account-abstraction/contracts/core/BaseAccount.sol";
import {SIG_VALIDATION_FAILED, SIG_VALIDATION_SUCCESS} from "account-abstraction/contracts/core/Helpers.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";

/// @notice PHASE 0 SPIKE ONLY. The reference vault from the build brief. Testnet, unaudited.
contract SpikeVault is BaseAccount {
    IEntryPoint private immutable EP;
    address public immutable ecdsaOwner;
    bytes32 public immutable pqKeyId; // keccak256(expanded ML-DSA-65 key)
    ISigVerifier public immutable pqVerifier;

    event HybridSignatureVerified(
        bytes32 indexed userOpHash,
        bytes32 indexed pqKeyId,
        address indexed ecdsaSigner,
        address pqVerifier,
        bytes32 ecdsaSignatureHash,
        bytes32 mldsaSignatureHash
    );

    error ZeroOwner();

    constructor(IEntryPoint ep, address owner_, bytes32 keyId, ISigVerifier v) {
        if (owner_ == address(0)) revert ZeroOwner();
        EP = ep;
        ecdsaOwner = owner_;
        pqKeyId = keyId;
        pqVerifier = v;
    }

    function entryPoint() public view override returns (IEntryPoint) {
        return EP;
    }

    function _validateSignature(PackedUserOperation calldata op, bytes32 h) internal override returns (uint256) {
        (bytes memory e, bytes memory s, bytes memory pk) = abi.decode(op.signature, (bytes, bytes, bytes));
        // The verifier accepts forged signatures under dishonest keys, so this commitment check is essential.
        if (e.length != 65 || s.length != 3309 || keccak256(pk) != pqKeyId) return SIG_VALIDATION_FAILED;
        (address r, ECDSA.RecoverError err,) = ECDSA.tryRecover(h, e);
        bool okE = err == ECDSA.RecoverError.NoError && r == ecdsaOwner;
        // Always run, even when ECDSA failed, so that bundler gas estimates include it.
        bool okP = pqVerifier.verify(pk, h, s) == ISigVerifier.verify.selector;
        if (!(okE && okP)) return SIG_VALIDATION_FAILED;
        emit HybridSignatureVerified(h, pqKeyId, r, address(pqVerifier), keccak256(e), keccak256(s));
        return SIG_VALIDATION_SUCCESS;
    }

    receive() external payable {}
}

/// @notice PHASE 0 SPIKE ONLY. Minimal deterministic factory, to be replaced in Phase 1.
contract SpikeVaultFactory {
    IEntryPoint public immutable entryPoint;
    ISigVerifier public immutable pqVerifier;

    event VaultCreated(
        address indexed vault, address indexed ecdsaOwner, bytes32 indexed pqKeyId, bytes mldsaPublicKey
    );

    error BadPublicKeyLength();
    error NoCode();

    constructor(IEntryPoint ep, ISigVerifier v) {
        if (address(ep).code.length == 0 || address(v).code.length == 0) revert NoCode();
        entryPoint = ep;
        pqVerifier = v;
    }

    function createVault(address owner, bytes32 pqKeyId, bytes calldata mldsaPublicKey)
        external
        returns (address vault)
    {
        if (mldsaPublicKey.length != 1952) revert BadPublicKeyLength();
        // Owner, key commitment, verifier and EntryPoint are bound through the init code; the raw key through the salt.
        vault = address(new SpikeVault{salt: keccak256(mldsaPublicKey)}(entryPoint, owner, pqKeyId, pqVerifier));
        emit VaultCreated(vault, owner, pqKeyId, mldsaPublicKey);
    }

    function predictVault(address owner, bytes32 pqKeyId, bytes calldata mldsaPublicKey)
        external
        view
        returns (address)
    {
        bytes32 initHash = keccak256(
            abi.encodePacked(type(SpikeVault).creationCode, abi.encode(entryPoint, owner, pqKeyId, pqVerifier))
        );
        return address(
            uint160(
                uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), keccak256(mldsaPublicKey), initHash)))
            )
        );
    }
}
