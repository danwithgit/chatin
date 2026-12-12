import { describe, expect, it } from 'vitest'
import {
  MatchQueueEngine,
  SecretQueueEngine,
  checkSlidingWindowLimit,
  computeBanDurationSec,
  createEmptyAbuseHistory,
  generateRecoveryCode,
  generateSecretRoomCode,
  getRemainingCooldownSec,
  hashSessionId,
  isExemptGreeting,
  recordOpenerHash,
  recordRoomExit,
  resolveRuntimeSecret,
  shouldRevealRegion,
  signToken,
  validateChatMessage,
  verifyToken,
  type QueueTicket,
} from '../index'

function makeTicket(overrides: Partial<QueueTicket>): QueueTicket {
  return {
    ticketId: 't1',
    sidHash: 'sid1',
    ipHash: 'ip1',
    country: 'US',
    hideIp: false,
    excludedCountries: [],
    lang: 'en',
    recentPeers: [],
    joinedAt: 1_000,
    ...overrides,
  }
}

describe('MatchQueueEngine', () => {
  it('matches two compatible strangers immediately', () => {
    const engine = new MatchQueueEngine()
    expect(engine.enqueue(makeTicket({ ticketId: 't1', sidHash: 's1' }), 1_000)).toBeNull()
    const match = engine.enqueue(makeTicket({ ticketId: 't2', sidHash: 's2' }), 1_500)
    expect(match?.a.ticketId).toBe('t1')
    expect(match?.b.ticketId).toBe('t2')
    expect(engine.size).toBe(0)
  })

  it('respects mutual excludedCountries filter', () => {
    const engine = new MatchQueueEngine()
    engine.enqueue(
      makeTicket({ ticketId: 't1', sidHash: 's1', country: 'JP', excludedCountries: ['US'] }),
      1_000,
    )
    const blocked = engine.enqueue(
      makeTicket({ ticketId: 't2', sidHash: 's2', country: 'US' }),
      1_500,
    )
    expect(blocked).toBeNull()
    expect(engine.size).toBe(2)

    const matched = engine.enqueue(
      makeTicket({ ticketId: 't3', sidHash: 's3', country: 'GB' }),
      2_000,
    )
    expect(matched?.a.ticketId).toBe('t1')
    expect(matched?.b.ticketId).toBe('t3')
  })

  it('avoids immediate rematch with recent peer within 8s window', () => {
    const engine = new MatchQueueEngine()
    engine.enqueue(makeTicket({ ticketId: 't1', sidHash: 's1', recentPeers: ['s2'] }), 1_000)
    expect(
      engine.enqueue(makeTicket({ ticketId: 't2', sidHash: 's2' }), 3_000),
    ).toBeNull()
  })
})

describe('room-engine', () => {
  it('delays country reveal until 15s or both exchange a message', () => {
    const base = {
      bothConnectedAt: 10_000,
      aSentCount: 1,
      bSentCount: 0,
      regionRevealed: false,
    }
    expect(shouldRevealRegion(base, 20_000)).toBe(false)
    expect(shouldRevealRegion(base, 25_000)).toBe(true)
    expect(shouldRevealRegion({ ...base, bSentCount: 1 }, 12_000)).toBe(true)
  })

  it('blocks external links including zero-width evasion while allowing ordinary text', () => {
    expect(validateChatMessage('Hello from Tokyo!').ok).toBe(true)
    expect(validateChatMessage('check https://spam.example.com').errorCode).toBe('LINK_BLOCKED')
    expect(validateChatMessage('add me at mysite.io/test').errorCode).toBe('LINK_BLOCKED')
    expect(validateChatMessage('join t.me/mygroup').errorCode).toBe('LINK_BLOCKED')
    expect(validateChatMessage('watch youtu.be/dQw4w9WgXcQ').errorCode).toBe('LINK_BLOCKED')
    expect(validateChatMessage('https:\u200B//obfuscated.com').errorCode).toBe('LINK_BLOCKED')
  })

  it('enforces per-room sliding window message rate limit', () => {
    let ts: number[] = []
    for (let i = 0; i < 8; i++) {
      const res = checkSlidingWindowLimit(ts, 10_000 + i * 100)
      expect(res.allowed).toBe(true)
      ts = res.nextTimestamps
    }
    expect(checkSlidingWindowLimit(ts, 11_000).allowed).toBe(false)
    expect(checkSlidingWindowLimit(ts, 16_000).allowed).toBe(true)
  })
})

describe('anti-abuse', () => {
  it('applies progressive cooldown on rapid skips but zero penalty when leaving unwanted messages', () => {
    let h = createEmptyAbuseHistory()
    // 1st & 2nd rapid skips
    h = recordRoomExit(h, { durationMs: 2_000, selfSentCount: 0, peerSentCount: 0, nowMs: 1_000 }).history
    const second = recordRoomExit(h, { durationMs: 2_000, selfSentCount: 0, peerSentCount: 0, nowMs: 2_000 })
    expect(second.cooldownSec).toBe(5)
    expect(getRemainingCooldownSec(second.history, 3_000)).toBe(4)

    // Leaving unwanted peer message without replying resets streak with 0 penalty
    const cleanExit = recordRoomExit(second.history, {
      durationMs: 1_000,
      selfSentCount: 0,
      peerSentCount: 1,
      nowMs: 10_000,
    })
    expect(cleanExit.cooldownSec).toBe(0)
    expect(cleanExit.history.rapidSkipStreak).toBe(0)
  })

  it('triggers 25s cooldown on repeated non-greeting openers', () => {
    expect(isExemptGreeting('Hello!')).toBe(true)
    expect(isExemptGreeting('你好')).toBe(true)
    expect(isExemptGreeting('Are you looking for crypto signals')).toBe(false)

    let h = createEmptyAbuseHistory()
    h = recordOpenerHash(h, 'hash-spam', 1_000).history
    h = recordOpenerHash(h, 'hash-spam', 2_000).history
    const third = recordOpenerHash(h, 'hash-spam', 3_000)
    expect(third.cooldownSec).toBe(25)
    expect(computeBanDurationSec(0)).toBe(7200)
    expect(computeBanDurationSec(1)).toBe(86400)
  })
})

describe('crypto tokens & recovery codes', () => {
  it('signs and verifies HMAC tokens and rejects tampered tokens', async () => {
    const token = await signToken('super-secret', { roomId: 'r1', role: 'a' }, 60, 100_000)
    const verified = await verifyToken<{ roomId: string; role: string }>('super-secret', token, 120_000)
    expect(verified).toEqual({ roomId: 'r1', role: 'a' })
    expect(await verifyToken('wrong-secret', token, 120_000)).toBeNull()
    expect(await verifyToken('super-secret', token, 200_000)).toBeNull()
  })

  it('generates readable recovery codes and protects prod secrets', async () => {
    const code = generateRecoveryCode()
    expect(code).toMatch(/^PASS-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    expect(await hashSessionId('salt-1', 'sid-abc')).toHaveLength(64)
    expect(() => resolveRuntimeSecret('', 'TOKEN_SIGNING_SECRET', false)).toThrow()
    expect(resolveRuntimeSecret('', 'TOKEN_SIGNING_SECRET', true)).toContain('local-dev-fallback')
  })
})

describe('SecretQueueEngine', () => {
  it('connects first guest immediately and queues subsequent guests in FIFO order', () => {
    const code = generateSecretRoomCode()
    expect(code).toMatch(/^[a-z2-9]{8}$/)

    const q = new SecretQueueEngine()
    expect(
      q.enqueueGuest({ guestId: 'g1', sidHash: 's1', country: 'US', joinedAt: 1 }, true),
    ).toEqual({ status: 'active' })
    expect(
      q.enqueueGuest({ guestId: 'g2', sidHash: 's2', country: 'JP', joinedAt: 2 }, true),
    ).toEqual({ status: 'queued', position: 1 })
    expect(
      q.enqueueGuest({ guestId: 'g3', sidHash: 's3', country: 'GB', joinedAt: 3 }, true),
    ).toEqual({ status: 'queued', position: 2 })

    const { previous, next } = q.promoteNext(true)
    expect(previous?.guestId).toBe('g1')
    expect(next?.guestId).toBe('g2')
    expect(q.getPosition('g3')).toBe(1)

    // Disconnecting waiting guest updates queue cleanly
    expect(q.removeGuest('g3')).toEqual({ wasActive: false, removed: true })
    expect(q.queueLength).toBe(0)
  })
})
