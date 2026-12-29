// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount} from "account-abstraction/contracts/core/BaseAccount.sol";
import {IAccountExecute} from "account-abstraction/contracts/interfaces/IAccountExecute.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {Algorithm} from "../../src/v2/Algorithms.sol";
import {PQVaultV3} from "../../src/v3/PQVaultV3.sol";
import {VaultMessages} from "../../src/v3/VaultMessages.sol";
import {PQVaultV3TestBase} from "../utils/PQVaultV3TestBase.sol";

/// @dev What the keys sign, compared with viem.
contract PQVaultV3MessagesTest is PQVaultV3TestBase {
    // --- Messages: what a wallet shows is what the vault checks ---

    function test_messages_areStandardTypedData() public {
        PQVaultV3 v = _vault(_key(Algorithm.SLHDSA128S, "first"));
        string memory to = vm.toString(recipient);

        PackedUserOperation memory op =
            _op(address(v), abi.encodeCall(BaseAccount.execute, (recipient, 0.01 ether, "")));
        _checkMessage(v, op, "Payment", string.concat('"amount":"0.01 ETH","to":"', to, '"'));

        op.callData = abi.encodeCall(BaseAccount.execute, (recipient, 0, hex"a9059cbb0102"));
        _checkMessage(v, op, "ContractCall", string.concat('"to":"', to, '","amount":"0 ETH","data":"0xa9059cbb0102"'));

        BaseAccount.Call[] memory calls = new BaseAccount.Call[](2);
        calls[0] = BaseAccount.Call(recipient, 1.5 ether, "");
        calls[1] = BaseAccount.Call(owner, 1, hex"1234");
        op.callData = abi.encodeCall(BaseAccount.executeBatch, (calls));
        string memory list = string.concat(
            '"calls":[{"to":"',
            to,
            '","amount":"1.5 ETH","data":"0x"},{"to":"',
            vm.toString(owner),
            '","amount":"0.000000000000000001 ETH","data":"0x1234"}]'
        );
        _checkMessage(v, op, "Batch", list);
        op.callData = abi.encodeCall(BaseAccount.executeBatch, (new BaseAccount.Call[](0)));
        _checkMessage(v, op, "Batch", '"calls":[]');

        string[4] memory names = ["ML-DSA-44", "ML-DSA-65", "SLH-DSA-SHA2-128s", "Falcon-512"];
        for (uint8 i; i < 4; ++i) {
            Key memory key = _key(Algorithm(i), "second");
            string memory id = _hex16(bytes16(sha256(key.raw)));
            op.callData = abi.encodeCall(PQVaultV3.changeAlgorithm, (key.algorithm, key.raw, "anything"));
            _checkMessage(
                v, op, "ChangeAlgorithm", string.concat('"newAlgorithm":"', names[i], '","newKeyId":"', id, '"')
            );
            assertEq(
                v.newKeyHash(key.algorithm, key.raw),
                _typed(
                    v,
                    "BecomeVaultKey",
                    string.concat('{"algorithm":"', names[i], '","keyId":"', id, '","keyVersion":"0"}')
                )
            );
        }

        op.callData = abi.encodeCall(PQVaultV3.changeOwner, (newOwner, "anything"));
        _checkMessage(v, op, "ChangeOwner", string.concat('"newOwner":"', vm.toString(newOwner), '"'));
        assertEq(
            v.newOwnerHash(newOwner),
            _typed(v, "BecomeVaultOwner", string.concat('{"owner":"', vm.toString(newOwner), '","keyVersion":"0"}'))
        );

        op.paymasterAndData = abi.encodePacked(address(verifier), uint128(1), uint128(1));
        assertEq(
            _hash(v, op),
            _typed(
                v,
                "ChangeOwner",
                string.concat(
                    '{"newOwner":"',
                    vm.toString(newOwner),
                    '","maxFee":"0 ETH, a paymaster pays","keyVersion":"0","userOpHash":"',
                    vm.toString(entryPoint.getUserOpHash(op)),
                    '"}'
                )
            )
        );
    }

    /// Amounts are exact, and the same text as viem's `formatEther`.
    function test_messages_amountsAreExact() public {
        uint256[] memory amounts = new uint256[](40);
        string memory list = "0";
        for (uint256 i = 1; i < amounts.length; ++i) {
            // Random numbers of every size, half of them rounded so that they end in zeros.
            uint256 random = uint256(keccak256(abi.encode(i))) >> (6 * i);
            amounts[i] = i % 2 == 0 ? random : random / 10 ** (i % 19) * 10 ** (i % 19);
            list = string.concat(list, ",", vm.toString(amounts[i]));
        }
        string[] memory cmd = new string[](4);
        (cmd[0], cmd[1], cmd[2], cmd[3]) = ("node", "contracts/test/utils/typed.mjs", "amounts", list);
        string[] memory expected = abi.decode(vm.ffi(cmd), (string[]));
        for (uint256 i; i < amounts.length; ++i) {
            assertEq(VaultMessages.etherText(amounts[i]), expected[i]);
        }
        assertEq(
            VaultMessages.etherText(type(uint256).max / 1 ether * 1 ether),
            string.concat(vm.toString(type(uint256).max / 1 ether), " ETH")
        );
    }

    /// The shown fee is never below what the EntryPoint can take, and at most 0.000001 ETH above it.
    function testFuzz_messages_maxFeeIsAnUpperBound(uint64 verification, uint64 call, uint64 pre, uint64 price)
        public
        view
    {
        PQVaultV3 v = PQVaultV3(payable(address(factoryV3.implementation())));
        PackedUserOperation memory op = _payment(v);
        op.accountGasLimits = _pack(verification, call);
        op.preVerificationGas = pre;
        op.gasFees = _pack(0, price);
        uint256 fee = (uint256(verification) + call + pre) * price;
        uint256 shown = (fee + 1e12 - 1) / 1e12 * 1e12;
        assertGe(shown, fee);
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Payment(string amount,address to,string maxFee,uint256 keyVersion,bytes32 userOpHash)"),
                keccak256("1 ETH"),
                recipient,
                keccak256(bytes(VaultMessages.etherText(shown))),
                0,
                bytes32("hash")
            )
        );
        (, string memory name, string memory version, uint256 chainId, address account,,) = v.eip712Domain();
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes(version)),
                chainId,
                account
            )
        );
        assertEq(v.operationHash(op, bytes32("hash")), keccak256(abi.encodePacked(hex"1901", domain, structHash)));
    }

    /// What has no message can't be approved, even with both keys.
    function test_messages_refuseUnknownCalls() public {
        PQVaultV3 v = _vault(_key(Algorithm.SLHDSA128S, "first"));
        bytes[6] memory calls = [
            bytes(""),
            hex"b61d27", // three bytes of `execute`
            abi.encodeCall(PQVaultV3.initialize, (owner, Algorithm.SLHDSA128S, new bytes(32))),
            abi.encodeCall(BaseAccount.entryPoint, ()),
            abi.encodeWithSelector(IAccountExecute.executeUserOp.selector),
            abi.encodeWithSelector(0xdeadbeef)
        ];
        for (uint256 i; i < calls.length; ++i) {
            PackedUserOperation memory op = _op(address(v), calls[i]);
            vm.expectRevert(VaultMessages.UnknownCall.selector);
            v.operationHash(op, 0);
        }
        // A call that is cut short has no message either.
        PackedUserOperation memory cut = _op(address(v), abi.encodePacked(BaseAccount.execute.selector, uint256(1)));
        vm.expectRevert();
        v.operationHash(cut, 0);
    }

    function test_batch_and_contractCall_run() public {
        Key memory key = _key(Algorithm.FALCON512, "first");
        PQVaultV3 v = _vault(key);
        BaseAccount.Call[] memory calls = new BaseAccount.Call[](2);
        calls[0] = BaseAccount.Call(recipient, 1 ether, "");
        calls[1] =
            BaseAccount.Call(address(entryPoint), 2 ether, abi.encodeWithSignature("depositTo(address)", recipient));
        PackedUserOperation memory op = _op(address(v), abi.encodeCall(BaseAccount.executeBatch, (calls)));
        _signWith(op, key);
        _handle(op);
        assertEq(recipient.balance, 1 ether);
        assertEq(entryPoint.balanceOf(recipient), 2 ether);
    }
}
