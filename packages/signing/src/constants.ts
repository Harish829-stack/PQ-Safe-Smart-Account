import { entryPoint09Address } from 'viem/account-abstraction'

/** Ethereum Sepolia. The ML-DSA verifier is unaudited, so this library refuses every other chain. */
export const CHAIN_ID = 11155111
/** The official EntryPoint v0.9. */
export const ENTRY_POINT = entryPoint09Address

export const SNAP_ID = 'npm:@quantumshield-js/snap'
export const SNAP_VERSION = '0.1.5'

/** Our own Snap in snap/, which versions 2 and 3 need. Publish a version on npm before the web app asks for it. */
export const PQ_SIGNER_ID = 'npm:pq-signer-snap'
export const PQ_SIGNER_VERSION = '0.4.0'

export const ECDSA_SIGNATURE_BYTES = 65
/** FIPS 204, table 2. */
export const MLDSA65_SIGNATURE_BYTES = 3309
/** FIPS 204, table 2. */
export const MLDSA65_PUBLIC_KEY_BYTES = 1952
/** The form that ZKNox's verifier reads. */
export const EXPANDED_KEY_BYTES = 38112
