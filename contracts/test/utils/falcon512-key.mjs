// Converts a Falcon-512 public key into the form that ZKNOX_falcon8 takes, as `register` of solidity-pqc's
// Falcon512Verifier does on-chain. It is a change of representation of a public value, without any secret.

const Q = 12289

/** The factor of butterfly group k: 49^bitrev9(k) mod q, where 49 is a primitive 1024th root of unity. */
function twiddle(k) {
  let exponent = 0
  for (let i = 0; i < 9; i++) exponent = (exponent << 1) | ((k >> i) & 1)
  let result = 1
  for (let base = 49; exponent; exponent >>= 1, base = (base * base) % Q) {
    if (exponent & 1) result = (result * base) % Q
  }
  return result
}

/**
 * @param {Uint8Array} publicKey 0x09, then 512 coefficients of 14 bits: 897 bytes
 * @returns {Uint8Array} 1,024 bytes
 */
export function falcon512VerifierKey(publicKey) {
  if (publicKey.length !== 897 || publicKey[0] !== 0x09) throw new Error('not a Falcon-512 public key')
  const bit = (i) => (publicKey[1 + (i >> 3)] >> (7 - (i & 7))) & 1
  const a = Array.from({ length: 512 }, (_, i) => {
    let c = 0
    for (let k = 0; k < 14; k++) c = (c << 1) | bit(14 * i + k)
    if (c >= Q) throw new Error('a coefficient of the public key is not below q')
    return c
  })
  // The first six layers of the number-theoretic transform.
  for (let m = 1, t = 256; m < 64; m *= 2, t /= 2) {
    for (let i = 0; i < m; i++) {
      const z = twiddle(m + i)
      for (let j = 2 * i * t; j < 2 * i * t + t; j++) {
        const u = a[j]
        const v = (a[j + t] * z) % Q
        a[j] = (u + v) % Q
        a[j + t] = (u + Q - v) % Q
      }
    }
  }
  // Word u holds the residues 2u and 2u + 1 interleaved, in 16-bit fields from the lowest.
  const out = new Uint8Array(1024)
  for (let u = 0; u < 32; u++) {
    for (let f = 0; f < 16; f++) {
      const c = a[8 * (2 * u + (f & 1)) + (f >> 1)]
      out[32 * u + 30 - 2 * f] = c >> 8
      out[32 * u + 31 - 2 * f] = c & 0xff
    }
  }
  return out
}
