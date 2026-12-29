import type { Address, Hash } from 'viem'

/** The payment that the overview attacks. The whole operation is large, so it is loaded only when somebody starts. */
export const PAYMENT: { transaction: Hash; vault: Address; owner: Address; to: Address; value: bigint } = {
  transaction: '0xddf5422453cb08937ccd570ddf1a7611ee175bc9873aeb1d56f172c5c39463cb',
  vault: '0x1FC7279694F1d11D82fe5c33837bC090d29d3520',
  owner: '0x8375c615DEdf492B1B2036c786EDBcfB0801c3cb',
  to: '0x878344AF84A404439Ea37cFB9b30DeFd7938741C',
  value: 100_000_000_000_000n,
}
