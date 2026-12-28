/** publicnode.com refuses more than 50,000 blocks at once, and keeps events for about a week. */
const CHUNK = 10_000n

/**
 * Runs a search over all blocks, or back from the latest one in chunks until the node refuses. Returns the block from
 * which on it searched. With `isUnique`, it stops at the first chunk that has a result.
 */
export async function searchBack<T>(
  search: (fromBlock: bigint, toBlock: bigint) => Promise<T[]>,
  first: bigint,
  latest: bigint,
  { isUnique = false }: { isUnique?: boolean } = {},
): Promise<{ found: T[]; from: bigint }> {
  try {
    return { found: await search(first, latest), from: first }
  } catch {
    // Too many blocks at once, or some are too old.
  }
  let found: T[] = []
  let from = latest + 1n
  while (from > first && !(isUnique && found.length > 0)) {
    const chunkStart = from - CHUNK > first ? from - CHUNK : first
    try {
      found = [...(await search(chunkStart, from - 1n)), ...found]
    } catch (error) {
      if (from > latest) throw error // not even the latest events
      break
    }
    from = chunkStart
  }
  return { found, from }
}
