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
  // The website chooses the label and MetaMask shows it. Only plain letters, or a label could look empty or like another.
  if (typeof label !== 'string' || !/^[a-zA-Z0-9](?:[a-zA-Z0-9 ._-]{0,30}[a-zA-Z0-9])?$/.test(label)) {
    throw new InvalidParamsError(
      'label must be 1 to 32 plain letters, digits, spaces, dots, dashes or underscores, and start and end with a letter or digit',
    )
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

/** `typedData` is checked in typed-data.ts. */
export function signTypedDataParams(params: unknown): { keyId: string; typedData: unknown } {
  const { keyId, typedData } = fields(params, ['keyId', 'typedData'])
  if (typeof keyId !== 'string') throw new InvalidParamsError('keyId must be a string')
  return { keyId, typedData }
}
