// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {PQVaultTest} from "./utils/PQVaultTest.sol";

/// @notice Records the gas of the main calls in `contracts/snapshots/`, so that a change shows up in review.
/// @dev Call gas only, with signatures made deterministically. The cost of a whole transaction is set by its calldata
///      and is measured from real receipts in `docs/evidence/`.
contract PQVaultGasTest is PQVaultTest {
    function test_gas_createVault() public {
        factory.createVault(vm.addr(1), pqKey.id, pqKey.raw);
        vm.snapshotGasLastFrame("PQVault", "factory.createVault");
    }

    function test_gas_validateUserOp() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        bytes32 hash = entryPoint.getUserOpHash(op);

        vm.prank(address(entryPoint));
        assertEq(vault.validateUserOp(op, hash, 0), 0);
        vm.snapshotGasLastFrame("PQVault", "vault.validateUserOp: both signatures valid");

        (, bytes memory mldsa, bytes memory key) = abi.decode(op.signature, (bytes, bytes, bytes));
        op.signature = abi.encode(_signEcdsa(1, hash), mldsa, key);
        vm.prank(address(entryPoint));
        assertEq(vault.validateUserOp(op, hash, 0), 1);
        vm.snapshotGasLastFrame("PQVault", "vault.validateUserOp: wrong ECDSA signer");

        op.signature = abi.encode(_signEcdsa(1, hash), mldsa, hex"00");
        vm.prank(address(entryPoint));
        assertEq(vault.validateUserOp(op, hash, 0), 1);
        vm.snapshotGasLastFrame("PQVault", "vault.validateUserOp: wrong key");
    }

    function test_gas_handleOps() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        _handle(op);
        vm.snapshotGasLastFrame("PQVault", "entryPoint.handleOps: transfer to a new account");
    }
}
