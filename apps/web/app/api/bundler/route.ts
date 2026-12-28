import { askUpstream, jsonRpcRoute } from '@/lib/server/json-rpc.ts'
import { rateLimiter } from '@/lib/server/rate-limit.ts'
import { bundlerRequest, MAX_BUNDLER_REQUEST_BYTES } from '@/lib/server/schemas.ts'

/** Pimlico on Sepolia, with the key if there is one. BUNDLER_URL replaces it, for example with a self-hosted Alto. */
function bundlerUrl(): string {
  const { BUNDLER_URL, PIMLICO_API_KEY } = process.env
  if (BUNDLER_URL) return BUNDLER_URL
  return PIMLICO_API_KEY
    ? `https://api.pimlico.io/v2/11155111/rpc?apikey=${encodeURIComponent(PIMLICO_API_KEY)}`
    : 'https://public.pimlico.io/v2/11155111/rpc'
}

/** The bundler's key stays on the server. The bundler and the vault decide whether a signature is valid, never this route. */
export const POST = jsonRpcRoute({
  schema: bundlerRequest,
  maxBytes: MAX_BUNDLER_REQUEST_BYTES,
  allow: rateLimiter({ perClient: 90, total: 600 }),
  answer: async (request) => {
    const { result, error } = await askUpstream(bundlerUrl(), request)
    return error ? { error: { code: error.code, message: error.message } } : { result }
  },
})
