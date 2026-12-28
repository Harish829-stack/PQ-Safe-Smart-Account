// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {BaseAccount} from "account-abstraction/contracts/core/BaseAccount.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {PQVault} from "../../src/PQVault.sol";
import {PQVaultFactory} from "../../src/PQVaultFactory.sol";

/// @dev The real verifier, the real EntryPoint and real signatures. Nothing here is mocked.
abstract contract PQVaultTest is Test {
    struct MldsaKey {
        bytes32 seed;
        bytes raw;
        bytes expanded;
        bytes32 id;
    }

    uint256 internal constant OWNER_KEY = uint256(keccak256("pq-vault test: ECDSA owner"));
    bytes32 internal constant MLDSA_SEED = keccak256("pq-vault test: ML-DSA owner");
    string internal constant VERIFIER_ARTIFACT = "vendor/ETHDILITHIUM/out/ZKNOX_dilithium65.sol/ZKNOX_dilithium65.json";

    IEntryPoint internal entryPoint;
    ISigVerifier internal verifier;
    PQVaultFactory internal factory;
    PQVault internal vault;

    address internal owner = vm.addr(OWNER_KEY);
    address internal bundler = makeAddr("pq-vault test: bundler");
    address payable internal beneficiary = payable(makeAddr("pq-vault test: beneficiary"));
    address internal recipient = makeAddr("pq-vault test: recipient");
    MldsaKey internal pqKey;

    function setUp() public virtual {
        _deployInfrastructure();
        factory = new PQVaultFactory(entryPoint, verifier);
        pqKey = _mldsaKey(MLDSA_SEED);
        vault = PQVault(payable(factory.createVault(owner, pqKey.id, pqKey.raw)));
        vm.deal(address(vault), 10 ether);
        vm.deal(bundler, 100 ether);
    }

    function _deployInfrastructure() internal virtual {
        entryPoint = _deployEntryPoint();
        verifier = ISigVerifier(_deployVerifier());
    }

    /// @dev Loaded from its artifact, which keeps the test contracts under the init code limit.
    function _deployEntryPoint() internal returns (IEntryPoint) {
        return IEntryPoint(deployCode("EntryPoint.sol:EntryPoint"));
    }

    /// @dev ZKNox's own build of the verifier (Solidity 0.8.30), bound to the pinned Keccak-f[1600] helper.
    function _deployVerifier() internal returns (address deployed) {
        bytes memory runtime = vm.parseBytes(vm.trim(vm.readFile("vendor/ETHDILITHIUM/test/f1600_170.hex")));
        address helper = _create(abi.encodePacked(hex"61", uint16(runtime.length), hex"8061000b5f395ff3", runtime));
        deployed = _create(abi.encodePacked(vm.getCode(VERIFIER_ARTIFACT), abi.encode(helper)));
    }

    function _create(bytes memory initCode) private returns (address deployed) {
        assembly ("memory-safe") {
            deployed := create(0, add(initCode, 32), mload(initCode))
        }
        require(deployed != address(0), "deployment failed");
    }

    // --- Keys and signatures ---

    function _ffi(string memory command, string memory arg1, string memory arg2) internal returns (bytes memory) {
        string[] memory cmd = new string[](5);
        (cmd[0], cmd[1], cmd[2], cmd[3], cmd[4]) = ("node", "contracts/test/utils/mldsa.mjs", command, arg1, arg2);
        return vm.ffi(cmd);
    }

    function _mldsaKey(bytes32 seed) internal returns (MldsaKey memory key) {
        key.seed = seed;
        (key.raw, key.expanded) = abi.decode(_ffi("key", vm.toString(seed), ""), (bytes, bytes));
        key.id = keccak256(key.expanded);
    }

    function _signMldsa(bytes32 seed, bytes32 hash) internal returns (bytes memory) {
        return _ffi("sign", vm.toString(seed), vm.toString(hash));
    }

    function _signEcdsa(uint256 key, bytes32 hash) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, hash);
        return abi.encodePacked(r, s, v);
    }

    // --- Operations ---

    function _op(address sender, bytes memory callData) internal view returns (PackedUserOperation memory op) {
        op.sender = sender;
        op.nonce = entryPoint.getNonce(sender, 0);
        op.callData = callData;
        op.accountGasLimits = _pack(3_000_000, 500_000);
        op.preVerificationGas = 1_500_000;
        op.gasFees = _pack(1 gwei, 1 gwei);
    }

    function _pack(uint128 high, uint128 low) internal pure returns (bytes32) {
        return bytes32(uint256(high) << 128 | low);
    }

    function _transfer(uint256 amount) internal view returns (PackedUserOperation memory) {
        return _op(address(vault), abi.encodeCall(BaseAccount.execute, (recipient, amount, "")));
    }

    /// @dev Both owners' signatures over the operation, in the vault's encoding.
    function _signedTransfer(uint256 amount) internal returns (PackedUserOperation memory op) {
        op = _transfer(amount);
        _sign(op);
    }

    function _sign(PackedUserOperation memory op) internal {
        bytes32 hash = entryPoint.getUserOpHash(op);
        op.signature = abi.encode(_signEcdsa(OWNER_KEY, hash), _signMldsa(pqKey.seed, hash), pqKey.expanded);
    }

    /// @dev Like a bundler: from an account without code.
    function _handle(PackedUserOperation memory op) internal {
        vm.prank(bundler, bundler);
        entryPoint.handleOps(_ops(op), beneficiary);
    }

    function _ops(PackedUserOperation memory op) internal pure returns (PackedUserOperation[] memory ops) {
        ops = new PackedUserOperation[](1);
        ops[0] = op;
    }

    /// @dev Everything the vault owns: its ETH and its deposit at the EntryPoint.
    function _funds() internal view returns (uint256) {
        return address(vault).balance + entryPoint.balanceOf(address(vault));
    }

    function _countVaultEvents(Vm.Log[] memory logs) internal view returns (uint256 count) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(vault)) ++count;
        }
    }

    // --- Rejections ---

    /// @dev The vault reports a signature failure, and the EntryPoint refuses the operation with no effect at all.
    function _assertSignatureFails(PackedUserOperation memory op) internal {
        bytes32 hash = entryPoint.getUserOpHash(op);
        vm.recordLogs();
        vm.prank(address(entryPoint));
        uint256 validationData = vault.validateUserOp(op, hash, 0);
        assertEq(validationData, 1, "validateUserOp must report SIG_VALIDATION_FAILED");
        assertEq(vm.getRecordedLogs().length, 0, "no event for a failed signature");

        _assertRefused(op, abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA24 signature error"));
    }

    /// @dev The EntryPoint refuses the operation. The vault, its nonce and the recipient stay as they were.
    function _assertRefused(PackedUserOperation memory op, bytes memory expectedError)
        internal
        returns (bytes memory data)
    {
        uint256 funds = _funds();
        uint256 received = recipient.balance;
        uint256 nonce = entryPoint.getNonce(address(vault), 0);
        vm.prank(bundler, bundler);
        bool ok;
        (ok, data) = address(entryPoint).call(abi.encodeCall(IEntryPoint.handleOps, (_ops(op), beneficiary)));
        assertFalse(ok, "the operation was accepted");
        if (expectedError.length != 0) assertEq(data, expectedError, "unexpected refusal reason");
        assertEq(_funds(), funds, "vault funds changed");
        assertEq(recipient.balance, received, "recipient was paid");
        assertEq(entryPoint.getNonce(address(vault), 0), nonce, "nonce changed");
    }
}
