import { InvalidParamsError } from '@metamask/snaps-sdk'
import type { TypedDataDefinition } from 'viem'
import { hashTypedData } from 'viem/utils'

/** One line that the dialog shows. */
export type ShownField = { name: string; value: string }

/** EIP-712 typed data that was checked, with everything that the user has to see. */
export type CheckedMessage = {
  app: string
  chainId: string
  contract: string
  /** What kind of message it is, such as "Payment". */
  action: string
  fields: ShownField[]
  hash: string
}

type Field = { name: string; type: string }
type Types = Record<string, Field[]>

const DOMAIN_FIELDS = ['name', 'version', 'chainId', 'verifyingContract']
const NAME = /^[A-Za-z][A-Za-z0-9]{0,31}$/
const MAX_FIELDS = 100
/** 4,096 bytes in hex. More than that is nothing that a person can read. */
const MAX_BYTES_TEXT = 2 + 2 * 4096

const bad = (reason: string) => new InvalidParamsError(`typedData: ${reason}`)

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw bad(`${what} must be an object`)
  return value as Record<string, unknown>
}

/** Exactly these fields. A field that no type names would be missing from the hash, and one too few would show a gap. */
function exactly(value: Record<string, unknown>, names: string[], what: string) {
  for (const name of names) if (!Object.hasOwn(value, name)) throw bad(`${what} has no ${name}`)
  for (const name of Object.keys(value)) if (!names.includes(name)) throw bad(`${what} has an unknown field: ${name}`)
}

/** Plain characters only, or a website could make a text look like something else in the dialog. */
function plainText(value: unknown, what: string): string {
  if (typeof value !== 'string' || !/^[\x20-\x7e]{1,200}$/.test(value))
    throw bad(`${what} must be 1 to 200 plain characters`)
  return value
}

/** Reads a value of a basic type and returns it as the dialog shows it, or undefined if the type is not a basic one. */
function basicValue(type: string, value: unknown, what: string): string | undefined {
  if (type === 'string') return plainText(value, what)
  if (type === 'bool') {
    if (typeof value !== 'boolean') throw bad(`${what} must be true or false`)
    return String(value)
  }
  if (type === 'address') {
    if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) throw bad(`${what} must be an address`)
    return value
  }
  const integer = /^uint(\d{1,3})$/.exec(type)
  if (integer) {
    const bits = Number(integer[1])
    if (bits === 0 || bits > 256 || bits % 8 !== 0) throw bad(`unknown type ${type}`)
    if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,77})$/.test(value) || BigInt(value) >> BigInt(bits) !== 0n)
      throw bad(`${what} must be a decimal number in a string that fits ${type}`)
    return value
  }
  const bytes = /^bytes(\d{0,2})$/.exec(type)
  if (bytes) {
    const length = Number(bytes[1])
    if (bytes[1] !== '' && (length === 0 || length > 32 || bytes[1]?.startsWith('0'))) throw bad(`unknown type ${type}`)
    if (typeof value !== 'string' || !/^0x(?:[0-9a-f]{2})*$/.test(value) || value.length > MAX_BYTES_TEXT)
      throw bad(`${what} must be up to 4,096 bytes in lowercase hex`)
    if (length && value.length !== 2 + 2 * length) throw bad(`${what} must have ${length} bytes`)
    return value === '0x' ? 'none' : value
  }
  return undefined
}

function readTypes(value: unknown): Types {
  const types: Types = {}
  for (const [name, fields] of Object.entries(record(value, 'types'))) {
    if (!NAME.test(name) || !Array.isArray(fields) || fields.length === 0) throw bad('a type is malformed')
    if (name === 'EIP712Domain') throw bad('types must leave out EIP712Domain')
    types[name] = fields.map((entry) => {
      const field = record(entry, `a field of ${name}`)
      exactly(field, ['name', 'type'], `a field of ${name}`)
      if (typeof field.name !== 'string' || !NAME.test(field.name) || typeof field.type !== 'string')
        throw bad(`a field of ${name} is malformed`)
      return { name: field.name, type: field.type }
    })
    if (new Set(types[name].map((field) => field.name)).size !== types[name].length)
      throw bad(`${name} has the same field twice`)
  }
  return types
}

/** Lists every value of a message, in order. So nothing that gets signed can be missing from the dialog. */
function listFields(types: Types, typeName: string, value: unknown, prefix: string): ShownField[] {
  const type = types[typeName]
  if (!type) throw bad(`unknown type ${typeName}`)
  const message = record(value, prefix || 'message')
  exactly(
    message,
    type.map(({ name }) => name),
    prefix || 'message',
  )
  return type.flatMap(({ name, type: fieldType }) => {
    const label = prefix ? `${prefix} ${name}` : name
    const fieldValue = message[name]
    const array = /^([A-Za-z][A-Za-z0-9]*)\[\]$/.exec(fieldType)
    if (array) {
      const itemType = array[1] as string
      if (!Array.isArray(fieldValue) || fieldValue.length > MAX_FIELDS) throw bad(`${label} must be a short list`)
      if (fieldValue.length === 0) return [{ name: label, value: 'none' }]
      return fieldValue.flatMap((item, index) => readField(types, itemType, item, `${label} ${index + 1}`))
    }
    return readField(types, fieldType, fieldValue, label)
  })
}

function readField(types: Types, type: string, value: unknown, label: string): ShownField[] {
  // A type of the message comes first, as in EIP-712 itself. None may have the name of a basic type.
  if (Object.hasOwn(types, type)) return listFields(types, type, value, label)
  const shown = basicValue(type, value, label)
  if (shown === undefined) throw bad(`unknown type ${type}`)
  return [{ name: label, value: shown }]
}

/** Checks typed data strictly and hashes it here, so that the user approves what the dialog shows and nothing else. */
export function checkTypedData(value: unknown): CheckedMessage {
  const data = record(value, 'it')
  exactly(data, ['domain', 'types', 'primaryType', 'message'], 'it')

  const domain = record(data.domain, 'domain')
  exactly(domain, DOMAIN_FIELDS, 'domain')
  const app = `${plainText(domain.name, 'the domain’s name')}, version ${plainText(domain.version, 'the domain’s version')}`
  const { chainId } = domain
  if (typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId < 1)
    throw bad('chainId must be a number')
  const contract = basicValue('address', domain.verifyingContract, 'verifyingContract') as string

  const types = readTypes(data.types)
  for (const name of Object.keys(types))
    if (/^(?:string|bool|address|u?int\d*|bytes\d*)$/.test(name)) throw bad(`a type must not be called ${name}`)
  const action = data.primaryType
  if (typeof action !== 'string' || !Object.hasOwn(types, action)) throw bad('primaryType must be one of the types')
  assertNoCycle(types, action, [])
  const fields = listFields(types, action, data.message, '')
  if (fields.length > MAX_FIELDS) throw bad('the message has too many values to read')

  return { app, chainId: String(chainId), contract, action, fields, hash: hashOf(data as TypedDataDefinition) }
}

function hashOf(data: TypedDataDefinition): string {
  try {
    return hashTypedData(data)
  } catch {
    throw bad('it is not valid EIP-712 typed data') // for example an address with a wrong checksum
  }
}

/** A type that contains itself has no end. */
function assertNoCycle(types: Types, name: string, path: string[]) {
  if (path.includes(name)) throw bad(`${name} contains itself`)
  for (const { type } of types[name] ?? []) assertNoCycle(types, type.replace(/\[\]$/, ''), [...path, name])
}
