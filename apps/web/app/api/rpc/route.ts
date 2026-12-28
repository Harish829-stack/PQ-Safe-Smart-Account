import { askUpstream, jsonRpcRoute, type RpcAnswer } from '@/lib/server/json-rpc.ts'
import { rateLimiter } from '@/lib/server/rate-limit.ts'
import { chainRequest, MAX_CHAIN_REQUEST_BYTES } from '@/lib/server/schemas.ts'

const PUBLIC_RPC = 'https://ethereum-sepolia-rpc.publicnode.com'
/** The answer to a call that reverts. Every node would say the same. */
const isRevert = ({ error }: RpcAnswer) => error?.code === 3 || /revert/i.test(error?.message ?? '')

/** Read-only chain data. When our own node fails or refuses, for example a long event search, it asks a public one. */
export const POST = jsonRpcRoute({
  schema: chainRequest,
  maxBytes: MAX_CHAIN_REQUEST_BYTES,
  allow: rateLimiter({ perClient: 300, total: 3000 }),
  answer: async (request) => {
    const { SEPOLIA_RPC_URL, SEPOLIA_RPC_FALLBACK_URL } = process.env
    const fallback = SEPOLIA_RPC_FALLBACK_URL || PUBLIC_RPC
    if (SEPOLIA_RPC_URL) {
      const answer = await askUpstream(SEPOLIA_RPC_URL, request).catch(() => undefined)
      if (answer && (!answer.error || isRevert(answer))) return answer
    }
    return askUpstream(fallback, request)
  },
})
