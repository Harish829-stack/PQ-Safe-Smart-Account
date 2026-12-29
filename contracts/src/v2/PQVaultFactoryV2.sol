// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {Create2} from "@openzeppelin/contracts/utils/Create2.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {Algorithm, Algorithms} from "./Algorithms.sol";
import {IVerifiers, PQVaultV2} from "./PQVaultV2.sol";

/**
 * @title PQVaultFactoryV2
 * @notice Creates {PQVaultV2}s at addresses that anyone can compute in advance, and holds the fixed list of verifiers that
 *         they can use. It has no owner and keeps no control over the vaults.
 * @dev    The factory cannot prove that `pqKeyId` was derived from `publicKey`. Before depositing, a client must derive
 *         it from the raw key itself. A wrong key locks the funds, and a malicious one lets others take the post-quantum
 *         half of the authorization.
 */
contract PQVaultFactoryV2 is IVerifiers {
    using Algorithms for Algorithm;

    /// @notice The EntryPoint of every vault from this factory.
    IEntryPoint public immutable entryPoint;

    ISigVerifier private immutable _MLDSA44;
    ISigVerifier private immutable _MLDSA65;
    ISigVerifier private immutable _SLHDSA128S;
    ISigVerifier private immutable _FALCON512;

    /// @notice Emitted once per vault. `publicKey` is the key as its standard encodes it, so that anyone can check `pqKeyId`.
    event VaultCreated(
        address indexed vault, address indexed ecdsaOwner, bytes32 indexed pqKeyId, Algorithm algorithm, bytes publicKey
    );

    error InvalidPublicKeyLength(uint256 length);
    error NotAContract(address account);

    constructor(
        IEntryPoint entryPoint_,
        ISigVerifier mldsa44,
        ISigVerifier mldsa65,
        ISigVerifier slhdsa128s,
        ISigVerifier falcon512
    ) {
        address[5] memory accounts = [
            address(entryPoint_), address(mldsa44), address(mldsa65), address(slhdsa128s), address(falcon512)
        ];
        for (uint256 i; i < accounts.length; ++i) {
            if (accounts[i].code.length == 0) revert NotAContract(accounts[i]);
        }
        entryPoint = entryPoint_;
        (_MLDSA44, _MLDSA65, _SLHDSA128S, _FALCON512) = (mldsa44, mldsa65, slhdsa128s, falcon512);
    }

    /// @inheritdoc IVerifiers
    function verifierOf(Algorithm algorithm) external view returns (ISigVerifier) {
        if (algorithm == Algorithm.MLDSA44) return _MLDSA44;
        if (algorithm == Algorithm.MLDSA65) return _MLDSA65;
        if (algorithm == Algorithm.SLHDSA128S) return _SLHDSA128S;
        return _FALCON512;
    }

    /**
     * @notice Creates the vault for these keys, or returns it if it already exists.
     * @dev    Anyone can call this for any keys. The result does not depend on the caller, so being front-run is
     *         harmless. The address stays tied to the FIRST algorithm and key, also after the vault has changed them.
     * @param ecdsaOwner The address of the ECDSA key.
     * @param algorithm  The post-quantum algorithm to start with.
     * @param pqKeyId    keccak256 of the post-quantum key in the verifier's form.
     * @param publicKey  The post-quantum key as its standard encodes it.
     */
    function createVault(address ecdsaOwner, Algorithm algorithm, bytes32 pqKeyId, bytes calldata publicKey)
        external
        returns (address vault)
    {
        vault = predictVault(ecdsaOwner, algorithm, pqKeyId, publicKey);
        if (vault.code.length != 0) return vault;

        PQVaultV2 created = new PQVaultV2{salt: keccak256(publicKey)}(entryPoint, ecdsaOwner, this, algorithm, pqKeyId);
        assert(address(created) == vault);
        // The constructor only reads this factory, so nothing can run between the creation and this event.
        // forge-lint: disable-next-line(reentrancy-events)
        emit VaultCreated(vault, ecdsaOwner, pqKeyId, algorithm, publicKey);
    }

    /// @notice The address of the vault for these keys, whether or not it exists yet.
    function predictVault(address ecdsaOwner, Algorithm algorithm, bytes32 pqKeyId, bytes calldata publicKey)
        public
        view
        returns (address)
    {
        // Refuse arguments that {createVault} would refuse, so that nobody sends funds to an address without a vault.
        if (ecdsaOwner == address(0)) revert PQVaultV2.ZeroOwner();
        if (pqKeyId == bytes32(0)) revert PQVaultV2.ZeroPqKeyId();
        if (publicKey.length != algorithm.rawKeyBytes()) revert InvalidPublicKeyLength(publicKey.length);
        bytes32 initCodeHash = keccak256(
            bytes.concat(
                type(PQVaultV2).creationCode, abi.encode(entryPoint, ecdsaOwner, address(this), algorithm, pqKeyId)
            )
        );
        return Create2.computeAddress(keccak256(publicKey), initCodeHash);
    }
}
