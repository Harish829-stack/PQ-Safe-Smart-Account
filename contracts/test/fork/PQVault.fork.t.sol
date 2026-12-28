// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {Deploy} from "../../script/Deploy.s.sol";
import {PQVault} from "../../src/PQVault.sol";
import {PQVaultFactory} from "../../src/PQVaultFactory.sol";
import {PQVaultTest} from "../utils/PQVaultTest.sol";

/// @dev The live EntryPoint, Keccak helper and verifier on Sepolia, read through a fork. Nothing is sent to Sepolia.
contract PQVaultForkTest is PQVaultTest {
    string private json;

    function _deployInfrastructure() internal override {
        vm.createSelectFork(vm.envOr("SEPOLIA_RPC_URL", string("https://ethereum-sepolia-rpc.publicnode.com")));
        json = vm.readFile("deployments/sepolia.json");
        assertEq(block.chainid, vm.parseJsonUint(json, ".chainId"));
        entryPoint = IEntryPoint(_recorded("entryPoint"));
        verifier = ISigVerifier(_recorded("mldsa65Verifier"));
    }

    function test_recordedContractsHaveTheRecordedCode() public view {
        string[3] memory names = ["entryPoint", "keccakHelper", "mldsa65Verifier"];
        for (uint256 i; i < names.length; ++i) {
            bytes32 expected = vm.parseJsonBytes32(json, string.concat(".", names[i], ".codeHash"));
            assertEq(_recorded(names[i]).codehash, expected, names[i]);
        }
    }

    /// @dev The code holds the immutables and a hash of the sources, so equal code means equal sources and settings.
    function test_liveFactoryIsThisBuild() public {
        PQVaultFactory live = PQVaultFactory(_recorded("factory"));
        PQVaultFactory built = new PQVaultFactory(live.entryPoint(), live.pqVerifier());
        assertEq(address(live.entryPoint()), _recorded("entryPoint"));
        assertEq(address(live.pqVerifier()), _recorded("mldsa65Verifier"));
        assertEq(address(live).codehash, address(built).codehash);
        assertEq(address(live).codehash, vm.parseJsonBytes32(json, ".factory.codeHash"));

        address vault = live.createVault(vm.addr(1), pqKey.id, pqKey.raw);
        assertEq(vault.codehash, address(new PQVault(entryPoint, vm.addr(1), pqKey.id, verifier)).codehash);
    }

    function test_deployScriptReusesTheLiveHelperAndVerifier() public {
        Deploy script = new Deploy();
        (address helper, address reused,) = script.run(_recorded("keccakHelper"), _recorded("mldsa65Verifier"));
        assertEq(helper, _recorded("keccakHelper"));
        assertEq(reused, _recorded("mldsa65Verifier"));
    }

    function test_deployScriptRefusesOtherCode() public {
        Deploy script = new Deploy();
        address helper = _recorded("keccakHelper");
        address wrong = address(entryPoint);
        vm.expectRevert(abi.encodeWithSelector(Deploy.CodeMismatch.selector, "helper", wrong));
        script.run(wrong, address(0));
        vm.expectRevert(abi.encodeWithSelector(Deploy.CodeMismatch.selector, "verifier", wrong));
        script.run(helper, wrong);
    }

    function test_genuineTransferPasses_replayFails() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        _handle(op);
        assertEq(recipient.balance, 1 ether);
        _assertRefused(op, abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA25 invalid account nonce"));
    }

    function test_eitherSignatureMissing_fails() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        (bytes memory ecdsa, bytes memory mldsa,) = abi.decode(op.signature, (bytes, bytes, bytes));
        mldsa[1000] ^= 0x01;
        op.signature = abi.encode(ecdsa, mldsa, pqKey.expanded);
        _assertSignatureFails(op);
        mldsa[1000] ^= 0x01;
        ecdsa = _signEcdsa(uint256(keccak256("stranger")), entryPoint.getUserOpHash(op));
        op.signature = abi.encode(ecdsa, mldsa, pqKey.expanded);
        _assertSignatureFails(op);
    }

    function _recorded(string memory name) private view returns (address) {
        return vm.parseJsonAddress(json, string.concat(".", name, ".address"));
    }
}
