export const MAX_TRANSLATE_CHARS = 300
export const MAX_TRANSLATED_PER_ROOM = 500
export const MAX_TRANSLATED_PER_PASS = 3000

export interface TranslateRequest {
  text: string
  sourceLang?: string
  targetLang: string
}

export interface TranslateResult {
  translatedText: string
  provider: 'workers-ai' | 'openai' | 'mock' | 'none'
  didTranslate: boolean
}

export interface TranslationProvider {
  translate(req: TranslateRequest): Promise<TranslateResult>
}

export interface WorkersAiBindingLike {
  run(model: string, input: Record<string, unknown>): Promise<unknown>
}

export function normalizeLangCode(lang: string | undefined): string {
  const cleaned = (lang ?? 'en').trim().toLowerCase().split(/[-_]/)[0]
  return cleaned && cleaned.length >= 2 ? cleaned : 'en'
}

export class NoopTranslationProvider implements TranslationProvider {
  async translate(req: TranslateRequest): Promise<TranslateResult> {
    return {
      translatedText: req.text,
      provider: 'none',
      didTranslate: false,
    }
  }
}

/**
 * Deterministic mock translator for local dev & E2E verification without external API keys.
 */
export class MockTranslationProvider implements TranslationProvider {
  async translate(req: TranslateRequest): Promise<TranslateResult> {
    const src = normalizeLangCode(req.sourceLang)
    const dst = normalizeLangCode(req.targetLang)
    if (src === dst) {
      return { translatedText: req.text, provider: 'mock', didTranslate: false }
    }
    const clipped = req.text.slice(0, MAX_TRANSLATE_CHARS)
    return {
      translatedText: `[${dst}] ${clipped}`,
      provider: 'mock',
      didTranslate: true,
    }
  }
}

export class WorkersAITranslationProvider implements TranslationProvider {
  constructor(private readonly ai: WorkersAiBindingLike) {}

  async translate(req: TranslateRequest): Promise<TranslateResult> {
    const src = normalizeLangCode(req.sourceLang)
    const dst = normalizeLangCode(req.targetLang)
    if (src === dst) {
      return { translatedText: req.text, provider: 'workers-ai', didTranslate: false }
    }
    const clipped = req.text.slice(0, MAX_TRANSLATE_CHARS)
    try {
      const output = (await this.ai.run('@cf/meta/m2m100-1.2b', {
        text: clipped,
        source_lang: src,
        target_lang: dst,
      })) as { translated_text?: string }
      const translated = output?.translated_text?.trim()
      if (!translated) {
        return { translatedText: req.text, provider: 'workers-ai', didTranslate: false }
      }
      return { translatedText: translated, provider: 'workers-ai', didTranslate: true }
    } catch {
      return { translatedText: req.text, provider: 'workers-ai', didTranslate: false }
    }
  }
}

export class OpenAITranslationProvider implements TranslationProvider {
  constructor(
    private readonly apiKey: string,
    private readonly model = 'gpt-4o-mini',
  ) {}

  async translate(req: TranslateRequest): Promise<TranslateResult> {
    const src = normalizeLangCode(req.sourceLang)
    const dst = normalizeLangCode(req.targetLang)
    if (src === dst) {
      return { translatedText: req.text, provider: 'openai', didTranslate: false }
    }
    const clipped = req.text.slice(0, MAX_TRANSLATE_CHARS)
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          store: false,
          temperature: 0.2,
          max_tokens: 220,
          messages: [
            {
              role: 'system',
              content: `Translate the user's casual chat message into language "${dst}". Return ONLY the translated text with natural tone and no quotes or explanations.`,
            },
            { role: 'user', content: clipped },
          ],
        }),
      })
      if (!res.ok) {
        return { translatedText: req.text, provider: 'openai', didTranslate: false }
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>
      }
      const translated = data.choices?.[0]?.message?.content?.trim()
      if (!translated) {
        return { translatedText: req.text, provider: 'openai', didTranslate: false }
      }
      return { translatedText: translated, provider: 'openai', didTranslate: true }
    } catch {
      return { translatedText: req.text, provider: 'openai', didTranslate: false }
    }
  }
}

export function createTranslationProvider(opts: {
  provider?: string
  openaiApiKey?: string
  openaiModel?: string
  workersAi?: WorkersAiBindingLike
}): TranslationProvider {
  if (opts.provider === 'mock') {
    return new MockTranslationProvider()
  }
  if (opts.provider === 'openai' && opts.openaiApiKey) {
    return new OpenAITranslationProvider(opts.openaiApiKey, opts.openaiModel)
  }
  if (opts.provider === 'workers-ai' && opts.workersAi) {
    return new WorkersAITranslationProvider(opts.workersAi)
  }
  return new NoopTranslationProvider()
}
