// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";
import {BaseAccount} from "account-abstraction/contracts/core/BaseAccount.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {PQVaultTest} from "./utils/PQVaultTest.sol";

/**
 * @dev Random sequences of owner transfers, deposits by anyone, and attacks. The attacker holds one of the two keys at
 *      a time (as after breaking ECDSA, or after stealing the Snap key), sees every past operation, and may call anything.
 */
contract PQVaultInvariantTest is PQVaultTest {
    bytes32 private constant USER_OPERATION_EVENT =
        keccak256("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)");

    PackedUserOperation[] private history;
    bytes32 private attackerSeed = keccak256("pq-vault test: attacker's ML-DSA key");
    bytes private attackerExpandedKey;

    // What the owner agreed to, against which the vault's funds are compared.
    uint256 public deposited;
    uint256 public authorized;
    uint256 public fees;
    uint256 public genuineOperations;
    uint256 public attacks;
    uint256 public events;

    function setUp() public override {
        super.setUp();
        attackerExpandedKey = _mldsaKey(attackerSeed).expanded;
        deposited = _funds();
        targetContract(address(this));
        bytes4[] memory selectors = new bytes4[](7);
        selectors[0] = this.ownerTransfers.selector;
        selectors[1] = this.anyoneDeposits.selector;
        selectors[2] = this.attackWithEcdsaKeyOnly.selector;
        selectors[3] = this.attackWithMldsaKeyOnly.selector;
        selectors[4] = this.attackByReplay.selector;
        selectors[5] = this.attackByEditingASignedOperation.selector;
        selectors[6] = this.attackByDirectCall.selector;
        targetSelector(FuzzSelector(address(this), selectors));
    }

    // --- Actions ---

    function ownerTransfers(uint256 amount) external {
        amount = bound(amount, 0, address(vault).balance / 4);
        PackedUserOperation memory op = _signedTransfer(amount);
        vm.recordLogs();
        _handle(op);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        events += _countVaultEvents(logs);
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != USER_OPERATION_EVENT) continue;
            (, bool success, uint256 cost,) = abi.decode(logs[i].data, (uint256, bool, uint256, uint256));
            assertTrue(success);
            fees += cost;
        }
        history.push(op);
        authorized += amount;
        ++genuineOperations;
    }

    function anyoneDeposits(uint256 amount, bool throughEntryPoint) external {
        amount = bound(amount, 0, 1 ether);
        if (throughEntryPoint) {
            entryPoint.depositTo{value: amount}(address(vault));
        } else {
            (bool ok,) = address(vault).call{value: amount}("");
            assertTrue(ok);
        }
        deposited += amount;
    }

    function attackWithEcdsaKeyOnly(uint256 amount, bool ownKey) external {
        PackedUserOperation memory op = _transfer(bound(amount, 0, address(vault).balance));
        bytes32 hash = entryPoint.getUserOpHash(op);
        op.signature = abi.encode(
            _signEcdsa(OWNER_KEY, hash), _signMldsa(attackerSeed, hash), ownKey ? attackerExpandedKey : pqKey.expanded
        );
        _attack(op);
    }

    function attackWithMldsaKeyOnly(uint256 amount, uint256 ecdsaKey) external {
        ecdsaKey = bound(ecdsaKey, 1, type(uint128).max);
        PackedUserOperation memory op = _transfer(bound(amount, 0, address(vault).balance));
        bytes32 hash = entryPoint.getUserOpHash(op);
        op.signature = abi.encode(_signEcdsa(ecdsaKey, hash), _signMldsa(pqKey.seed, hash), pqKey.expanded);
        _attack(op);
    }

    function attackByReplay(uint256 which) external {
        if (history.length == 0) return;
        _attack(history[which % history.length]);
    }

    function attackByEditingASignedOperation(uint256 which, uint256 amount) external {
        if (history.length == 0) return;
        PackedUserOperation memory op = history[which % history.length];
        op.nonce = entryPoint.getNonce(address(vault), 0);
        op.callData = abi.encodeCall(BaseAccount.execute, (recipient, amount, ""));
        _attack(op);
    }

    function attackByDirectCall(address caller, uint256 amount) external {
        vm.assume(caller != address(entryPoint));
        ++attacks;
        vm.prank(caller);
        try vault.execute(recipient, bound(amount, 0, address(vault).balance), "") {
            fail("direct call accepted");
        } catch {}
    }

    function _attack(PackedUserOperation memory op) private {
        ++attacks;
        _assertRefused(op, "");
    }

    // --- Invariants ---

    /// The vault's ETH and deposit fall only by amounts and fees of operations that carry both signatures.
    function invariant_fundsMoveOnlyWithBothSignatures() public view {
        assertEq(_funds(), deposited - authorized - fees);
        assertEq(recipient.balance, authorized);
    }

    /// One event and one nonce for each genuine operation, and none for anything else.
    function invariant_oneEventAndOneNoncePerGenuineOperation() public view {
        assertEq(events, genuineOperations);
        assertEq(entryPoint.getNonce(address(vault), 0), genuineOperations);
    }

    /// What the vault is bound to never changes.
    function invariant_configurationIsFixed() public view {
        assertEq(vault.ecdsaOwner(), owner);
        assertEq(vault.pqKeyId(), pqKey.id);
        assertEq(address(vault.pqVerifier()), address(verifier));
        assertEq(address(vault.entryPoint()), address(entryPoint));
    }

    /// Guards against a run that tested nothing.
    function afterInvariant() public view {
        assertGt(attacks, 0);
    }
}
