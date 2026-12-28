const WINDOW_MS = 60_000

/**
 * Counts requests per minute, for one client and for everyone together. The total protects the bundler key, because a
 * client can pretend to be many.
 *
 * The counts are in this process's memory. With several servers, each one allows this much.
 */
export function rateLimiter({ perClient, total }: { perClient: number; total: number }) {
  let windowStart = 0
  let all = 0
  const clients = new Map<string, number>()

  return (client: string, now = Date.now()): boolean => {
    if (now - windowStart >= WINDOW_MS) {
      windowStart = now
      all = 0
      clients.clear()
    }
    const count = clients.get(client) ?? 0
    if (count >= perClient || all >= total) return false
    clients.set(client, count + 1)
    all++
    return true
  }
}

/** The last address in X-Forwarded-For is the one that the nearest proxy saw. Those before it are the client's claim. */
export const clientOf = (request: Request): string =>
  request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || 'unknown'
