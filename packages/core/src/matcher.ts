export interface QueueTicket {
  ticketId: string
  sidHash: string
  ipHash: string
  country: string | null
  hideIp: boolean
  excludedCountries: string[]
  lang: string
  autoTranslate?: boolean
  translatePassId?: string | null
  recentPeers: string[]
  joinedAt: number
}

export interface MatchPair {
  a: QueueTicket
  b: QueueTicket
}

export function pickShardIndex(
  shardCount: number,
  randomFn: () => number = Math.random,
): number {
  const safeCount = Math.max(1, Math.floor(shardCount))
  return Math.floor(randomFn() * safeCount)
}

export function areTicketsCompatible(
  a: QueueTicket,
  b: QueueTicket,
  nowMs = Date.now(),
): boolean {
  if (a.ticketId === b.ticketId) return false
  // Prevent self-matching across two tabs of the same browser session
  if (a.sidHash === b.sidHash) return false

  // Mutual country exclusion filters
  if (b.country && a.excludedCountries.includes(b.country)) return false
  if (a.country && b.excludedCountries.includes(a.country)) return false

  // Avoid immediately rematching recent partners for the first 8 seconds in queue
  const waitedMs = Math.max(nowMs - a.joinedAt, nowMs - b.joinedAt)
  if (waitedMs < 8_000) {
    if (a.recentPeers.includes(b.sidHash) || b.recentPeers.includes(a.sidHash)) {
      return false
    }
  }

  return true
}

/**
 * Pure in-memory match queue used inside each MatchQueueDO shard.
 * Keeps zero platform dependencies so it can be unit-tested or reused on Node/Redis.
 */
export class MatchQueueEngine {
  private readonly queue: QueueTicket[] = []

  get size(): number {
    return this.queue.length
  }

  enqueue(ticket: QueueTicket, nowMs = Date.now()): MatchPair | null {
    // Remove stale duplicate from the same session if rejoining
    this.removeBySid(ticket.sidHash)

    for (let i = 0; i < this.queue.length; i++) {
      const candidate = this.queue[i]!
      if (areTicketsCompatible(candidate, ticket, nowMs)) {
        this.queue.splice(i, 1)
        return { a: candidate, b: ticket }
      }
    }

    this.queue.push(ticket)
    return null
  }

  removeByTicketId(ticketId: string): boolean {
    const idx = this.queue.findIndex((t) => t.ticketId === ticketId)
    if (idx === -1) return false
    this.queue.splice(idx, 1)
    return true
  }

  removeBySid(sidHash: string): boolean {
    const idx = this.queue.findIndex((t) => t.sidHash === sidHash)
    if (idx === -1) return false
    this.queue.splice(idx, 1)
    return true
  }

  pruneExpired(maxWaitMs: number, nowMs = Date.now()): QueueTicket[] {
    const removed: QueueTicket[] = []
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (nowMs - this.queue[i]!.joinedAt > maxWaitMs) {
        removed.push(this.queue[i]!)
        this.queue.splice(i, 1)
      }
    }
    return removed
  }
}
