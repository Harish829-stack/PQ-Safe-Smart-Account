// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {Create2} from "@openzeppelin/contracts/utils/Create2.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {PQVault} from "./PQVault.sol";

/**
 * @title PQVaultFactory
 * @notice Creates {PQVault}s at addresses that anyone can compute in advance. It keeps no control over them.
 * @dev    The factory cannot prove that `pqKeyId` was derived from `mldsaPublicKey`. Before depositing, a client must
 *         expand the raw key itself, hash the result and compare it with `pqKeyId`. A wrong key locks the funds, and a
 *         malicious one lets others take the ML-DSA half of the authorization.
 */
contract PQVaultFactory {
    /// @dev FIPS 204, table 2.
    uint256 private constant MLDSA65_PUBLIC_KEY_BYTES = 1952;

    /// @notice The EntryPoint of every vault from this factory.
    IEntryPoint public immutable entryPoint;

    /// @notice The ML-DSA-65 verifier of every vault from this factory.
    ISigVerifier public immutable pqVerifier;

    /// @notice Emitted once per vault. `mldsaPublicKey` is the raw FIPS 204 key, so that anyone can check `pqKeyId`.
    event VaultCreated(
        address indexed vault, address indexed ecdsaOwner, bytes32 indexed pqKeyId, bytes mldsaPublicKey
    );

    error InvalidPublicKeyLength(uint256 length);
    error NotAContract(address account);

    constructor(IEntryPoint entryPoint_, ISigVerifier pqVerifier_) {
        if (address(entryPoint_).code.length == 0) revert NotAContract(address(entryPoint_));
        if (address(pqVerifier_).code.length == 0) revert NotAContract(address(pqVerifier_));
        entryPoint = entryPoint_;
        pqVerifier = pqVerifier_;
    }

    /**
     * @notice Creates the vault for these keys, or returns it if it already exists.
     * @dev    Anyone can call this for any keys. The result does not depend on the caller, so being front-run is
     *         harmless: the same vault exists afterwards.
     * @param ecdsaOwner     The address of the ECDSA key.
     * @param pqKeyId        keccak256 of the expanded ML-DSA-65 key.
     * @param mldsaPublicKey The raw ML-DSA-65 public key, 1,952 bytes.
     * @return vault         The vault's address, equal to {predictVault} for the same arguments.
     */
    function createVault(address ecdsaOwner, bytes32 pqKeyId, bytes calldata mldsaPublicKey)
        external
        returns (address vault)
    {
        vault = predictVault(ecdsaOwner, pqKeyId, mldsaPublicKey);
        if (vault.code.length != 0) return vault;

        PQVault created = new PQVault{salt: keccak256(mldsaPublicKey)}(entryPoint, ecdsaOwner, pqKeyId, pqVerifier);
        assert(address(created) == vault);
        // The constructor calls nobody, so nothing can run between the creation and this event.
        // forge-lint: disable-next-line(reentrancy-events)
        emit VaultCreated(vault, ecdsaOwner, pqKeyId, mldsaPublicKey);
    }

    /**
     * @notice The address of the vault for these keys, whether or not it exists yet.
     * @dev    The init code binds the EntryPoint, the owner, `pqKeyId` and the verifier. The salt binds the raw key.
     */
    function predictVault(address ecdsaOwner, bytes32 pqKeyId, bytes calldata mldsaPublicKey)
        public
        view
        returns (address)
    {
        // Refuse arguments that {createVault} would refuse, so that nobody sends funds to an address without a vault.
        if (ecdsaOwner == address(0)) revert PQVault.ZeroOwner();
        if (pqKeyId == bytes32(0)) revert PQVault.ZeroPqKeyId();
        if (mldsaPublicKey.length != MLDSA65_PUBLIC_KEY_BYTES) revert InvalidPublicKeyLength(mldsaPublicKey.length);
        bytes32 initCodeHash = keccak256(
            bytes.concat(type(PQVault).creationCode, abi.encode(entryPoint, ecdsaOwner, pqKeyId, pqVerifier))
        );
        return Create2.computeAddress(keccak256(mldsaPublicKey), initCodeHash);
    }
}
