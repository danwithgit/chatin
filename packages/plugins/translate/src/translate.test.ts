import { describe, expect, it } from 'vitest'
import {
  MockTranslationProvider,
  createTranslationProvider,
  normalizeLangCode,
} from './index'

describe('@chatin/plugin-translate', () => {
  it('normalizes locale tags and skips translation when source equals target', async () => {
    expect(normalizeLangCode('zh-Hant')).toBe('zh')
    expect(normalizeLangCode('EN_US')).toBe('en')

    const mock = new MockTranslationProvider()
    const same = await mock.translate({ text: 'Hello', sourceLang: 'en-US', targetLang: 'en' })
    expect(same.didTranslate).toBe(false)
    expect(same.translatedText).toBe('Hello')

    const diff = await mock.translate({ text: 'Hello', sourceLang: 'en', targetLang: 'zh' })
    expect(diff.didTranslate).toBe(true)
    expect(diff.translatedText).toBe('[zh] Hello')
  })

  it('falls back to noop provider when unconfigured', async () => {
    const provider = createTranslationProvider({ provider: 'openai' })
    const res = await provider.translate({ text: 'Hi', sourceLang: 'en', targetLang: 'ja' })
    expect(res.provider).toBe('none')
    expect(res.didTranslate).toBe(false)
  })
})
