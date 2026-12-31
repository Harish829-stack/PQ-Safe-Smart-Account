import {
  type Address,
  type BaseError,
  type ContractEventArgsFromTopics,
  type ContractFunctionRevertedError,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  type Hash,
  type Hex,
  hexToBigInt,
  isAddressEqual,
  keccak256,
  type PublicClient,
  parseEventLogs,
  size,
  slice,
} from 'viem'
import { entryPoint09Abi, type PackedUserOperation } from 'viem/account-abstraction'
import { factoryAbi, factoryV2Abi, vaultAbi, vaultV2Abi, vaultV3Abi } from './abi.ts'
import { ALGORITHMS, type AlgorithmName, algorithmById } from './algorithms.ts'
import { ECDSA_SIGNATURE_BYTES, ENTRY_POINT } from './constants.ts'
import { findError, VaultError } from './errors.ts'
import { searchBack } from './events.ts'
import { expandKey } from './keys.ts'
import { askLive, type LiveAnswer, liveBlock, readAtNewBlock, verifierAccepts, verifierCall } from './live.ts'
import { hashMessage712, operationMessage, type SignableMessage } from './messages.ts'
import { hashPackedOperation } from './operation.ts'
import {
  askVerifier,
  decodeSignature,
  encodeSignature,
  recoverSigner,
  type SignatureParts,
  VERIFIER_ACCEPTS,
  verifyPq,
} from './signature.ts'
import type { Deployment } from './vault.ts'

// Proves from chain data alone that a vault checked both signatures. An event proves nothing by itself, because any
// contract can emit it. So every value is recomputed here or read from another place, and compared.
//
// The proof trusts two things: `KnownContracts`, and the node that answers. To trust neither, use your own of both.

/** What the proof compares with, from deployments/sepolia.json. */
export interface KnownContracts extends Deployment {
  readonly verifierCodeHash: Hash
  /** The factory's block. No vault is older. */
  readonly fromBlock: bigint
}

/** The same for version 2, from deployments/sepolia-v2.json, and for version 3, from deployments/sepolia-v3.json. */
export interface KnownContractsV2 {
  readonly factory: Address
  readonly verifiers: Readonly<Record<AlgorithmName, { readonly address: Address; readonly codeHash: Hash }>>
  readonly fromBlock: bigint
}

export type VaultReport = ContractEventArgsFromTopics<typeof vaultAbi, 'HybridSignatureVerified'>
export type EntryPointReport = ContractEventArgsFromTopics<typeof entryPoint09Abi, 'UserOperationEvent'>

/** An operation whose sender says that it checked both signatures. Anyone can say that. */
export interface ReportedOperation {
  readonly packed: PackedUserOperation
  /** Computed here from the fields of `packed`. */
  readonly hash: Hash
  /** The sender's HybridSignatureVerified events. A real vault emits one for each operation. */
  readonly vaultReports: readonly VaultReport[]
  /** The place of the first of them in its block. It tells which key changes came before. */
  readonly reportIndex?: number | undefined
  /** The EntryPoint's event for `hash`. */
  readonly entryPointReport: EntryPointReport | undefined
}

export interface ReportedTransaction {
  readonly hash: Hash
  readonly blockNumber: bigint
  /** Gas that the whole transaction used. */
  readonly gasUsed: bigint
  readonly operations: readonly ReportedOperation[]
  /** Contracts that emitted the event, but sent no operation in this transaction. */
  readonly impostors: readonly Address[]
}

/** Reads a transaction and finds the operations to prove. */
export async function readTransaction(client: PublicClient, hash: Hash): Promise<ReportedTransaction> {
  const [transaction, receipt] = await Promise.all([
    client.getTransaction({ hash }),
    client.getTransactionReceipt({ hash }),
  ]).catch((error) => {
    if (findError(error, 'TransactionNotFoundError') || findError(error, 'TransactionReceiptNotFoundError'))
      throw new VaultError('TRANSACTION_NOT_FOUND', 'The node has no finished transaction with this hash.', error)
    throw error
  })

  const reports = parseEventLogs({ abi: vaultAbi, eventName: 'HybridSignatureVerified', logs: receipt.logs })
  const executed = parseEventLogs({
    abi: entryPoint09Abi,
    eventName: 'UserOperationEvent',
    logs: receipt.logs.filter(({ address }) => isAddressEqual(address, ENTRY_POINT)),
  })

  // EntryPoint v0.9 takes operations only from a transaction that calls it directly, so none can be hidden deeper.
  const packed =
    transaction.to && isAddressEqual(transaction.to, ENTRY_POINT) ? decodeOperations(transaction.input) : []
  const operations = packed.flatMap((operation) => {
    const hash = hashPackedOperation(operation)
    const own = reports.filter(({ address }) => isAddressEqual(address, operation.sender))
    if (own.length === 0) return [] // some other account in the same bundle
    // One sender can have several operations in a bundle. An event with an unknown hash counts for each of them.
    const known = new Set(packed.map(hashPackedOperation))
    const counted = own.filter(({ args: { userOpHash } }) => userOpHash === hash || !known.has(userOpHash))
    return {
      packed: operation,
      hash,
      vaultReports: counted.map(({ args }) => args),
      reportIndex: counted[0]?.logIndex,
      entryPointReport: executed.find(({ args }) => args.userOpHash === hash)?.args,
    }
  })
  const impostors = reports
    .map(({ address }) => getAddress(address))
    .filter((address) => !packed.some(({ sender }) => isAddressEqual(sender, address)))
  return {
    hash,
    blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed,
    operations,
    impostors: [...new Set(impostors)],
  }
}

function decodeOperations(input: Hex): readonly PackedUserOperation[] {
  try {
    const { functionName, args } = decodeFunctionData({ abi: entryPoint09Abi, data: input })
    return functionName === 'handleOps' ? args[0] : []
  } catch {
    return []
  }
}

/** What the factory recorded when it created a vault. */
export interface VaultCreation {
  readonly vault: Address
  readonly ecdsaOwner: Address
  readonly pqKeyId: Hash
  readonly algorithm: AlgorithmName
  readonly publicKey: Hex
}

/** Finds the one event of a vault's creation. `search` returns it for a range of blocks. */
async function findCreation(
  { factory, fromBlock }: { factory: Address; fromBlock: bigint },
  vault: Address,
  toBlock: bigint,
  search: (start: bigint, end: bigint) => Promise<VaultCreation[]>,
): Promise<VaultCreation> {
  const { found, from } = await searchBack(search, fromBlock, toBlock, { isUnique: true })
  if (found[0]) return found[0]
  if (from > fromBlock)
    throw new Error(`the node no longer has events before block ${from}, so it can't say which contract made the vault`)
  throw new VaultError('VAULT_NOT_FOUND', `The known factory ${factory} did not create ${vault}.`)
}

const findCreationV1 = (client: PublicClient, contracts: KnownContracts, vault: Address, toBlock: bigint) =>
  findCreation(contracts, vault, toBlock, async (start, end) => {
    const events = await client.getContractEvents({
      address: contracts.factory,
      abi: factoryAbi,
      eventName: 'VaultCreated',
      args: { vault },
      fromBlock: start,
      toBlock: end,
      strict: true,
    })
    return events.map(({ args: { mldsaPublicKey, ...args } }) => ({
      ...args,
      algorithm: 'ML-DSA-65' as const,
      publicKey: mldsaPublicKey,
    }))
  })

const known = (id: number): AlgorithmName => {
  const name = algorithmById(id)
  if (!name) throw new VaultError('VAULT_MISMATCH', `Unknown algorithm number ${id}.`)
  return name
}

/** Version 3 kept the event of version 2, so this finds both. */
const findCreationV2 = (client: PublicClient, contracts: KnownContractsV2, vault: Address, toBlock: bigint) =>
  findCreation(contracts, vault, toBlock, async (start, end) => {
    const events = await client.getContractEvents({
      address: contracts.factory,
      abi: factoryV2Abi,
      eventName: 'VaultCreated',
      args: { vault },
      fromBlock: start,
      toBlock: end,
      strict: true,
    })
    return events.map(({ args }) => ({ ...args, algorithm: known(args.algorithm) }))
  })

/** A post-quantum key that a vault used, with where it comes from. */
export interface UsedKey {
  readonly algorithm: AlgorithmName
  readonly publicKey: Hex
  readonly pqKeyId: Hash
  /** The vault took it with a change, after its creation. */
  readonly isChanged: boolean
}

/** The key that a version 2 vault used when it emitted its report: the last change before that, or the first key. */
async function findKeyAt(
  client: PublicClient,
  { fromBlock }: KnownContractsV2,
  creation: Promise<VaultCreation>,
  vault: Address,
  blockNumber: bigint,
  reportIndex: number,
): Promise<UsedKey> {
  const search = async (start: bigint, end: bigint) => {
    const events = await client.getContractEvents({
      address: vault,
      abi: vaultV2Abi,
      eventName: 'AlgorithmChanged',
      fromBlock: start,
      toBlock: end,
      strict: true,
    })
    return events.filter((event) => event.blockNumber < blockNumber || event.logIndex < reportIndex)
  }
  // Newest first, so the last one of the first chunk that has any is the right one, also if older events are gone.
  const { found, from } = await searchBack(search, fromBlock, blockNumber, { isUnique: true })
  const last = found.at(-1)?.args
  if (last)
    return {
      algorithm: known(last.newAlgorithm),
      publicKey: last.publicKey,
      pqKeyId: last.newKeyId,
      isChanged: true,
    }
  if (from > fromBlock)
    throw new Error(`the node no longer has events before block ${from}, so it can't say which key the vault used`)
  return { ...(await creation), isChanged: false }
}

/** What a version 3 vault had when it emitted its report: its key, its owner and the version of both. */
interface UsedKeys {
  readonly key: UsedKey
  readonly owner: Address
  readonly keyVersion: bigint
}

async function findKeysAt(
  client: PublicClient,
  { fromBlock }: KnownContractsV2,
  creation: Promise<VaultCreation>,
  vault: Address,
  blockNumber: bigint,
  reportIndex: number,
): Promise<UsedKeys> {
  // The last change of one kind before the report. Newest first, as in `findKeyAt`.
  async function findLast<T extends { blockNumber: bigint; logIndex: number }>(
    search: (fromBlock: bigint, toBlock: bigint) => Promise<T[]>,
  ): Promise<T | undefined> {
    const { found, from } = await searchBack(
      async (start, end) =>
        (await search(start, end)).filter((event) => event.blockNumber < blockNumber || event.logIndex < reportIndex),
      fromBlock,
      blockNumber,
      { isUnique: true },
    )
    if (found.length === 0 && from > fromBlock)
      throw new Error(`the node no longer has events before block ${from}, so it can't say which keys the vault had`)
    return found.at(-1)
  }
  const contract = { address: vault, abi: vaultV3Abi, strict: true } as const
  const [change, ownerChange] = await Promise.all([
    findLast((from, to) =>
      client.getContractEvents({ ...contract, eventName: 'AlgorithmChanged', fromBlock: from, toBlock: to }),
    ),
    findLast((from, to) =>
      client.getContractEvents({ ...contract, eventName: 'OwnerChanged', fromBlock: from, toBlock: to }),
    ),
  ])
  const versions = [change?.args.keyVersion ?? 0n, ownerChange?.args.keyVersion ?? 0n] as const
  return {
    key: change
      ? {
          algorithm: known(change.args.newAlgorithm),
          publicKey: change.args.publicKey,
          pqKeyId: change.args.newKeyId,
          isChanged: true,
        }
      : { ...(await creation), isChanged: false },
    owner: ownerChange?.args.newOwner ?? (await creation).ecdsaOwner,
    keyVersion: versions[0] > versions[1] ? versions[0] : versions[1],
  }
}

export interface Check {
  /** What has to be true. */
  readonly title: string
  /** `not-run` means that nobody knows, for example because the node did not answer. It never counts as a pass. */
  readonly status: 'pass' | 'fail' | 'not-run'
  /** The values that were compared, with where each comes from. */
  readonly values: readonly (readonly [source: string, value: string])[]
  /** Why it failed or did not run, if the values don't show it. */
  readonly reason?: string
}

export interface Proof {
  /** Always the same eight, in the same order. */
  readonly checks: readonly Check[]
  /** True only if every check passed. */
  readonly isProven: boolean
  readonly signature: SignatureParts | undefined
  readonly creation: VaultCreation | undefined
  /** The post-quantum key that signed, by the vault's own events. */
  readonly key: UsedKey | undefined
  /** The hash that both keys signed. In versions 1 and 2 it is the operation's. */
  readonly signedHash: Hash | undefined
  /** What both keys signed, in version 3. A wallet could show it. */
  readonly message: SignableMessage | undefined
}

/** viem also reports a node's internal errors as reverts, but those say nothing about the contract. */
function isRevert(error: unknown): boolean {
  const reverted = findError<ContractFunctionRevertedError>(error, 'ContractFunctionRevertedError')
  return reverted !== undefined && (reverted.data !== undefined || /revert/i.test(reverted.reason ?? ''))
}

async function runCheck(
  title: string,
  compare: () => Promise<{ isTrue: boolean; values: Check['values'] }>,
): Promise<Check> {
  try {
    const { isTrue, values } = await compare()
    return { title, status: isTrue ? 'pass' : 'fail', values }
  } catch (error) {
    // Not viem's `message`: it holds the node's URL, which can hold a key.
    const { details, shortMessage, message } = error as BaseError
    const isAnswer = error instanceof VaultError || isRevert(error) || findError(error, 'ContractFunctionZeroDataError')
    if (isAnswer) return { title, status: 'fail', values: [], reason: shortMessage || message }
    return { title, status: 'not-run', values: [], reason: details || shortMessage || message }
  }
}

const sameHex = (...values: Hex[]) => new Set(values.map((value) => value.toLowerCase())).size === 1

/** What differs between the versions of the vault. */
interface Expected {
  /** How the titles call the post-quantum signature and its scheme. */
  readonly words: { readonly short: string; readonly scheme: string; readonly file: string }
  readonly creation: Promise<VaultCreation>
  readonly key: Promise<UsedKey>
  readonly algorithm: Promise<AlgorithmName>
  readonly verifier: Promise<{ address: Address; codeHash: Hash }>
  /** Version 1 vaults never change, so what they store now is what they used. */
  readonly isFixed: boolean
  /** Only in version 3, whose owner can change and whose keys sign a message instead of the operation's hash. */
  readonly v3?: { readonly owner: Promise<Address>; readonly message: Promise<SignableMessage> }
}

/** Runs the eight checks for a version 1 vault. It changes nothing on the chain and needs no wallet. */
export function proveOperation(
  client: PublicClient,
  contracts: KnownContracts,
  { blockNumber }: Pick<ReportedTransaction, 'blockNumber'>,
  operation: ReportedOperation,
): Promise<Proof> {
  const creation = findCreationV1(client, contracts, operation.packed.sender, blockNumber)
  return prove(client, operation, {
    words: { short: 'ML-DSA', scheme: 'ML-DSA-65', file: 'deployments/sepolia.json' },
    creation,
    key: creation.then((created) => ({ ...created, isChanged: false })),
    algorithm: Promise.resolve('ML-DSA-65'),
    verifier: Promise.resolve({ address: contracts.verifier, codeHash: contracts.verifierCodeHash }),
    isFixed: true,
  })
}

/** The same eight checks for a version 2 vault, with the key that it used at the time. */
export function proveOperationV2(
  client: PublicClient,
  contracts: KnownContractsV2,
  { blockNumber }: Pick<ReportedTransaction, 'blockNumber'>,
  operation: ReportedOperation,
): Promise<Proof> {
  const { sender } = operation.packed
  const creation = findCreationV2(client, contracts, sender, blockNumber)
  const key = findKeyAt(client, contracts, creation, sender, blockNumber, operation.reportIndex ?? 0)
  return prove(client, operation, {
    words: { short: 'post-quantum', scheme: 'post-quantum', file: 'deployments/sepolia-v2.json' },
    creation,
    key,
    algorithm: key.then(({ algorithm }) => algorithm),
    verifier: key.then(({ algorithm }) => contracts.verifiers[algorithm]),
    isFixed: false,
  })
}

/** The same eight checks for a version 3 vault, with the keys, the owner and the message of that time. */
export function proveOperationV3(
  client: PublicClient,
  contracts: KnownContractsV2,
  { blockNumber }: Pick<ReportedTransaction, 'blockNumber'>,
  operation: ReportedOperation,
): Promise<Proof> {
  const { packed, hash } = operation
  const creation = findCreationV2(client, contracts, packed.sender, blockNumber)
  const used = findKeysAt(client, contracts, creation, packed.sender, blockNumber, operation.reportIndex ?? 0)
  const algorithm = used.then(({ key }) => key.algorithm)
  return prove(client, operation, {
    words: { short: 'post-quantum', scheme: 'post-quantum', file: 'deployments/sepolia-v3.json' },
    creation,
    key: used.then(({ key }) => key),
    algorithm,
    verifier: algorithm.then((name) => contracts.verifiers[name]),
    isFixed: false,
    v3: {
      owner: used.then(({ owner }) => owner),
      message: used.then(({ keyVersion }) => operationMessage({ address: packed.sender, keyVersion }, packed, hash)),
    },
  })
}

async function prove(
  client: PublicClient,
  { packed, hash, vaultReports, entryPointReport }: ReportedOperation,
  {
    words: { short, scheme, file },
    creation,
    key: usedKey,
    algorithm: usedAlgorithm,
    verifier: expectedVerifier,
    isFixed,
    v3,
  }: Expected,
): Promise<Proof> {
  const inTitle = short === 'ML-DSA' ? 'The ML-DSA key' : 'The post-quantum key'
  const { sender } = packed
  const vault = { address: sender, abi: vaultAbi } as const
  const [report] = vaultReports
  // Several checks need these, so each is read once. Whichever check waits for it reports a problem.
  const signature = (async () => decodeSignature(packed.signature))()
  const verifier = isFixed ? client.readContract({ ...vault, functionName: 'pqVerifier' }) : undefined
  const reported = (async () => {
    if (!report) throw new VaultError('VAULT_MISMATCH', 'The sender has no event for this operation.')
    return report
  })()
  const signedHash = v3 ? v3.message.then(hashMessage712) : Promise.resolve(hash)
  const owner = v3?.owner ?? client.readContract({ ...vault, functionName: 'ecdsaOwner' })
  for (const shared of [
    creation,
    usedKey,
    usedAlgorithm,
    expectedVerifier,
    signature,
    verifier,
    reported,
    signedHash,
    owner,
    v3?.message,
  ])
    shared?.catch(() => {})

  const checks = await Promise.all([
    runCheck('The EntryPoint ran this operation, and it succeeded', async () => ({
      isTrue: entryPointReport?.success === true && isAddressEqual(entryPointReport.sender, sender),
      values: [
        ['Operation, computed from its fields', hash],
        ['Operation in the EntryPoint’s event', entryPointReport?.userOpHash ?? 'none'],
        [
          'Result in the EntryPoint’s event',
          entryPointReport ? (entryPointReport.success ? 'success' : 'failed') : 'none',
        ],
      ],
    })),

    runCheck('The transaction carries both signatures that the vault reported', async () => {
      const [{ ecdsa, mldsa, expandedKey }, event, algorithm] = await Promise.all([signature, reported, usedAlgorithm])
      const { signatureBytes, keyBytes } = ALGORITHMS[algorithm]
      const [ecdsaHash, mldsaHash] = [keccak256(ecdsa), keccak256(mldsa)]
      return {
        isTrue:
          vaultReports.length === 1 &&
          size(ecdsa) === ECDSA_SIGNATURE_BYTES &&
          size(mldsa) === signatureBytes &&
          size(expandedKey) === keyBytes &&
          sameHex(ecdsaHash, event.ecdsaSignatureHash) &&
          sameHex(mldsaHash, event.mldsaSignatureHash),
        values: [
          ['ECDSA signature, hashed here', ecdsaHash],
          ['ECDSA signature in the vault’s event', event.ecdsaSignatureHash],
          [`${short === 'ML-DSA' ? short : 'Post-quantum'} signature, hashed here`, mldsaHash],
          [`${short === 'ML-DSA' ? short : 'Post-quantum'} signature in the vault’s event`, event.mldsaSignatureHash],
        ],
      }
    }),

    runCheck(`The signed ${v3 ? 'message' : 'hash'} belongs to exactly this operation`, async () => {
      const [{ userOpHash }, signed] = await Promise.all([reported, signedHash])
      return {
        isTrue: sameHex(hash, userOpHash),
        values: [
          ['Computed from the operation’s fields', hash],
          ['In the vault’s event', userOpHash],
          ...(v3 ? ([['Message built here from the operation, hashed', signed]] as const) : []),
        ],
      }
    }),

    runCheck(
      isFixed
        ? `${inTitle} is the one that this vault was created with`
        : `${inTitle} is the one that this vault had then`,
      async () => {
        const [{ expandedKey }, { algorithm, publicKey, pqKeyId, isChanged }, event, stored] = await Promise.all([
          signature,
          usedKey,
          reported,
          client.readContract({ ...vault, functionName: 'pqKeyId' }),
        ])
        const key = expandKey(publicKey, algorithm)
        return {
          isTrue:
            sameHex(key.expanded, expandedKey) &&
            sameHex(key.id, pqKeyId, event.pqKeyId) &&
            (!isFixed || sameHex(key.id, stored)),
          values: [
            [
              `Public key from the vault’s ${isChanged ? 'last change before' : 'creation'}, expanded and hashed here`,
              key.id,
            ],
            ['Key in the transaction, hashed here', keccak256(expandedKey)],
            isFixed
              ? ['Key fingerprint that the vault stores', stored]
              : ['Key fingerprint in the vault’s event', event.pqKeyId],
          ],
        }
      },
    ),

    runCheck(`The ${scheme} signature is valid in a library that shares no code with the contracts`, async () => {
      const [{ mldsa }, { algorithm, publicKey }, signed] = await Promise.all([signature, usedKey, signedHash])
      const isValid = verifyPq(algorithm, signed, mldsa, publicKey)
      return {
        isTrue: isValid,
        values: [
          ['Library', '@noble/post-quantum'],
          ...(isFixed ? [] : ([['Algorithm', algorithm]] as const)),
          ['Signed hash', signed],
          ['Answer', isValid ? 'valid' : 'not valid'],
        ],
      }
    }),

    runCheck(`The on-chain verifier accepts the ${scheme} signature`, async () => {
      const [{ mldsa, expandedKey }, { address }, signed] = await Promise.all([signature, expectedVerifier, signedHash])
      const answer = await askVerifier(client, address, { hash: signed, mldsa, expandedKey })
      return {
        isTrue: answer === VERIFIER_ACCEPTS,
        values: [
          ['Verifier', address],
          ['Its answer now', answer],
          ['Its answer to a valid signature', VERIFIER_ACCEPTS],
        ],
      }
    }),

    runCheck('The ECDSA signature is by the vault’s owner', async () => {
      const [{ ecdsa }, event, expectedOwner, signed] = await Promise.all([signature, reported, owner, signedHash])
      const signer = await recoverSigner(signed, ecdsa)
      return {
        isTrue: signer !== undefined && sameHex(signer, expectedOwner, event.ecdsaSigner),
        values: [
          ['Signer, recovered here', signer ?? 'none, the signature breaks the vault’s rules'],
          [v3 ? 'Owner of the vault then, from its events' : 'Owner that the vault stores', expectedOwner],
        ],
      }
    }),

    runCheck('The known factory created the vault, and the verifier’s code is the recorded one', async () => {
      const { address, codeHash: recorded } = await expectedVerifier
      const [{ vault: created }, event, used, code] = await Promise.all([
        creation,
        reported,
        verifier,
        client.getCode({ address }),
      ])
      const codeHash = keccak256(code ?? '0x')
      return {
        isTrue:
          sameHex(created, sender) &&
          sameHex(used ?? event.pqVerifier, address, event.pqVerifier) &&
          sameHex(codeHash, recorded),
        values: [
          ['Sender of the operation', sender],
          ['Vault in the factory’s event', created],
          ['Verifier that the vault uses', used ?? event.pqVerifier],
          [`Verifier in ${file}`, address],
          ['Code of the verifier, hashed here', codeHash],
          [`Code hash in ${file}`, recorded],
        ],
      }
    }),
  ])

  return {
    checks,
    isProven: checks.every(({ status }) => status === 'pass'),
    signature: await signature.catch(() => undefined),
    creation: await creation.catch(() => undefined),
    key: await usedKey.catch(() => undefined),
    signedHash: await signedHash.catch(() => undefined),
    message: await v3?.message.catch(() => undefined),
  }
}

/** Inverts one byte. */
export function invertByte(value: Hex, position: number): { changed: Hex; before: Hex; after: Hex } {
  const before = slice(value, position, position + 1)
  const after = `0x${(Number(before) ^ 0xff).toString(16).padStart(2, '0')}` as const
  const start = 2 + 2 * position
  return { changed: `0x${value.slice(2, start)}${after.slice(2)}${value.slice(start + 2)}`, before, after }
}

export interface ForgeryAttempt extends LiveAnswer {
  readonly askedContract: 'verifier' | 'vault'
  readonly isForged: boolean
  /** The answer without the zeros around it, or `reverted`. */
  readonly answer: string
  readonly isAccepted: boolean
}

export interface ForgeryTest {
  /** Which byte of the ML-DSA signature was changed, counted from 0 as in {@link invertByte}. */
  readonly position: number
  /** How many bytes the signature has, as the verifier reads it. */
  readonly size: number
  readonly before: Hex
  readonly after: Hex
  /** The real signature is tried as well. Without that, a refusal would prove nothing. */
  readonly attempts: readonly ForgeryAttempt[]
  /**
   * The vault has changed a key since, so it refuses the old real signatures too. Then only the verifier is asked.
   */
  readonly hasNewKey: boolean
  /** Every contract that was asked accepted the real signature and refused the forged one. */
  readonly isAsExpected: boolean
}

/**
 * Changes one byte of the ML-DSA signature and asks the live contracts again, with calls that send nothing.
 *
 * The vault gets the valid ECDSA signature each time. So this is also what an attacker who has broken ECDSA would get.
 */
export async function tryToForge(
  client: PublicClient,
  /** `signedHash` is the proof's. Without it, the keys signed the operation's own hash, as in versions 1 and 2. */
  { verifier, signedHash }: Pick<Deployment, 'verifier'> & { readonly signedHash?: Hash | undefined },
  { packed, hash }: Pick<ReportedOperation, 'packed' | 'hash'>,
  position?: number,
  /** Gets each answer as it arrives. */
  onAttempt?: (attempt: ForgeryAttempt) => void,
): Promise<ForgeryTest> {
  const signed = signedHash ?? hash
  const { ecdsa, mldsa, expandedKey } = decodeSignature(packed.signature)
  position ??= Math.floor(Math.random() * size(mldsa))
  const { changed, before, after } = invertByte(mldsa, position)

  const askTheVerifier = async (signature: Hex, isForged: boolean): Promise<ForgeryAttempt> => {
    const answer = await askLive(client, verifierCall(verifier, { hash: signed, mldsa: signature, expandedKey }), block)
    const isAccepted = verifierAccepts(answer)
    return report({ ...answer, askedContract: 'verifier', isForged, isAccepted, answer: shorten(answer.raw, 4) })
  }
  // As the EntryPoint asks before it runs an operation. The nonce is the EntryPoint's own check, so it does not matter
  // here that this operation has already run.
  const askTheVault = async (signature: Hex, isForged: boolean): Promise<ForgeryAttempt> => {
    const forged = { ...packed, signature: encodeSignature({ ecdsa, mldsa: signature, expandedKey }) }
    const data = encodeFunctionData({ abi: vaultAbi, functionName: 'validateUserOp', args: [forged, hash, 0n] })
    const answer = await askLive(client, { to: packed.sender, from: ENTRY_POINT, data }, block)
    const { raw } = answer
    const code = raw && size(raw) === 32 ? hexToBigInt(raw) : undefined
    const text = code?.toString() ?? shorten(raw, 32)
    return report({ ...answer, askedContract: 'vault', isForged, isAccepted: code === 0n, answer: text })
  }
  const report = (attempt: ForgeryAttempt) => {
    onAttempt?.(attempt)
    return attempt
  }
  const shorten = (raw: Hex | undefined, bytes: number) =>
    raw === undefined ? 'reverted' : size(raw) > bytes ? slice(raw, 0, bytes) : raw

  // In version 3 the message holds the version of the keys, so after any change the vault expects another one.
  // All at one block. Otherwise a change of the key in between would look like a wrong answer.
  const block = await liveBlock(client)
  const [stored, expected] = await Promise.all([
    readAtNewBlock(() =>
      client.readContract({ address: packed.sender, abi: vaultAbi, functionName: 'pqKeyId', blockNumber: block }),
    ),
    sameHex(signed, hash)
      ? hash
      : readAtNewBlock(() =>
          client.readContract({
            address: packed.sender,
            abi: vaultV3Abi,
            functionName: 'operationHash',
            args: [packed, hash],
            blockNumber: block,
          }),
        ),
  ])
  const hasNewKey = !sameHex(stored, keccak256(expandedKey)) || !sameHex(expected, signed)
  const attempts = await Promise.all([
    askTheVerifier(mldsa, false),
    askTheVerifier(changed, true),
    ...(hasNewKey ? [] : [askTheVault(mldsa, false), askTheVault(changed, true)]),
  ])
  return {
    position,
    size: size(mldsa),
    before,
    after,
    attempts,
    hasNewKey,
    isAsExpected: attempts.every(({ isForged, isAccepted }) => isForged !== isAccepted),
  }
}
