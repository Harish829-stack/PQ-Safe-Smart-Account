import { InvalidParamsError } from '@metamask/snaps-sdk'
import { ALGORITHMS, type AlgorithmName, isAlgorithmName } from './algorithms'

/** Reads the parameters and refuses unknown ones, so that a misspelled field is never ignored. */
function fields(params: unknown, allowed: string[]): Record<string, unknown> {
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    throw new InvalidParamsError(`Expected an object with ${allowed.join(' and ')}`)
  }
  const unknown = Object.keys(params).find((name) => !allowed.includes(name))
  if (unknown !== undefined) throw new InvalidParamsError(`Unknown parameter: ${unknown}`)
  return params as Record<string, unknown>
}

export function createKeyParams(params: unknown): { algorithm: AlgorithmName; label: string } {
  const { algorithm, label } = fields(params, ['algorithm', 'label'])
  if (!isAlgorithmName(algorithm)) {
    throw new InvalidParamsError(`algorithm must be one of: ${Object.keys(ALGORITHMS).join(', ')}`)
  }
  // The website chooses the label and MetaMask shows it, so it can't hold line breaks or look like a long message.
  if (typeof label !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,31}$/u.test(label)) {
    throw new InvalidParamsError('label must be 1 to 32 letters, digits, spaces, dots, dashes or underscores')
  }
  return { algorithm, label }
}

export function signHashParams(params: unknown): { keyId: string; hash: string } {
  const { keyId, hash } = fields(params, ['keyId', 'hash'])
  if (typeof keyId !== 'string') throw new InvalidParamsError('keyId must be a string')
  if (typeof hash !== 'string' || !/^0x[0-9a-f]{64}$/.test(hash)) {
    throw new InvalidParamsError('hash must be 32 bytes in lowercase hex, starting with 0x')
  }
  return { keyId, hash }
}
