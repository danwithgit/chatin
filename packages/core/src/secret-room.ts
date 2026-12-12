export interface SecretGuestTicket {
  guestId: string
  sidHash: string
  country: string | null
  joinedAt: number
}

const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

export function generateSecretRoomCode(length = 8): string {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length]
  }
  return out
}

/**
 * Pure FIFO host + guest queue engine for 1-on-1 Secret Rooms (/r/:code).
 * Zero Cloudflare dependencies so it is unit-testable and hibernation-safe.
 */
export class SecretQueueEngine {
  private active: SecretGuestTicket | null = null
  private readonly waiting: SecretGuestTicket[] = []

  get activeGuest(): SecretGuestTicket | null {
    return this.active
  }

  get queueLength(): number {
    return this.waiting.length
  }

  getWaitingList(): readonly SecretGuestTicket[] {
    return this.waiting
  }

  /**
   * Adds a guest. If host is online and no guest is currently active,
   * promotes immediately; otherwise appends to the FIFO waiting queue.
   */
  enqueueGuest(
    guest: SecretGuestTicket,
    hostOnline: boolean,
  ): { status: 'active' } | { status: 'queued'; position: number } {
    // Prevent duplicate entries for same guestId
    this.removeGuest(guest.guestId)

    if (hostOnline && this.active === null) {
      this.active = guest
      return { status: 'active' }
    }

    this.waiting.push(guest)
    return { status: 'queued', position: this.waiting.length }
  }

  /**
   * Restores state cleanly after Durable Object hibernation.
   */
  restore(active: SecretGuestTicket | null, waiting: SecretGuestTicket[]): void {
    this.active = active
    this.waiting.length = 0
    const sorted = [...waiting].sort((a, b) => a.joinedAt - b.joinedAt)
    for (const g of sorted) {
      if (!active || g.guestId !== active.guestId) {
        this.waiting.push(g)
      }
    }
  }

  /**
   * Ends the current active chat (if any) and promotes the next guest in line.
   */
  promoteNext(hostOnline: boolean): {
    previous: SecretGuestTicket | null
    next: SecretGuestTicket | null
  } {
    const previous = this.active
    this.active = null

    if (!hostOnline || this.waiting.length === 0) {
      return { previous, next: null }
    }

    const next = this.waiting.shift() ?? null
    this.active = next
    return { previous, next }
  }

  /**
   * Removes a disconnecting guest (whether active or waiting).
   */
  removeGuest(guestId: string): { wasActive: boolean; removed: boolean } {
    if (this.active?.guestId === guestId) {
      this.active = null
      return { wasActive: true, removed: true }
    }
    const idx = this.waiting.findIndex((g) => g.guestId === guestId)
    if (idx !== -1) {
      this.waiting.splice(idx, 1)
      return { wasActive: false, removed: true }
    }
    return { wasActive: false, removed: false }
  }

  getPosition(guestId: string): number | null {
    const idx = this.waiting.findIndex((g) => g.guestId === guestId)
    return idx === -1 ? null : idx + 1
  }
}
