// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount} from "account-abstraction/contracts/core/BaseAccount.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {VerifierCodeV2} from "../../script/VerifierCodeV2.sol";
import {Algorithm} from "../../src/v2/Algorithms.sol";
import {Falcon512Adapter, IFalcon8} from "../../src/v2/Falcon512Adapter.sol";
import {IPQKeys, PQKeys} from "../../src/v3/PQKeys.sol";
import {PQVaultFactoryV3} from "../../src/v3/PQVaultFactoryV3.sol";
import {PQVaultV3} from "../../src/v3/PQVaultV3.sol";
import {PQVaultTest} from "./PQVaultTest.sol";

/// @dev The real verifiers, the real EntryPoint and real signatures of all four algorithms. Nothing here is mocked.
abstract contract PQVaultV3TestBase is PQVaultTest {
    struct Key {
        Algorithm algorithm;
        bytes32 seed;
        bytes raw;
        bytes expanded;
        bytes32 id;
    }

    /// The gas that EIP-7825 lets one transaction use.
    uint256 internal constant TRANSACTION_GAS = 1 << 24;

    PQVaultFactoryV3 internal factoryV3;
    PQKeys internal pqKeys;
    uint256 internal newOwnerKey = uint256(keccak256("new owner"));
    address internal newOwner = vm.addr(newOwnerKey);

    function setUp() public override {
        _deployInfrastructure(); // the EntryPoint and the ML-DSA-65 verifier, as in version 1
        address keccakHelper = _make(VerifierCodeV2.helper(vm, "vendor/ETHDILITHIUM/test/f1600_170.hex"));
        address falconCore = _make(VerifierCodeV2.falconCore(vm, _make(VerifierCodeV2.falconHelper(vm))));
        pqKeys = new PQKeys(keccakHelper);
        factoryV3 = new PQVaultFactoryV3(
            entryPoint,
            IPQKeys(address(pqKeys)),
            ISigVerifier(_make(VerifierCodeV2.mldsa44(vm, keccakHelper))),
            verifier,
            ISigVerifier(_make(VerifierCodeV2.slhdsa(vm))),
            ISigVerifier(address(new Falcon512Adapter(IFalcon8(falconCore))))
        );
        vm.deal(bundler, 100 ether);
    }

    // --- Helpers ---

    function _make(bytes memory initCode) internal returns (address deployed) {
        assembly ("memory-safe") {
            deployed := create(0, add(initCode, 32), mload(initCode))
        }
        require(deployed != address(0), "deployment failed");
    }

    function _pq(string memory command, Algorithm algorithm, bytes32 seed, bytes32 hash)
        internal
        returns (bytes memory)
    {
        string[] memory cmd = new string[](6);
        (cmd[0], cmd[1], cmd[2]) = ("node", "contracts/test/utils/pq.mjs", command);
        (cmd[3], cmd[4], cmd[5]) = (vm.toString(uint8(algorithm)), vm.toString(seed), vm.toString(hash));
        return vm.ffi(cmd);
    }

    function _key(Algorithm algorithm, string memory name) internal returns (Key memory key) {
        key.algorithm = algorithm;
        key.seed = keccak256(bytes(name));
        (key.raw, key.expanded) = abi.decode(_pq("key", algorithm, key.seed, 0), (bytes, bytes));
        key.id = keccak256(key.expanded);
    }

    function _signPq(Key memory key, bytes32 hash) internal returns (bytes memory) {
        return _pq("sign", key.algorithm, key.seed, hash);
    }

    function _vault(Key memory key) internal returns (PQVaultV3 v) {
        v = PQVaultV3(payable(factoryV3.createVault(owner, key.algorithm, key.raw)));
        vm.deal(address(v), 10 ether);
    }

    function _payment(PQVaultV3 v) internal view returns (PackedUserOperation memory) {
        return _op(address(v), abi.encodeCall(BaseAccount.execute, (recipient, 1 ether, "")));
    }

    function _change(PQVaultV3 v, Key memory key, bytes memory signature)
        internal
        view
        returns (PackedUserOperation memory op)
    {
        op = _op(address(v), abi.encodeCall(PQVaultV3.changeAlgorithm, (key.algorithm, key.raw, signature)));
        op.accountGasLimits = _pack(3_000_000, 11_000_000);
    }

    function _changeOwner(PQVaultV3 v, address next, bytes memory signature)
        internal
        view
        returns (PackedUserOperation memory)
    {
        return _op(address(v), abi.encodeCall(PQVaultV3.changeOwner, (next, signature)));
    }

    function _changeWith(PQVaultV3 v, Key memory current, Key memory next) internal {
        PackedUserOperation memory op = _change(v, next, _signPq(next, v.newKeyHash(next.algorithm, next.raw)));
        _signWith(op, current);
        _handle(op);
        assertEq(v.pqKeyId(), next.id);
    }

    function _hash(PQVaultV3 v, PackedUserOperation memory op) internal view returns (bytes32) {
        return v.operationHash(op, entryPoint.getUserOpHash(op));
    }

    function _signWith(PackedUserOperation memory op, Key memory key) internal {
        bytes32 hash = _hash(PQVaultV3(payable(op.sender)), op);
        op.signature = abi.encode(_signEcdsa(OWNER_KEY, hash), _signPq(key, hash), key.expanded);
    }

    /// @dev Compares the vault's hash with viem's for the same message. The fee is that of {_op}: 5,000,000 gas at 1 gwei.
    function _checkMessage(PQVaultV3 v, PackedUserOperation memory op, string memory name, string memory values)
        internal
    {
        string memory common = string.concat(
            ',"maxFee":"0.005 ETH","keyVersion":"0","userOpHash":"', vm.toString(entryPoint.getUserOpHash(op)), '"}'
        );
        assertEq(_hash(v, op), _typed(v, name, string.concat("{", values, common)), name);
    }

    function _typed(PQVaultV3 v, string memory name, string memory values) internal returns (bytes32) {
        string[] memory cmd = new string[](6);
        (cmd[0], cmd[1], cmd[2]) = ("node", "contracts/test/utils/typed.mjs", name);
        (cmd[3], cmd[4], cmd[5]) = (vm.toString(block.chainid), vm.toString(address(v)), values);
        return abi.decode(vm.ffi(cmd), (bytes32));
    }

    function _hex16(bytes16 value) internal pure returns (string memory) {
        return vm.toString(abi.encodePacked(value));
    }

    /// @dev The vault reports a signature failure without an event, and the EntryPoint refuses the operation.
    function _refused(PQVaultV3 v, PackedUserOperation memory op, bytes memory ecdsa, bytes memory pq, bytes memory key)
        internal
    {
        op.signature = abi.encode(ecdsa, pq, key);
        bytes32 hash = entryPoint.getUserOpHash(op);
        vm.recordLogs();
        vm.prank(address(entryPoint));
        assertEq(v.validateUserOp(op, hash, 0), 1, "must report SIG_VALIDATION_FAILED");
        assertEq(vm.getRecordedLogs().length, 0, "no event for a failed signature");
        vm.prank(bundler, bundler);
        vm.expectRevert(abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA24 signature error"));
        entryPoint.handleOps(_ops(op), beneficiary);
    }

    function _flip(bytes memory data, uint256 position) internal pure returns (bytes memory copy) {
        copy = bytes.concat(data);
        copy[position] ^= 0x01;
    }
}
