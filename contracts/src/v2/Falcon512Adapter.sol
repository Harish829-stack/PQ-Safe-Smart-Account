// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

interface IFalcon8 {
    function verify(bytes calldata h, bytes calldata salt, uint256[] calldata s2, uint256[] calldata ntth)
        external
        view
        returns (bool);
}

/**
 * @title Falcon512Adapter
 * @notice Gives ZKNox's Falcon-512 verifier the `verify(key, hash, signature)` interface of the other verifiers. It only
 *         rearranges bytes: the verification is ZKNox's. Falcon here is NIST round 3. The final standard, FN-DSA, is not
 *         published. TESTNET ONLY: the verifier is unaudited.
 * @dev    It has no storage, so that a vault can use it during ERC-4337 validation. Like the ML-DSA verifiers, it
 *         doesn't check that a key is honest: the caller must compare the key with its own commitment.
 */
contract Falcon512Adapter {
    IFalcon8 public immutable core;

    error NotAContract(address account);

    constructor(IFalcon8 core_) {
        if (address(core_).code.length == 0) revert NotAContract(address(core_));
        core = core_;
    }

    /**
     * @param key       32 words: the public key in the form of ZKNOX_falcon8.
     * @param hash      The 32-byte message that was signed.
     * @param signature The 40-byte salt, then s2 decoded to 32 words.
     * @return          The function selector for a valid signature, and 0xffffffff otherwise.
     */
    function verify(bytes calldata key, bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        if (key.length != 1024 || signature.length != 1064) return 0xffffffff;
        uint256[] memory s2 = new uint256[](32);
        uint256[] memory ntth = new uint256[](32);
        assembly ("memory-safe") {
            calldatacopy(add(s2, 32), add(signature.offset, 40), 1024)
            calldatacopy(add(ntth, 32), key.offset, 1024)
        }
        return core.verify(abi.encodePacked(hash), signature[:40], s2, ntth) ? this.verify.selector : bytes4(0xffffffff);
    }
}
