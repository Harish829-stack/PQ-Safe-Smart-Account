// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {nttFwMont} from "../../../vendor/ETHDILITHIUM/src/ZKNOX_NTT_dilithium_mont.sol";
import {compact, q} from "../../../vendor/ETHDILITHIUM/src/ZKNOX_dilithium_utils.sol";
import {shake256AnyCompact} from "../../../vendor/ETHDILITHIUM/src/ZKNOX_shake_compact.sol";
import {f1600Fast170} from "../../../vendor/ETHDILITHIUM/src/ZKNOX_shake_fast.sol";
import {Algorithm, Algorithms} from "../v2/Algorithms.sol";

interface IPQKeys {
    /**
     * @param publicKey The key as its standard (for Falcon, the round 3 specification) encodes it.
     * @return key      The key in the form that the algorithm's verifier reads.
     */
    function verifierKey(Algorithm algorithm, bytes calldata publicKey) external view returns (bytes memory key);
}

/**
 * @title PQKeys
 * @notice Derives the form of a post-quantum public key that the on-chain verifier reads from the form that its standard
 *         defines. So nobody has to trust a caller that the two belong together: for some keys in the verifier's form,
 *         anyone can sign anything. TESTNET ONLY: unaudited.
 * @dev    Stateless. The steps are those of `register` in solidity-pqc's MLDSA44Verifier and Falcon512Verifier (MIT, see
 *         THIRD_PARTY_NOTICES.md), which stores the result instead of returning it. ML-DSA-65 has other dimensions and
 *         the same steps. The transforms and SHAKE are ZKNox's, unchanged.
 */
contract PQKeys is IPQKeys {
    using Algorithms for Algorithm;

    /// @dev One polynomial in the verifier's form: a length word, then 256 fields of 32 bits.
    uint256 private constant POLY_BYTES = 1056;
    /// @dev The Keccak-f[1600] helper that ZKNox's ML-DSA verifiers accept as well.
    bytes32 private constant F1600_CODEHASH = 0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b;

    address public immutable f1600Helper;

    error BadHelper();
    error InvalidPublicKeyLength(uint256 length);
    error InvalidPublicKey();

    constructor(address helper) {
        if (helper.codehash != F1600_CODEHASH) revert BadHelper();
        f1600Helper = helper;
    }

    /// @inheritdoc IPQKeys
    function verifierKey(Algorithm algorithm, bytes calldata publicKey) external view returns (bytes memory key) {
        if (publicKey.length != algorithm.rawKeyBytes()) revert InvalidPublicKeyLength(publicKey.length);
        if (algorithm == Algorithm.MLDSA44) return _mldsa(publicKey, 4, 4);
        if (algorithm == Algorithm.MLDSA65) return _mldsa(publicKey, 6, 5);
        if (algorithm == Algorithm.FALCON512) return _falcon512(publicKey);
        return publicKey; // SLH-DSA has one form
    }

    // --- ML-DSA (FIPS 204): the matrix A in NTT form, t1 * 2^13 in NTT form, and tr ---

    function _mldsa(bytes calldata publicKey, uint256 k, uint256 l) private view returns (bytes memory key) {
        address helper = f1600Helper;
        uint256 matrix = k * l;
        key = new bytes((matrix + k) * POLY_BYTES + 96);
        uint256 dst;
        assembly ("memory-safe") {
            dst := add(key, 32)
        }

        // A[r][s] = RejNTTPoly(rho || s || r), row by row
        bytes32 rho = bytes32(publicKey[0:32]);
        for (uint256 i; i < matrix; ++i) {
            assembly ("memory-safe") {
                mstore(dst, 32)
            }
            _rejNttPoly(rho, i % l, i / l, dst + 32, helper);
            dst += POLY_BYTES;
        }

        for (uint256 i; i < k; ++i) {
            uint256[] memory t = new uint256[](256);
            assembly ("memory-safe") {
                // SimpleBitUnpack, 10 bits per coefficient: four coefficients in five bytes, little-endian.
                // t1 < 2^10, so t1 * 2^13 < q.
                let src := add(publicKey.offset, add(32, mul(i, 320)))
                let out := add(t, 32)
                for { let g := 0 } lt(g, 64) { g := add(g, 1) } {
                    let w := calldataload(add(src, mul(g, 5)))
                    let v :=
                        or(
                            or(byte(0, w), shl(8, byte(1, w))),
                            or(or(shl(16, byte(2, w)), shl(24, byte(3, w))), shl(32, byte(4, w)))
                        )
                    mstore(out, shl(13, and(v, 0x3ff)))
                    mstore(add(out, 32), shl(13, and(shr(10, v), 0x3ff)))
                    mstore(add(out, 64), shl(13, and(shr(20, v), 0x3ff)))
                    mstore(add(out, 96), shl(13, shr(30, v)))
                    out := add(out, 128)
                }
            }
            uint256[] memory packed = compact(nttFwMont(t));
            assembly ("memory-safe") {
                mstore(dst, 32)
                mcopy(add(dst, 32), add(packed, 32), 1024)
            }
            dst += POLY_BYTES;
        }

        // tr = SHAKE256(publicKey, 64)
        bytes memory tr = shake256AnyCompact(publicKey, 64, helper);
        assembly ("memory-safe") {
            mstore(dst, 64)
            mcopy(add(dst, 32), add(tr, 32), 64)
        }
    }

    /// @dev FIPS 204, algorithm 30: SHAKE128(rho || s || r), three bytes at a time. The 23-bit values below q are kept
    ///      until there are 256. Coefficient i goes to field i mod 8 of word i / 8 at `dst`.
    function _rejNttPoly(bytes32 rho, uint256 s, uint256 r, uint256 dst, address helper) private view {
        uint256[25] memory st;
        assembly ("memory-safe") {
            // Lanes are little-endian: lane j of the seed is its bytes 8j to 8j + 7, reversed.
            function bswap64(x) -> y {
                y := or(shl(8, and(x, 0x00ff00ff00ff00ff)), and(shr(8, x), 0x00ff00ff00ff00ff))
                y := or(shl(16, and(y, 0x0000ffff0000ffff)), and(shr(16, y), 0x0000ffff0000ffff))
                y := or(shl(32, and(y, 0xffffffff)), shr(32, y))
            }
            for { let j := 0 } lt(j, 4) { j := add(j, 1) } {
                mstore(add(st, shl(5, j)), bswap64(and(shr(sub(192, shl(6, j)), rho), 0xffffffffffffffff)))
            }
            // Bytes 32 and 33 are s and r. SHAKE's padding is 0x1f at byte 34 and 0x80 at byte 167 (the rate is 168).
            mstore(add(st, 0x80), or(or(s, shl(8, r)), shl(16, 0x1f)))
            mstore(add(st, 0x280), shl(63, 1))
        }
        uint256 n;
        uint256 word;
        while (n < 256) {
            f1600Fast170(st, helper);
            assembly ("memory-safe") {
                // 21 lanes are 168 bytes, 56 candidates. Three lanes are 192 bits, exactly eight candidates, so a block is
                // read as seven groups. A candidate is refused with a probability below 0.1%. So a group is first taken
                // whole, with all eight checked at once (field + 2^23 - q carries into bit 23 if the field is >= q). A
                // group with a refused candidate, or too close to the end, goes one by one.
                for { let g := 0 } and(lt(g, 7), lt(n, 256)) { g := add(g, 1) } {
                    let b := add(st, mul(g, 96))
                    let w := or(or(mload(b), shl(64, mload(add(b, 32)))), shl(128, mload(add(b, 64))))
                    let f :=
                        or(
                            or(
                                or(and(w, 0x7fffff), shl(32, and(shr(24, w), 0x7fffff))),
                                or(shl(64, and(shr(48, w), 0x7fffff)), shl(96, and(shr(72, w), 0x7fffff)))
                            ),
                            or(
                                or(shl(128, and(shr(96, w), 0x7fffff)), shl(160, and(shr(120, w), 0x7fffff))),
                                or(shl(192, and(shr(144, w), 0x7fffff)), shl(224, and(shr(168, w), 0x7fffff)))
                            )
                        )
                    if and(
                        iszero(
                            and(
                                add(f, 0x00001fff00001fff00001fff00001fff00001fff00001fff00001fff00001fff),
                                0x0080000000800000008000000080000000800000008000000080000000800000
                            )
                        ),
                        lt(n, 249)
                    ) {
                        let sh := shl(5, and(n, 7))
                        mstore(add(dst, shl(5, shr(3, n))), or(word, shl(sh, f)))
                        word := shr(sub(256, sh), f)
                        n := add(n, 8)
                        continue
                    }
                    for { let c := 0 } lt(c, 192) { c := add(c, 24) } {
                        let v := and(shr(c, w), 0x7fffff)
                        if and(lt(v, q), lt(n, 256)) {
                            word := or(word, shl(shl(5, and(n, 7)), v))
                            n := add(n, 1)
                            if iszero(and(n, 7)) {
                                mstore(add(dst, shl(5, sub(shr(3, n), 1))), word)
                                word := 0
                            }
                        }
                    }
                }
            }
        }
    }

    // --- Falcon-512 (round 3): the key after the first six layers of the number-theoretic transform ---

    function _falcon512(bytes calldata publicKey) private pure returns (bytes memory key) {
        if (publicKey[0] != 0x09) revert InvalidPublicKey();
        uint256[] memory a = new uint256[](512);
        key = new bytes(1024);
        bool bad;
        assembly ("memory-safe") {
            let A := add(a, 32)
            // 14 bits per coefficient, most significant bit first
            let src := add(publicKey.offset, 1)
            for { let i := 0 } lt(i, 512) { i := add(i, 1) } {
                let bit := mul(14, i)
                let c := and(shr(sub(242, and(bit, 7)), calldataload(add(src, shr(3, bit)))), 0x3fff)
                bad := or(bad, iszero(lt(c, 12289)))
                mstore(add(A, shl(5, i)), c)
            }

            // The factor of butterfly group k is 49^bitrev9(k), where 49 is a primitive 1024th root of unity mod q.
            function twiddle(k) -> r {
                let e := 0
                for { let i := 0 } lt(i, 9) { i := add(i, 1) } { e := or(shl(1, e), and(shr(i, k), 1)) }
                r := 1
                for { let b := 49 } e { e := shr(1, e) } {
                    if and(e, 1) { r := mulmod(r, b, 12289) }
                    b := mulmod(b, b, 12289)
                }
            }
            let t := 512
            for { let m := 1 } lt(m, 64) { m := shl(1, m) } {
                t := shr(1, t)
                for { let i := 0 } lt(i, m) { i := add(i, 1) } {
                    let z := twiddle(add(m, i))
                    let j := mul(shl(1, i), t)
                    for { let e := add(j, t) } lt(j, e) { j := add(j, 1) } {
                        let pu := add(A, shl(5, j))
                        let pv := add(pu, shl(5, t))
                        let u := mload(pu)
                        let v := mulmod(mload(pv), z, 12289)
                        mstore(pu, addmod(u, v, 12289))
                        mstore(pv, addmod(u, sub(12289, v), 12289))
                    }
                }
            }

            // Word u holds the residues 2u and 2u + 1, interleaved: 16-bit field 2j + s is coefficient j of residue 2u + s.
            for { let u := 0 } lt(u, 32) { u := add(u, 1) } {
                let w := 0
                for { let f := 0 } lt(f, 16) { f := add(f, 1) } {
                    let i := add(shl(3, add(shl(1, u), and(f, 1))), shr(1, f))
                    w := or(w, shl(shl(4, f), mload(add(A, shl(5, i)))))
                }
                mstore(add(add(key, 32), shl(5, u)), w)
            }
        }
        if (bad) revert InvalidPublicKey();
    }
}
