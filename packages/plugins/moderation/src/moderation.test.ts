import { describe, expect, it } from 'vitest'
import {
  LocalModerationProvider,
  extractMaskedInitial,
} from './index'

describe('@chatin/plugin-moderation', () => {
  const mod = new LocalModerationProvider()

  it('allows friendly anonymous messages and masks initial', async () => {
    expect(extractMaskedInitial('alice')).toBe('A')
    expect(extractMaskedInitial('小明')).toBe('小')
    const res = await mod.check({
      nickname: 'Alex',
      content: 'Met someone kind from Osaka tonight. Hope you sleep well!',
    })
    expect(res.allowed).toBe(true)
  })

  it('blocks external links, obfuscated links, and solicitation', async () => {
    expect(
      (await mod.check({ content: 'Visit https://spam.io now' })).allowed,
    ).toBe(false)
    expect(
      (await mod.check({ content: 'https:\u200B//hidden.com' })).allowed,
    ).toBe(false)
    expect(
      (await mod.check({ content: 'Add my telegram: @scammer123' })).allowed,
    ).toBe(false)
    expect(
      (await mod.check({ content: '私聊加微123456' })).allowed,
    ).toBe(false)
  })
})
