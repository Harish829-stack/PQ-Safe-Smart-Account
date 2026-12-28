import type { PublicClient } from 'viem'
import { VaultError } from './errors.ts'
import { checkHash, type SignedOperation } from './operation.ts'
import type { PreparedOperation } from './prepare.ts'
import { encodeSignature, verifyEcdsa, verifyMldsa } from './signature.ts'
import type { Vault } from './vault.ts'
import { assertSnap, assertWallet, signWithMetaMask, signWithSnap, type WalletProvider } from './wallet.ts'

/** Which of the two approvals the user is being asked for. */
export type SigningStep = 'ecdsa' | 'mldsa'

/** Collects both signatures and checks each one before it asks for the next. */
export async function signOperation({
  client,
  provider,
  vault,
  prepared: { operation, hash },
  onStep,
}: {
  client: PublicClient
  provider: WalletProvider
  vault: Vault
  prepared: PreparedOperation
  onStep?: (step: SigningStep) => void
}): Promise<SignedOperation> {
  await assertWallet(provider, vault.owner)
  await assertSnap(provider)
  // The caller shows `hash` to the user, so it has to be the hash of what gets signed.
  if ((await checkHash(client, operation)) !== hash)
    throw new VaultError('HASH_MISMATCH', 'The operation changed after it was prepared.')

  onStep?.('ecdsa')
  const ecdsa = await signWithMetaMask(provider, vault.owner, operation)
  if (!(await verifyEcdsa(hash, ecdsa, vault.owner)))
    throw new VaultError('ECDSA_INVALID', 'The signature from MetaMask is not by the owner of the vault.')

  onStep?.('mldsa')
  const mldsa = await signWithSnap(provider, { hash, ecdsa, publicKey: vault.key.raw })
  if (!verifyMldsa(hash, mldsa, vault.key.raw))
    throw new VaultError('MLDSA_INVALID', 'The signature from the Snap is not valid for this operation.')

  return { operation, hash, signature: encodeSignature({ ecdsa, mldsa, expandedKey: vault.key.expanded }) }
}
