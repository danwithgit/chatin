import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Flag,
  Globe,
  Loader2,
  Lock,
  Send,
  SkipForward,
  Sparkles,
  Square,
} from 'lucide-react'
import { KeepsakePanel } from '~/features/keepsake/KeepsakePanel'
import { messages, type Locale } from '~/lib/i18n'
import { ChatSettingsDrawer } from './ChatSettingsDrawer'
import {
  DEFAULT_CHAT_PREFS,
  loadChatPreferences,
  pickRandomIcebreaker,
  saveChatPreferences,
  type ChatPreferences,
} from './preferences'
import { useAnonymousChat } from './useAnonymousChat'

export function ChatStage({ locale }: { locale: Locale }) {
  const t = messages[locale]
  const [consent, setConsent] = useState(false)
  const [draft, setDraft] = useState('')
  const [prefs, setPrefs] = useState<ChatPreferences>(() => ({
    ...DEFAULT_CHAT_PREFS,
    chatLang: locale,
  }))
  const bottomRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setPrefs(loadChatPreferences(locale))
  }, [locale])

  const updatePrefs = (next: ChatPreferences) => {
    setPrefs(next)
    saveChatPreferences(next)
  }

  const chat = useAnonymousChat(locale, prefs)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [chat.bubbles, chat.peerTyping])

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault()
    if (chat.sendMessage(draft)) {
      setDraft('')
      chat.notifyTyping(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <section className="space-y-3 text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/80 px-3 py-1 text-xs text-zinc-400">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          {t.textOnlyBadge}
        </div>
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-50 sm:text-4xl">
          {t.tagline}
        </h1>
        <p className="mx-auto max-w-lg text-sm text-zinc-400">{t.subtitle}</p>
      </section>

      <section className="flex min-h-[460px] flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/70 shadow-2xl backdrop-blur">
        {/* Top status bar */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3 text-xs text-zinc-400">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                chat.phase === 'chatting'
                  ? 'bg-emerald-400'
                  : chat.phase === 'matching' || chat.phase === 'connecting_room'
                    ? 'animate-pulse bg-amber-400'
                    : 'bg-zinc-600'
              }`}
            />
            {chat.phase === 'chatting' || (chat.phase === 'ended' && chat.regionRevealed) ? (
              <span className="flex items-center gap-1.5 text-zinc-200">
                <Globe className="h-3.5 w-3.5 text-zinc-400" />
                {chat.regionRevealed
                  ? chat.peerCountry
                    ? `${t.regionFrom}: ${chat.peerCountry}`
                    : t.regionUnknown
                  : t.regionPending}
              </span>
            ) : (
              <span>{t.brand}</span>
            )}
          </div>

          {(chat.phase === 'chatting' || chat.phase === 'ended') && (
            <div className="flex items-center gap-2">
              {chat.phase === 'chatting' && (
                <button
                  type="button"
                  onClick={() => chat.reportPeer('harassment')}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2.5 py-1 text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300"
                >
                  <Flag className="h-3.5 w-3.5" />
                  {t.report}
                </button>
              )}
              <button
                type="button"
                onClick={chat.nextStranger}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 px-2.5 py-1 font-medium text-indigo-300 transition hover:bg-indigo-500/30"
              >
                <SkipForward className="h-3.5 w-3.5" />
                {t.next}
              </button>
              <button
                type="button"
                onClick={chat.stopChat}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2.5 py-1 text-zinc-300 transition hover:bg-zinc-800"
              >
                <Square className="h-3 w-3" />
                {t.stop}
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        {chat.phase === 'idle' && (
          <div className="flex flex-1 flex-col items-center justify-center gap-5 p-8 text-center">
            <label className="flex max-w-md cursor-pointer items-start gap-2.5 text-left text-sm text-zinc-300">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-zinc-700 bg-zinc-900 accent-indigo-500"
              />
              <span>{t.consentLabel}</span>
            </label>

            {chat.notice && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                {chat.notice}
                {chat.cooldownSec > 0 ? ` (${chat.cooldownSec}s)` : ''}
              </p>
            )}

            <button
              type="button"
              disabled={!consent || chat.cooldownSec > 0}
              onClick={() => void chat.startMatching()}
              className="inline-flex items-center gap-2 rounded-xl bg-zinc-100 px-6 py-3 text-sm font-medium text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t.startChat}
              <ArrowRight className="h-4 w-4" />
            </button>

            <p className="flex items-center gap-1.5 text-xs text-zinc-500">
              <Lock className="h-3.5 w-3.5" />
              {t.textOnlyBadge}
            </p>

            <ChatSettingsDrawer
              locale={locale}
              prefs={prefs}
              onChangePrefs={updatePrefs}
              features={chat.features}
              activePasses={chat.activePasses}
              onPassesUpdated={chat.refreshSession}
            />
          </div>
        )}

        {(chat.phase === 'matching' || chat.phase === 'connecting_room') && (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <Loader2 className="h-7 w-7 animate-spin text-indigo-400" />
            <p className="text-sm text-zinc-300">
              {chat.phase === 'matching' ? t.matching : t.connectingRoom}
            </p>
            <button
              type="button"
              onClick={chat.stopChat}
              className="rounded-lg border border-zinc-800 px-4 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
            >
              {t.stop}
            </button>
          </div>
        )}

        {(chat.phase === 'chatting' || chat.phase === 'ended') && (
          <>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <div className="py-2 text-center text-xs text-zinc-500">
                {t.connectedTitle}
              </div>

              {chat.bubbles.map((b) => (
                <div
                  key={b.id}
                  className={`flex ${b.sender === 'self' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[78%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${
                      b.sender === 'self'
                        ? 'bg-indigo-600 text-white'
                        : 'border border-zinc-800 bg-zinc-800/80 text-zinc-100'
                    }`}
                  >
                    {b.text}
                  </div>
                </div>
              ))}

              {chat.peerTyping && (
                <div className="text-xs italic text-zinc-400">{t.typing}</div>
              )}

              {chat.notice && (
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-center text-xs text-zinc-400">
                  {chat.notice}
                </div>
              )}

              {chat.phase === 'ended' && chat.bubbles.length > 0 && (
                <KeepsakePanel
                  locale={locale}
                  selfCountry={chat.selfCountry}
                  peerCountry={chat.peerCountry}
                  durationSec={chat.durationSec}
                  messageCount={chat.bubbles.length}
                />
              )}

              <div ref={bottomRef} />
            </div>

            <form
              onSubmit={handleSend}
              className="flex items-center gap-2 border-t border-zinc-800 p-3"
            >
              <button
                type="button"
                disabled={chat.phase !== 'chatting'}
                title={locale === 'zh' ? '随机破冰话题' : 'Random icebreaker'}
                onClick={() => setDraft((prev) => pickRandomIcebreaker(locale, prev))}
                className="inline-flex items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 p-2.5 text-indigo-400 transition hover:bg-zinc-900 disabled:opacity-40"
              >
                <Sparkles className="h-4 w-4" />
              </button>
              <input
                type="text"
                value={draft}
                maxLength={500}
                disabled={chat.phase !== 'chatting'}
                onChange={(e) => {
                  setDraft(e.target.value)
                  chat.notifyTyping(e.target.value.length > 0)
                }}
                placeholder={chat.phase === 'chatting' ? t.placeholder : t.peerLeft}
                className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={chat.phase !== 'chatting' || !draft.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
                <span className="hidden sm:inline">{t.send}</span>
              </button>
            </form>
          </>
        )}
      </section>
    </div>
  )
}
