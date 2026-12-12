import { hmacSha256Hex } from '@chatin/core'

export type BillingProductKey =
  | 'translate'
  | 'exclude_countries'
  | 'hide_ip'
  | 'missed_connection'

export const PRODUCT_PRICING_CENTS: Record<
  BillingProductKey,
  { amountCents: number; name: string; description: string }
> = {
  translate: {
    amountCents: 200,
    name: 'Auto-Translate 24h Pass',
    description: '24-hour browser pass for pre-delivery two-way chat translation.',
  },
  exclude_countries: {
    amountCents: 200,
    name: 'Exclude Countries 24h Pass',
    description: '24-hour browser pass to filter out selected countries before matching.',
  },
  hide_ip: {
    amountCents: 200,
    name: 'Hide IP Region 24h Pass',
    description: '24-hour browser pass to keep your estimated IP region hidden.',
  },
  missed_connection: {
    amountCents: 500,
    name: 'Missed Connection Notice',
    description: 'Publish an anonymous Missed Connection notice with free private replies.',
  },
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

/**
 * Pure Web-Crypto Stripe Webhook `Stripe-Signature` verifier (Edge/Workers compatible).
 */
export async function verifyStripeWebhookSignature(params: {
  payload: string
  signatureHeader: string | null
  webhookSecret: string
  toleranceSec?: number
  nowSec?: number
}): Promise<boolean> {
  const { payload, signatureHeader, webhookSecret } = params
  if (!signatureHeader || !webhookSecret) return false

  const parts = signatureHeader.split(',').map((p) => p.trim())
  let timestamp: string | null = null
  const signatures: string[] = []

  for (const part of parts) {
    const [k, v] = part.split('=')
    if (k === 't' && v) timestamp = v
    if (k === 'v1' && v) signatures.push(v)
  }

  if (!timestamp || signatures.length === 0) return false
  const tsNum = Number.parseInt(timestamp, 10)
  if (!Number.isFinite(tsNum)) return false

  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000)
  const toleranceSec = params.toleranceSec ?? 300
  if (Math.abs(nowSec - tsNum) > toleranceSec) return false

  const expected = await hmacSha256Hex(webhookSecret, `${timestamp}.${payload}`)
  return signatures.some((sig) => timingSafeHexEqual(sig, expected))
}

export async function createStripeCheckoutSession(params: {
  secretKey: string
  product: BillingProductKey
  successUrl: string
  cancelUrl: string
  metadata: Record<string, string>
}): Promise<{ id: string; url: string }> {
  const catalog = PRODUCT_PRICING_CENTS[params.product]
  const form = new URLSearchParams()
  form.set('mode', 'payment')
  form.set('success_url', params.successUrl)
  form.set('cancel_url', params.cancelUrl)
  form.set('line_items[0][quantity]', '1')
  form.set('line_items[0][price_data][currency]', 'usd')
  form.set('line_items[0][price_data][unit_amount]', String(catalog.amountCents))
  form.set('line_items[0][price_data][product_data][name]', catalog.name)
  form.set('line_items[0][price_data][product_data][description]', catalog.description)

  for (const [key, value] of Object.entries(params.metadata)) {
    form.set(`metadata[${key}]`, value)
  }

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${params.secretKey}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  })

  if (!res.ok) {
    const errText = await res.text()
    throw new Error(`Stripe checkout creation failed (${res.status}): ${errText}`)
  }

  const data = (await res.json()) as { id?: string; url?: string }
  if (!data.id || !data.url) {
    throw new Error('Stripe response missing checkout session id/url')
  }
  return { id: data.id, url: data.url }
}

export async function retrieveStripeCheckoutSession(params: {
  secretKey: string
  sessionId: string
}): Promise<{
  id: string
  paymentStatus: string
  metadata: Record<string, string>
}> {
  const res = await fetch(
    `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(params.sessionId)}`,
    {
      headers: {
        authorization: `Bearer ${params.secretKey}`,
      },
    },
  )
  if (!res.ok) {
    throw new Error(`Could not retrieve Stripe session (${res.status})`)
  }
  const data = (await res.json()) as {
    id: string
    payment_status?: string
    metadata?: Record<string, string>
  }
  return {
    id: data.id,
    paymentStatus: data.payment_status ?? 'unpaid',
    metadata: data.metadata ?? {},
  }
}
