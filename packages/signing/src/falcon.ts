// Falcon-512 in the form that ZKNOX_falcon8 reads. These functions only change how public values are written. The
// signature itself is made and checked by @noble/post-quantum and by the contract.

const Q = 12289
const N = 512
const RAW_SIGNATURE_BYTES = 666
const SALT_END = 41 // a header byte and 40 bytes of salt

/** Writes 512 coefficients as 32 words, each with sixteen 16-bit fields from the lowest. */
function writeWords(coefficients: ArrayLike<number>, out: Uint8Array, offset: number): void {
  for (let i = 0; i < N; i++) {
    const at = offset + 32 * (i >> 4) + 30 - 2 * (i & 15)
    out[at] = (coefficients[i] as number) >> 8
    out[at + 1] = (coefficients[i] as number) & 0xff
  }
}

/** The factor of butterfly group k: 49^bitrev9(k) mod q, where 49 is a primitive 1024th root of unity. */
function twiddle(k: number): number {
  let exponent = 0
  for (let i = 0; i < 9; i++) exponent = (exponent << 1) | ((k >> i) & 1)
  let result = 1
  for (let base = 49; exponent; exponent >>= 1, base = (base * base) % Q) if (exponent & 1) result = (result * base) % Q
  return result
}

/** The public key (897 bytes) after the first six layers of the number-theoretic transform: 1,024 bytes. */
export function falconVerifierKey(publicKey: Uint8Array): Uint8Array {
  if (publicKey.length !== 897 || publicKey[0] !== 0x09) throw new Error('not a Falcon-512 public key')
  const a = new Uint32Array(N)
  for (let i = 0; i < N; i++) {
    let c = 0
    for (let p = 14 * i; p < 14 * i + 14; p++)
      c = (c << 1) | (((publicKey[1 + (p >> 3)] as number) >> (7 - (p & 7))) & 1)
    if (c >= Q) throw new Error('a coefficient of the public key is not below q')
    a[i] = c
  }
  for (let m = 1, t = N / 2; m < 64; m *= 2, t /= 2)
    for (let i = 0; i < m; i++) {
      const z = twiddle(m + i)
      for (let j = 2 * i * t; j < 2 * i * t + t; j++) {
        const u = a[j] as number
        const v = ((a[j + t] as number) * z) % Q
        a[j] = (u + v) % Q
        a[j + t] = (u + Q - v) % Q
      }
    }
  // Word u holds the residues 2u and 2u + 1, interleaved.
  const fields = Array.from({ length: N }, (_, i) => a[8 * (2 * (i >> 4) + (i & 1)) + ((i & 15) >> 1)] as number)
  const out = new Uint8Array(1024)
  writeWords(fields, out, 0)
  return out
}

/** Decodes a signature (666 bytes) into its salt and the 512 coefficients of s2: 1,064 bytes. */
export function expandFalconSignature(signature: Uint8Array): Uint8Array {
  if (signature.length !== RAW_SIGNATURE_BYTES || signature[0] !== 0x39) throw new Error('not a Falcon-512 signature')
  const end = 8 * (RAW_SIGNATURE_BYTES - SALT_END)
  let position = 0
  const bit = () => {
    if (position >= end) throw new Error('invalid Falcon signature')
    const value = ((signature[SALT_END + (position >> 3)] as number) >> (7 - (position & 7))) & 1
    position++
    return value
  }
  const s2 = new Uint32Array(N)
  for (let i = 0; i < N; i++) {
    const isNegative = bit()
    let v = 0
    for (let k = 0; k < 7; k++) v = (v << 1) | bit()
    let high = 0
    while (!bit()) if (++high > 15) throw new Error('invalid Falcon signature')
    v |= high << 7
    if (isNegative && v === 0) throw new Error('invalid Falcon signature')
    s2[i] = isNegative ? Q - v : v
  }
  while (position < end) if (bit()) throw new Error('invalid Falcon signature')
  const out = new Uint8Array(1064)
  out.set(signature.subarray(1, SALT_END))
  writeWords(s2, out, 40)
  return out
}

/** The reverse of {@link expandFalconSignature}. Undefined if no 666-byte signature has these coefficients. */
export function compressFalconSignature(expanded: Uint8Array): Uint8Array | undefined {
  if (expanded.length !== 1064) return undefined
  const out = new Uint8Array(RAW_SIGNATURE_BYTES)
  out[0] = 0x39
  out.set(expanded.subarray(0, 40), 1)
  let position = 8 * SALT_END
  const write = (value: number, bits: number) => {
    for (let k = bits - 1; k >= 0; k--, position++)
      if ((value >> k) & 1) out[position >> 3] = (out[position >> 3] as number) | (0x80 >> (position & 7))
  }
  for (let i = 0; i < N; i++) {
    const at = 40 + 32 * (i >> 4) + 30 - 2 * (i & 15)
    const c = ((expanded[at] as number) << 8) | (expanded[at + 1] as number)
    if (c >= Q) return undefined
    const isNegative = c > Q >> 1
    const v = isNegative ? Q - c : c
    if (v > 2047 || position + 9 + (v >> 7) > 8 * RAW_SIGNATURE_BYTES) return undefined
    write(isNegative ? 1 : 0, 1)
    write(v & 127, 7)
    write(1, (v >> 7) + 1)
  }
  return out
}
