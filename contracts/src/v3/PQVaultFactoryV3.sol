// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {Algorithm, Algorithms} from "../v2/Algorithms.sol";
import {IPQKeys} from "./PQKeys.sol";
import {IVaultConfig, PQVaultV3} from "./PQVaultV3.sol";

/**
 * @title PQVaultFactoryV3
 * @notice Creates {PQVaultV3}s at addresses that anyone can compute in advance, and holds the fixed list of verifiers that
 *         they can use. It has no owner and keeps no control over the vaults.
 * @dev    It takes a post-quantum key only as its standard encodes it. The vault derives the verifier's form itself, so
 *         the key in {VaultCreated} is the key that the vault uses. In version 2 the caller supplied both.
 */
contract PQVaultFactoryV3 is IVaultConfig {
    using Algorithms for Algorithm;

    /// @notice The EntryPoint of every vault from this factory.
    IEntryPoint public immutable entryPoint;

    /// @inheritdoc IVaultConfig
    IPQKeys public immutable pqKeys;

    /// @notice The one contract with the code of every vault. The vaults are minimal proxies for it (ERC-1167).
    PQVaultV3 public immutable implementation;

    ISigVerifier private immutable _MLDSA44;
    ISigVerifier private immutable _MLDSA65;
    ISigVerifier private immutable _SLHDSA128S;
    ISigVerifier private immutable _FALCON512;

    /// @notice Whether this factory created the account. A vault's address no longer tells its keys once they changed,
    ///         so an app that opens a vault by its address has to ask this.
    mapping(address account => bool) public isVault;

    /// @notice Emitted once per vault. The vault derived `pqKeyId` from `publicKey`.
    event VaultCreated(
        address indexed vault, address indexed ecdsaOwner, bytes32 indexed pqKeyId, Algorithm algorithm, bytes publicKey
    );

    error InvalidPublicKeyLength(uint256 length);
    error NotAContract(address account);

    constructor(
        IEntryPoint entryPoint_,
        IPQKeys pqKeys_,
        ISigVerifier mldsa44,
        ISigVerifier mldsa65,
        ISigVerifier slhdsa128s,
        ISigVerifier falcon512
    ) {
        address[6] memory accounts = [
            address(entryPoint_),
            address(pqKeys_),
            address(mldsa44),
            address(mldsa65),
            address(slhdsa128s),
            address(falcon512)
        ];
        for (uint256 i; i < accounts.length; ++i) {
            if (accounts[i].code.length == 0) revert NotAContract(accounts[i]);
        }
        (entryPoint, pqKeys) = (entryPoint_, pqKeys_);
        (_MLDSA44, _MLDSA65, _SLHDSA128S, _FALCON512) = (mldsa44, mldsa65, slhdsa128s, falcon512);
        implementation = new PQVaultV3(entryPoint_, this);
    }

    /// @inheritdoc IVaultConfig
    function verifierOf(Algorithm algorithm) external view returns (ISigVerifier) {
        if (algorithm == Algorithm.MLDSA44) return _MLDSA44;
        if (algorithm == Algorithm.MLDSA65) return _MLDSA65;
        if (algorithm == Algorithm.SLHDSA128S) return _SLHDSA128S;
        return _FALCON512;
    }

    /**
     * @notice Creates the vault for these keys, or returns it if it already exists.
     * @dev    Anyone can call this for any keys. The result does not depend on the caller, so being front-run is
     *         harmless. The address stays tied to the FIRST owner and key, also after the vault has changed them.
     * @param ecdsaOwner The address of the ECDSA key.
     * @param algorithm  The post-quantum algorithm to start with.
     * @param publicKey  The post-quantum key as its standard encodes it.
     */
    function createVault(address ecdsaOwner, Algorithm algorithm, bytes calldata publicKey)
        external
        returns (address vault)
    {
        bytes32 salt = _salt(ecdsaOwner, algorithm, publicKey);
        vault = Clones.predictDeterministicAddress(address(implementation), salt);
        if (isVault[vault]) return vault;

        isVault[vault] = true;
        assert(Clones.cloneDeterministic(address(implementation), salt) == vault);
        PQVaultV3 created = PQVaultV3(payable(vault));
        created.initialize(ecdsaOwner, algorithm, publicKey);
        // The new vault only reads this factory and what it lists, so nothing can run between its creation and this.
        // forge-lint: disable-next-line(reentrancy-events)
        emit VaultCreated(vault, ecdsaOwner, created.pqKeyId(), algorithm, publicKey);
    }

    /// @notice The address of the vault for these keys, whether or not it exists yet.
    function predictVault(address ecdsaOwner, Algorithm algorithm, bytes calldata publicKey)
        external
        view
        returns (address)
    {
        // Refuse arguments that {createVault} would refuse, so that nobody sends funds to an address without a vault.
        if (ecdsaOwner == address(0)) revert PQVaultV3.ZeroOwner();
        if (publicKey.length != algorithm.rawKeyBytes()) revert InvalidPublicKeyLength(publicKey.length);
        // Falcon is the only algorithm that has invalid keys of the right length. Deriving it is the check.
        if (algorithm == Algorithm.FALCON512) pqKeys.verifierKey(algorithm, publicKey);
        return Clones.predictDeterministicAddress(address(implementation), _salt(ecdsaOwner, algorithm, publicKey));
    }

    /// @dev Everything that a vault starts with, so that each combination has an address of its own.
    function _salt(address ecdsaOwner, Algorithm algorithm, bytes calldata publicKey) private pure returns (bytes32) {
        return keccak256(abi.encode(ecdsaOwner, algorithm, publicKey));
    }
}
