import type { Hex, PublicClient } from 'viem'
import { VaultError } from './errors.ts'
import { checkHash, type SignedOperation } from './operation.ts'
import type { PreparedOperation } from './prepare.ts'
import { encodeSignature, verifyEcdsa, verifyPq } from './signature.ts'
import type { Vault } from './vault.ts'
import {
  assertPqSigner,
  assertSnap,
  assertWallet,
  signWithMetaMask,
  signWithPqSigner,
  signWithSnap,
  type WalletProvider,
} from './wallet.ts'

/** Version 1 uses the QuantumShield Snap, and version 2 our own. */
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
  if ((await checkHash(client, operation)) !== hash)
    throw new VaultError('HASH_MISMATCH', 'The operation changed after it was prepared.')

  const ecdsa = await signWithMetaMask(provider, vault.owner, operation)
  if (!(await verifyEcdsa(hash, ecdsa, vault.owner)))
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
  const mldsa =
    vault.version === 1
      ? await signWithSnap(provider, { hash, ecdsa, publicKey: vault.key.raw })
      : await signWithPqSigner(provider, { hash, key: vault.key })
  if (!verifyPq(vault.key.algorithm, hash, mldsa, vault.key.raw))
    throw new VaultError('MLDSA_INVALID', 'The signature from the Snap is not valid for this operation.')
  return { operation, hash, signature: encodeSignature({ ecdsa, mldsa, expandedKey: vault.key.expanded }) }
}

/** Both approvals, one after the other. An app that shows them as two steps calls the functions above instead. */
export async function signOperation(request: Parameters<typeof approveWithMetaMask>[0]): Promise<SignedOperation> {
  return approveWithSnap({ ...request, ecdsa: await approveWithMetaMask(request) })
}
