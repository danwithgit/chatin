export interface AbuseHistory {
  rapidSkipStreak: number
  cooldownUntilMs: number
  recentOpenerHashes: Array<{ hash: string; ts: number }>
}

const PROGRESSIVE_COOLDOWN_SEC = [0, 0, 5, 10, 20, 60] as const

const EXEMPT_GREETINGS = new Set([
  'hi',
  'hey',
  'hello',
  'yo',
  'hiya',
  'sup',
  'hola',
  'bonjour',
  '你好',
  '嗨',
  '哈喽',
  '哈囉',
  '安安',
])

export function isExemptGreeting(text: string): boolean {
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/[!.,?~。！？，\s]+/g, '')
  return normalized.length <= 4 || EXEMPT_GREETINGS.has(normalized)
}

export function createEmptyAbuseHistory(): AbuseHistory {
  return {
    rapidSkipStreak: 0,
    cooldownUntilMs: 0,
    recentOpenerHashes: [],
  }
}

/**
 * Computes rematch cooldown when a user leaves a room.
 * Leaving an unwanted message without replying ALWAYS has 0 penalty.
 */
export function recordRoomExit(
  history: AbuseHistory,
  params: {
    durationMs: number
    selfSentCount: number
    peerSentCount: number
    nowMs?: number
  },
): { history: AbuseHistory; cooldownSec: number } {
  const nowMs = params.nowMs ?? Date.now()

  // Zero penalty when exiting an unwanted peer message without replying
  if (params.peerSentCount > 0 && params.selfSentCount === 0) {
    return {
      history: { ...history, rapidSkipStreak: 0 },
      cooldownSec: 0,
    }
  }

  const isRapidSkip = params.durationMs < 5_000 && params.selfSentCount === 0
  const isHitAndRun =
    params.durationMs < 8_000 && params.selfSentCount > 0 && params.peerSentCount === 0

  if (!isRapidSkip && !isHitAndRun) {
    return {
      history: { ...history, rapidSkipStreak: 0 },
      cooldownSec: 0,
    }
  }

  const nextStreak = history.rapidSkipStreak + 1
  const idx = Math.min(nextStreak, PROGRESSIVE_COOLDOWN_SEC.length - 1)
  const cooldownSec = PROGRESSIVE_COOLDOWN_SEC[idx] ?? 60
  const cooldownUntilMs =
    cooldownSec > 0 ? Math.max(history.cooldownUntilMs, nowMs + cooldownSec * 1000) : history.cooldownUntilMs

  return {
    history: {
      ...history,
      rapidSkipStreak: nextStreak,
      cooldownUntilMs,
    },
    cooldownSec,
  }
}

/**
 * Flags copy-paste openers repeated >= 3 times within 10 minutes.
 */
export function recordOpenerHash(
  history: AbuseHistory,
  openerHash: string,
  nowMs = Date.now(),
): { history: AbuseHistory; cooldownSec: number } {
  const windowMs = 10 * 60 * 1000
  const recent = history.recentOpenerHashes.filter((item) => nowMs - item.ts <= windowMs)
  recent.push({ hash: openerHash, ts: nowMs })

  const sameCount = recent.filter((item) => item.hash === openerHash).length
  if (sameCount >= 3) {
    const cooldownSec = 25
    return {
      history: {
        ...history,
        recentOpenerHashes: recent.slice(-20),
        cooldownUntilMs: Math.max(history.cooldownUntilMs, nowMs + cooldownSec * 1000),
      },
      cooldownSec,
    }
  }

  return {
    history: {
      ...history,
      recentOpenerHashes: recent.slice(-20),
    },
    cooldownSec: 0,
  }
}

export function getRemainingCooldownSec(history: AbuseHistory, nowMs = Date.now()): number {
  if (history.cooldownUntilMs <= nowMs) return 0
  return Math.ceil((history.cooldownUntilMs - nowMs) / 1000)
}

export function computeBanDurationSec(previousOffenses: number): number {
  return previousOffenses >= 1 ? 24 * 3600 : 2 * 3600
}
