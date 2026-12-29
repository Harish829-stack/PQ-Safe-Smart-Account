import { decodeCalls, decodeSignature, ENTRY_POINT, hashPackedOperation, recoverSigner } from '@pq-vault/signing'
import { describe, expect, it } from 'vitest'
import { PAYMENT } from '@/components/landing/payment.ts'
import { recordedPayment } from '@/lib/recorded-payment.ts'

describe('the recorded payment', () => {
  const { hash, packed } = recordedPayment

  it('is complete: its hash covers every field, and the owner signed that hash', async () => {
    expect(ENTRY_POINT).toBe('0x433709009B8330FDa32311DF1C2AFA402eD8D009')
    expect(hashPackedOperation(packed)).toBe(hash)
    expect(await recoverSigner(hash, decodeSignature(packed.signature).ecdsa)).toBe(PAYMENT.owner)
  })

  it('is what the overview says before it is loaded', () => {
    const [call, ...more] = decodeCalls(packed.callData) ?? []
    expect(more).toEqual([])
    expect(call).toMatchObject({ to: PAYMENT.to, value: PAYMENT.value })
    expect(packed.sender).toBe(PAYMENT.vault)
    expect(recordedPayment.transaction).toBe(PAYMENT.transaction)
  })
})
