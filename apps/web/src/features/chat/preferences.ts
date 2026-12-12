import type { Locale } from '~/lib/i18n'

export interface ChatPreferences {
  chatLang: string
  autoTranslate: boolean
  hideIp: boolean
  excludedCountries: string[]
}

const PREFS_KEY = 'chatin_chat_prefs_v1'

export const DEFAULT_CHAT_PREFS: ChatPreferences = {
  chatLang: 'zh',
  autoTranslate: false,
  hideIp: false,
  excludedCountries: [],
}

export function loadChatPreferences(fallbackLang: string): ChatPreferences {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_CHAT_PREFS, chatLang: fallbackLang }
  }
  try {
    const raw = window.localStorage.getItem(PREFS_KEY)
    if (!raw) return { ...DEFAULT_CHAT_PREFS, chatLang: fallbackLang }
    const parsed = JSON.parse(raw) as Partial<ChatPreferences>
    return {
      chatLang: typeof parsed.chatLang === 'string' ? parsed.chatLang : fallbackLang,
      autoTranslate: Boolean(parsed.autoTranslate),
      hideIp: Boolean(parsed.hideIp),
      excludedCountries: Array.isArray(parsed.excludedCountries)
        ? parsed.excludedCountries.filter((c): c is string => typeof c === 'string')
        : [],
    }
  } catch {
    return { ...DEFAULT_CHAT_PREFS, chatLang: fallbackLang }
  }
}

export function saveChatPreferences(prefs: ChatPreferences): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // ignore storage errors
  }
}

export const SUPPORTED_CHAT_LANGS = [
  { code: 'zh', label: '中文' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
] as const

export const QUICK_EXCLUDE_COUNTRIES = [
  'US', 'CN', 'IN', 'JP', 'KR', 'GB', 'DE', 'FR', 'BR', 'RU', 'ID', 'PH', 'VN', 'TW',
] as const

const ICEBREAKERS: Record<Locale, string[]> = {
  zh: [
    '你那边现在几点？今天发生过一件让你觉得不错的小事吗？',
    '如果明天突然多出 24 小时完全属于自己的假期，你会怎么过？',
    '最近单曲循环最多的一首歌是什么？',
    '你去过最难忘的一个地方或城市是哪里？',
    '如果可以立刻学会一门外语或一项技能，你会选什么？',
    '此刻你窗外的天气怎么样？',
    '推荐一部你觉得被低估的电影或书吧？',
  ],
  en: [
    "What time is it where you are, and what's one small good thing from today?",
    'If you suddenly got a free 24-hour day off tomorrow, how would you spend it?',
    'What song has been stuck in your head lately?',
    'What is the most memorable city or place you have ever visited?',
    'If you could wake up fluent in any language or skill, which would you pick?',
    'What does the weather look like outside your window right now?',
    'What is an underrated movie or book you think more people should know?',
  ],
}

export function pickRandomIcebreaker(locale: Locale, previous?: string): string {
  const list = ICEBREAKERS[locale]
  const pool = previous ? list.filter((item) => item !== previous) : list
  const idx = Math.floor(Math.random() * pool.length)
  return pool[idx] ?? list[0]!
}
