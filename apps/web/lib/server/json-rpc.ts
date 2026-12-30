import { z } from 'zod'
import { clientOf, type rateLimiter } from './rate-limit.ts'

/** Our answers carry a JSON-RPC error, so that viem reports the reason. */
export function rpcError(status: number, message: string, id: RpcId = null): Response {
  return Response.json({ jsonrpc: '2.0', id, error: { code: -32000, message } }, { status })
}

export type RpcId = string | number | null
export interface RpcRequest {
  method: string
  params: readonly unknown[]
}
export interface RpcAnswer {
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

const upstreamAnswer = z.object({
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string(), data: z.unknown().optional() }).optional(),
})

/** Only these may answer null, for something that is not in a block yet. */
const MAY_BE_NULL = ['eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getUserOperationReceipt']

/**
 * Asks one upstream server. Throws if it gives no JSON-RPC answer. A busy node can answer without a result. Passed on as
 * null, that looks to the page like a contract without code, or a vault that doesn't exist.
 */
export async function askUpstream(url: string, request: RpcRequest, timeoutMs = 20_000): Promise<RpcAnswer> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...request }),
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  })
  const { result, error } = upstreamAnswer.parse(await response.json())
  if (error) return { error }
  if (result === undefined || (result === null && !MAY_BE_NULL.includes(request.method)))
    throw new Error('The answer has no result.')
  return { result }
}

/** Reads at most `limit` bytes, whatever Content-Length says. Returns undefined if there are more. */
async function readText(request: Request, limit: number): Promise<string | undefined> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > limit) return undefined
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * A route that passes on a few JSON-RPC methods: same-origin requests only, with a rate limit, a size limit and a strict
 * schema. It never logs a request, because requests hold signatures.
 */
export function jsonRpcRoute({
  schema,
  maxBytes,
  allow,
  answer,
}: {
  schema: z.ZodType<RpcRequest>
  maxBytes: number
  allow: ReturnType<typeof rateLimiter>
  answer: (request: RpcRequest) => Promise<RpcAnswer>
}) {
  const envelope = z.object({
    jsonrpc: z.literal('2.0'),
    id: z.union([z.string().max(64), z.number()]),
    method: z.string(),
  })
  return async function handle(request: Request): Promise<Response> {
    const site = request.headers.get('sec-fetch-site')
    if (site && site !== 'same-origin') return rpcError(403, 'Requests from other sites are not allowed.')
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      return rpcError(415, 'The request must be JSON.')
    if (!allow(clientOf(request))) return rpcError(429, 'Too many requests. Wait a minute and try again.')

    const text = await readText(request, maxBytes)
    if (text === undefined) return rpcError(413, 'The request is too large.')
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      return rpcError(400, 'The request is not valid JSON.')
    }
    const head = envelope.safeParse(json)
    if (!head.success) return rpcError(400, 'The request is not a JSON-RPC 2.0 call.')
    const { id } = head.data
    const call = schema.safeParse(json)
    if (!call.success) return rpcError(400, `This ${head.data.method.slice(0, 64)} call is not allowed here.`, id)
    try {
      return Response.json({ jsonrpc: '2.0', id, ...(await answer(call.data)) })
    } catch {
      // The upstream's own error could contain its URL, and with it the key.
      return rpcError(502, 'The server did not get an answer. Try again.', id)
    }
  }
}
