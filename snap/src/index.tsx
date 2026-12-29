import {
  InvalidParamsError,
  MethodNotFoundError,
  type OnRpcRequestHandler,
  UserRejectedRequestError,
} from '@metamask/snaps-sdk'
import { hexToBytes } from '@noble/hashes/utils.js'
import { ALGORITHMS, type AlgorithmName, lengthsOf } from './algorithms'
import { confirmNewKey, confirmSignature } from './dialogs'
import { createKey, listKeys, type StoredKey, signHash, toHex } from './keys'
import { createKeyParams, signHashParams } from './params'

/** What a website gets to know about a key. */
const describeKey = ({ keyId, algorithm, label, publicKey, createdAt }: StoredKey) => ({
  keyId,
  algorithm,
  label,
  publicKey,
  createdAt,
})

export const onRpcRequest: OnRpcRequestHandler = async ({ origin, request }) => {
  switch (request.method) {
    case 'pq_getAlgorithms':
      return Object.entries(ALGORITHMS).map(([name, { standard, category }]) => {
        const { publicKey, signature } = lengthsOf(name as AlgorithmName)
        return { algorithm: name, standard, category, publicKeyBytes: publicKey, signatureBytes: signature }
      })

    case 'pq_listKeys':
      return (await listKeys()).map(describeKey)

    case 'pq_createKey': {
      const { algorithm, label } = createKeyParams(request.params)
      // The dialogs show the label, so two keys must not share one.
      if ((await listKeys()).some((key) => key.label === label)) {
        throw new InvalidParamsError('Another key already has this label')
      }
      if (!(await confirmNewKey(origin, algorithm, label))) throw new UserRejectedRequestError()
      return describeKey(await createKey(algorithm, label))
    }

    case 'pq_signHash': {
      const { keyId, hash } = signHashParams(request.params)
      const key = (await listKeys()).find((stored) => stored.keyId === keyId)
      if (!key) throw new InvalidParamsError('The Snap has no key with this keyId')
      if (!(await confirmSignature(origin, key, hash))) throw new UserRejectedRequestError()
      const signature = await signHash(key, hexToBytes(hash.slice(2)))
      return { keyId, algorithm: key.algorithm, hash, signature: toHex(signature) }
    }

    // There is deliberately no method that exports or deletes a key.
    default:
      throw new MethodNotFoundError()
  }
}
