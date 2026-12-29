import type { Hex, PublicClient } from 'viem'
import { VaultError } from './errors.ts'
import { checkHashes, hashToSign, messageToSign } from './messages.ts'
import type { SignedOperation } from './operation.ts'
import type { PreparedOperation } from './prepare.ts'
import { encodeSignature, verifyEcdsa, verifyPq } from './signature.ts'
import type { Vault } from './vault.ts'
import {
  assertPqSigner,
  assertSnap,
  assertWallet,
  signWithMetaMask,
  signMessageWithPqSigner,
  signWithPqSigner,
  signWithSnap,
  type WalletProvider,
} from './wallet.ts'

/** Version 1 uses the QuantumShield Snap, and the later versions our own. */
const assertSnapOf = ({ version }: Vault, provider: WalletProvider) =>
  version === 1 ? assertSnap(provider) : assertPqSigner(provider)

/** Approval 1 of 2. Returns MetaMask's signature after checking it. */
export async function approveWithMetaMask({
  client,
  provider,
  vault,
  prepared: { operation, hash },
}: {
  client: PublicClient
  provider: WalletProvider
  vault: Vault
  prepared: PreparedOperation
}): Promise<Hex> {
  await assertWallet(provider, vault.owner)
  await assertSnapOf(vault, provider) // or the first approval would be for nothing
  // The caller shows `hash` to the user, so it has to be the hash of what gets signed.
  if ((await checkHashes(client, vault, operation)) !== hash)
    throw new VaultError('HASH_MISMATCH', 'The operation changed after it was prepared.')

  const ecdsa = await signWithMetaMask(provider, vault.owner, messageToSign(vault, operation))
  if (!(await verifyEcdsa(hashToSign(vault, operation), ecdsa, vault.owner)))
    throw new VaultError('ECDSA_INVALID', 'The signature from MetaMask is not by the owner of the vault.')
  return ecdsa
}

/** Approval 2 of 2. Checks the Snap's signature and puts both together. */
export async function approveWithSnap({
  provider,
  vault,
  prepared: { operation, hash },
  ecdsa,
}: {
  provider: WalletProvider
  vault: Vault
  prepared: PreparedOperation
  ecdsa: Hex
}): Promise<SignedOperation> {
  await assertWallet(provider, vault.owner)
  await assertSnapOf(vault, provider)
  const { key } = vault
  // Only version 3 has a message that the Snap can show. The versions before sign the bare hash.
  const mldsa =
    vault.version === 1
      ? await signWithSnap(provider, { hash, ecdsa, publicKey: key.raw })
      : vault.version === 2
        ? await signWithPqSigner(provider, { hash, key })
        : await signMessageWithPqSigner(provider, { message: messageToSign(vault, operation), key })
  if (!verifyPq(key.algorithm, hashToSign(vault, operation), mldsa, key.raw))
    throw new VaultError('MLDSA_INVALID', 'The signature from the Snap is not valid for this operation.')
  return { operation, hash, signature: encodeSignature({ ecdsa, mldsa, expandedKey: key.expanded }) }
}

/** Both approvals, one after the other. An app that shows them as two steps calls the functions above instead. */
export async function signOperation(request: Parameters<typeof approveWithMetaMask>[0]): Promise<SignedOperation> {
  return approveWithSnap({ ...request, ecdsa: await approveWithMetaMask(request) })
}
