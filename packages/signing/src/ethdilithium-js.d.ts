// Types for the one function that we use from ZKNox's JavaScript tools (vendor/ETHDILITHIUM/js).
declare module 'ethdilithium-js/mldsa65.js' {
  /** Expands a raw ML-DSA-65 public key (1,952 bytes) into the 38,112 bytes that the on-chain verifier reads. */
  export function publicKeyToBlob65(publicKey: Uint8Array): `0x${string}`
}
