// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount, PackedUserOperation} from "account-abstraction/contracts/core/BaseAccount.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {PQVault} from "../../src/PQVault.sol";

/**
 * @title FakeVault
 * @notice TEST ONLY. A MOCK attacker: an account that claims to have checked both signatures and checks nothing. It
 *         gives the same answers as a real vault, and emits the same event. The proof has to refuse it.
 */
contract FakeVault is BaseAccount {
    PQVault private immutable _VICTIM;

    /// @param victim The real vault whose answers it copies.
    constructor(PQVault victim) {
        _VICTIM = victim;
    }

    receive() external payable {}

    /// @notice Emits the event without any operation.
    function pretend(bytes32 userOpHash, bytes calldata signature) external {
        _pretend(userOpHash, signature);
    }

    function ecdsaOwner() external view returns (address) {
        return _VICTIM.ecdsaOwner();
    }

    function pqKeyId() external view returns (bytes32) {
        return _VICTIM.pqKeyId();
    }

    function pqVerifier() external view returns (address) {
        return address(_VICTIM.pqVerifier());
    }

    function securityProfile()
        external
        view
        returns (string memory, string memory, string memory, uint8, address, bytes32)
    {
        return _VICTIM.securityProfile();
    }

    function entryPoint() public view override returns (IEntryPoint) {
        return _VICTIM.entryPoint();
    }

    function _validateSignature(PackedUserOperation calldata userOp, bytes32 userOpHash)
        internal
        override
        returns (uint256)
    {
        _pretend(userOpHash, userOp.signature);
        return 0;
    }

    function _pretend(bytes32 userOpHash, bytes calldata signature) private {
        (bytes memory ecdsaSignature, bytes memory mldsaSignature,) = abi.decode(signature, (bytes, bytes, bytes));
        emit PQVault.HybridSignatureVerified(
            userOpHash,
            _VICTIM.pqKeyId(),
            _VICTIM.ecdsaOwner(),
            address(_VICTIM.pqVerifier()),
            keccak256(ecdsaSignature),
            keccak256(mldsaSignature)
        );
    }
}
