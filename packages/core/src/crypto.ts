const encoder = new TextEncoder()
const decoder = new TextDecoder()

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4)
  const binary = atob(padded)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!
  }
  return diff === 0
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

export async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const key = await importHmacKey(secret)
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data))
  return toHex(new Uint8Array(sig))
}

export async function sha256Hex(data: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(data))
  return toHex(new Uint8Array(digest))
}

export async function hashIp(salt: string, ip: string): Promise<string> {
  return hmacSha256Hex(salt, `ip:${ip.trim().toLowerCase()}`)
}

export async function hashSessionId(salt: string, sid: string): Promise<string> {
  return hmacSha256Hex(salt, `sid:${sid}`)
}

export function resolveRuntimeSecret(
  configured: string | undefined,
  envName: string,
  isLocalDev: boolean,
): string {
  const trimmed = configured?.trim()
  if (trimmed && trimmed.length >= 16) {
    return trimmed
  }
  if (isLocalDev) {
    return `local-dev-fallback-${envName}-only`
  }
  throw new Error(
    `Missing required production secret ${envName} (must be at least 16 chars). Configure it via wrangler secret put ${envName}.`,
  )
}

export interface SignedEnvelope<T> {
  payload: T
  exp: number
}

export async function signToken<T>(
  secret: string,
  payload: T,
  ttlSeconds: number,
  nowMs = Date.now(),
): Promise<string> {
  const envelope: SignedEnvelope<T> = {
    payload,
    exp: Math.floor(nowMs / 1000) + ttlSeconds,
  }
  const encodedBody = toBase64Url(encoder.encode(JSON.stringify(envelope)))
  const key = await importHmacKey(secret)
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(encodedBody))
  return `${encodedBody}.${toBase64Url(new Uint8Array(sig))}`
}

export async function verifyToken<T>(
  secret: string,
  token: string,
  nowMs = Date.now(),
): Promise<T | null> {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [encodedBody, encodedSig] = parts
  if (!encodedBody || !encodedSig) return null

  try {
    const key = await importHmacKey(secret)
    const expectedSig = new Uint8Array(
      await crypto.subtle.sign('HMAC', key, encoder.encode(encodedBody)),
    )
    const actualSig = fromBase64Url(encodedSig)
    if (!timingSafeEqual(expectedSig, actualSig)) return null

    const envelope = JSON.parse(
      decoder.decode(fromBase64Url(encodedBody)),
    ) as SignedEnvelope<T>
    if (typeof envelope.exp !== 'number' || envelope.exp < Math.floor(nowMs / 1000)) {
      return null
    }
    return envelope.payload
  } catch {
    return null
  }
}

export function generateRecoveryCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  let raw = ''
  for (let i = 0; i < bytes.length; i++) {
    raw += alphabet[bytes[i]! % alphabet.length]
  }
  return `PASS-${raw.slice(0, 4)}-${raw.slice(4, 8)}`
}

export function parseCookieHeader(
  cookieHeader: string | null | undefined,
  name: string,
): string | null {
  if (!cookieHeader) return null
  const pairs = cookieHeader.split(';')
  for (const pair of pairs) {
    const idx = pair.indexOf('=')
    if (idx === -1) continue
    const k = pair.slice(0, idx).trim()
    if (k === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim())
    }
  }
  return null
}

export function buildSessionCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  isSecure: boolean,
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ]
  if (isSecure) {
    parts.push('Secure')
  }
  return parts.join('; ')
}
