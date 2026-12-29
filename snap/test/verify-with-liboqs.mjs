// Checks a signature with liboqs, a C library that shares no code with the Snap. Jest can't load its WebAssembly, so this
// runs as its own process: node verify-with-liboqs.mjs <factory> <public key> <hash> <signature>, all in hex.
import * as liboqs from '@oqs/liboqs-js'

const [factory, publicKey, hash, signature] = process.argv.slice(2)
// biome-ignore lint/performance/noDynamicNamespaceImportAccess: this script is never bundled
const verifier = await liboqs[factory]()
const bytes = (hex) => Uint8Array.from(Buffer.from(hex, 'hex'))
process.stdout.write(String(verifier.verify(bytes(hash), bytes(signature), bytes(publicKey))))
verifier.destroy()
