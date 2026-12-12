import { validateChatMessage } from '@chatin/core'

export interface ModerationInput {
  nickname?: string
  content: string
}

export interface ModerationResult {
  allowed: boolean
  reason?: string
  provider: 'local' | 'openai'
}

export interface ModerationProvider {
  check(input: ModerationInput): Promise<ModerationResult>
}

const BLOCKED_TERMS_PATTERN =
  /\b(porn|xxx|nude|nudes|onlyfans|escort|cp|csam|kys|kill yourself|faggot|nigger|chink)\b|(色情|约炮|裸聊|招嫖|加微|加v|薇信|兼职刷单|博彩|赌博)/i

const CONTACT_SOLICIT_PATTERN =
  /\b(snapchat|telegram|whatsapp|wechat|kik|insta|ig)\b[\s:=\-@]+@?[a-z0-9._]{3,}/i

export function extractMaskedInitial(nickname: string): string {
  const cleaned = nickname.trim()
  if (!cleaned) return '?'
  const firstChar = Array.from(cleaned)[0] ?? '?'
  return firstChar.toUpperCase()
}

export class LocalModerationProvider implements ModerationProvider {
  async check(input: ModerationInput): Promise<ModerationResult> {
    const combined = `${input.nickname ?? ''} ${input.content}`.trim()

    const basic = validateChatMessage(input.content)
    if (!basic.ok) {
      return {
        allowed: false,
        reason: basic.errorMessage ?? 'Message rejected by safety filter.',
        provider: 'local',
      }
    }

    if (input.nickname) {
      const nickCheck = validateChatMessage(input.nickname)
      if (!nickCheck.ok) {
        return {
          allowed: false,
          reason: 'Nickname contains blocked links or invalid characters.',
          provider: 'local',
        }
      }
    }

    if (BLOCKED_TERMS_PATTERN.test(combined)) {
      return {
        allowed: false,
        reason: 'Content violates community safety guidelines.',
        provider: 'local',
      }
    }

    if (CONTACT_SOLICIT_PATTERN.test(combined)) {
      return {
        allowed: false,
        reason: 'Sharing external contact handles is not allowed on Stranger Wall.',
        provider: 'local',
      }
    }

    return { allowed: true, provider: 'local' }
  }
}

export class OpenAIModerationProvider implements ModerationProvider {
  private readonly local = new LocalModerationProvider()

  constructor(private readonly apiKey: string) {}

  async check(input: ModerationInput): Promise<ModerationResult> {
    // Fast local pre-check saves external API calls
    const pre = await this.local.check(input)
    if (!pre.allowed) return pre

    const res = await fetch('https://api.openai.com/v1/moderations', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'omni-moderation-latest',
        input: `${input.nickname ?? ''}\n${input.content}`,
      }),
    })

    if (!res.ok) {
      // Fail closed only on severe misconfiguration? No, fallback to local result on transient outage
      return { allowed: true, provider: 'local' }
    }

    const data = (await res.json()) as {
      results?: Array<{ flagged?: boolean }>
    }
    const flagged = Boolean(data.results?.[0]?.flagged)
    if (flagged) {
      return {
        allowed: false,
        reason: 'Flagged by AI content moderation.',
        provider: 'openai',
      }
    }
    return { allowed: true, provider: 'openai' }
  }
}

export function createModerationProvider(opts: {
  provider?: string
  openaiApiKey?: string
}): ModerationProvider {
  if (opts.provider === 'openai' && opts.openaiApiKey) {
    return new OpenAIModerationProvider(opts.openaiApiKey)
  }
  return new LocalModerationProvider()
}
