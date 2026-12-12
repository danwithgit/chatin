import { describe, expect, it } from 'vitest'
import { hmacSha256Hex } from '@chatin/core'
import { verifyStripeWebhookSignature } from './index'

describe('@chatin/plugin-billing-stripe', () => {
  it('verifies valid Stripe webhook signatures and rejects tampered/stale ones', async () => {
    const secret = 'whsec_test_1234567890'
    const payload = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' })
    const ts = 1_700_000_000
    const sig = await hmacSha256Hex(secret, `${ts}.${payload}`)
    const header = `t=${ts},v1=${sig}`

    expect(
      await verifyStripeWebhookSignature({
        payload,
        signatureHeader: header,
        webhookSecret: secret,
        nowSec: ts + 30,
      }),
    ).toBe(true)

    // Tampered payload
    expect(
      await verifyStripeWebhookSignature({
        payload: payload + ' ',
        signatureHeader: header,
        webhookSecret: secret,
        nowSec: ts + 30,
      }),
    ).toBe(false)

    // Expired timestamp beyond tolerance
    expect(
      await verifyStripeWebhookSignature({
        payload,
        signatureHeader: header,
        webhookSecret: secret,
        nowSec: ts + 600,
      }),
    ).toBe(false)
  })
})
