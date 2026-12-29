import { entryPoint09Address } from 'viem/account-abstraction'

/** Ethereum Sepolia. The ML-DSA verifier is unaudited, so this library refuses every other chain. */
export const CHAIN_ID = 11155111
/** The official EntryPoint v0.9. */
export const ENTRY_POINT = entryPoint09Address

export const SNAP_ID = 'npm:@quantumshield-js/snap'
export const SNAP_VERSION = '0.1.5'

/** Our own Snap in snap/, which version 2 needs. MetaMask Flask loads it from this computer. */
export const PQ_SIGNER_ID = 'local:http://localhost:8317'
export const PQ_SIGNER_VERSION = '0.2.1'

export const ECDSA_SIGNATURE_BYTES = 65
/** FIPS 204, table 2. */
export const MLDSA65_SIGNATURE_BYTES = 3309
/** FIPS 204, table 2. */
export const MLDSA65_PUBLIC_KEY_BYTES = 1952
/** The form that ZKNox's verifier reads. */
export const EXPANDED_KEY_BYTES = 38112
