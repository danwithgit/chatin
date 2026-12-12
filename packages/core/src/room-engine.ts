export const ROOM_REVEAL_DELAY_MS = 15_000
export const MAX_MESSAGE_LENGTH = 500
export const ROOM_MSG_WINDOW_MS = 5_000
export const ROOM_MSG_MAX_IN_WINDOW = 8

export interface RoomRevealState {
  bothConnectedAt: number | null
  aSentCount: number
  bSentCount: number
  regionRevealed: boolean
  closed?: boolean
  createdAt?: number
}

/**
 * Prevents 0-second country skipping:
 * Reveal estimated country only after BOTH sides send >= 1 message
 * OR 15 seconds have elapsed since both joined.
 */
export function shouldRevealRegion(
  state: RoomRevealState,
  nowMs = Date.now(),
): boolean {
  if (state.closed || state.regionRevealed) return false
  if (state.bothConnectedAt === null) return false

  if (state.aSentCount >= 1 && state.bSentCount >= 1) {
    return true
  }

  return nowMs - state.bothConnectedAt >= ROOM_REVEAL_DELAY_MS
}

// Strip zero-width & bidi control chars commonly used to evade link filters
const INVISIBLE_CHARS_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g

const EXTERNAL_LINK_PATTERN =
  /(https?:\/\/|www\.|\b(?:t\.me|wa\.me|youtu\.be|bit\.ly|tinyurl\.com|discord\.gg)\b|\b[a-z0-9-]+\.(?:com|net|org|io|me|gg|xyz|co|tv|app|dev|link|cc|top|vip|site|online)(?:\/|\b))/i

export interface MessageValidationResult {
  ok: boolean
  sanitized?: string
  errorCode?: 'EMPTY' | 'TOO_LONG' | 'LINK_BLOCKED'
  errorMessage?: string
}

export function validateChatMessage(raw: string): MessageValidationResult {
  const cleaned = raw.replace(INVISIBLE_CHARS_PATTERN, '').trim()
  if (!cleaned) {
    return { ok: false, errorCode: 'EMPTY', errorMessage: 'Message cannot be empty.' }
  }
  if (cleaned.length > MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      errorCode: 'TOO_LONG',
      errorMessage: `Message exceeds ${MAX_MESSAGE_LENGTH} characters.`,
    }
  }
  if (EXTERNAL_LINK_PATTERN.test(cleaned)) {
    return {
      ok: false,
      errorCode: 'LINK_BLOCKED',
      errorMessage: 'External links are disabled to keep anonymous chats safe.',
    }
  }
  return { ok: true, sanitized: cleaned }
}

/**
 * Pure sliding-window rate limiter for per-room message burst protection.
 */
export function checkSlidingWindowLimit(
  timestamps: number[],
  nowMs = Date.now(),
  windowMs = ROOM_MSG_WINDOW_MS,
  maxEvents = ROOM_MSG_MAX_IN_WINDOW,
): { allowed: boolean; nextTimestamps: number[] } {
  const recent = timestamps.filter((ts) => nowMs - ts < windowMs)
  if (recent.length >= maxEvents) {
    return { allowed: false, nextTimestamps: recent }
  }
  recent.push(nowMs)
  return { allowed: true, nextTimestamps: recent }
}
