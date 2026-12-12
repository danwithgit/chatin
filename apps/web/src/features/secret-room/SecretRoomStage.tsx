import { useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Send,
  SkipForward,
  Square,
  Users,
} from 'lucide-react'
import type { Locale } from '~/lib/i18n'
import { useSecretRoom } from './useSecretRoom'

export function SecretRoomStage({
  code,
  locale,
}: {
  code: string
  locale: Locale
}) {
  const isZh = locale === 'zh'
  const room = useSecretRoom(code)
  const [draft, setDraft] = useState('')
  const [copied, setCopied] = useState(false)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [room.bubbles, room.peerTyping])

  const shareUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/r/${code}` : `/r/${code}`

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors
    }
  }

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault()
    if (room.sendMessage(draft)) {
      setDraft('')
      room.notifyTyping(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400">
            <KeyRound className="h-3.5 w-3.5" />
            {room.role === 'host'
              ? isZh
                ? '私密排队房 · 房主视角'
                : '1-on-1 Secret Room · Host'
              : isZh
                ? '私密排队房 · 访客视角'
                : '1-on-1 Secret Room · Guest'}
          </div>
          <h1 className="font-mono text-xl font-semibold text-zinc-50">/r/{code}</h1>
        </div>

        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs text-zinc-200 hover:bg-zinc-800"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? (isZh ? '已复制分享链接' : 'Link copied') : isZh ? '复制分享链接' : 'Copy invite link'}
        </button>
      </div>

      <section className="flex min-h-[450px] flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/70 shadow-xl">
        {/* Top bar */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3 text-xs text-zinc-400">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-zinc-200">
              <Users className="h-3.5 w-3.5 text-indigo-400" />
              {isZh ? `排队中：${room.queueLength} 人` : `Queue: ${room.queueLength}`}
            </span>
            {room.peerCountry && (
              <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                {room.peerCountry}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {room.role === 'host' && (room.phase === 'chatting' || room.phase === 'host_waiting') && (
              <>
                {room.phase === 'chatting' && (
                  <button
                    type="button"
                    onClick={room.nextGuest}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 px-2.5 py-1 font-medium text-indigo-300 hover:bg-indigo-500/30"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    {isZh ? '下一位' : 'Next guest'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={room.closeRoom}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2.5 py-1 text-rose-300 hover:bg-rose-500/10"
                >
                  <Square className="h-3 w-3" />
                  {isZh ? '关闭房间' : 'Close room'}
                </button>
              </>
            )}

            {room.role === 'guest' &&
              (room.phase === 'chatting' || room.phase === 'guest_queued') && (
                <button
                  type="button"
                  onClick={room.leaveRoom}
                  className="rounded-lg border border-zinc-800 px-2.5 py-1 text-zinc-300 hover:bg-zinc-800"
                >
                  {isZh ? '离开' : 'Leave'}
                </button>
              )}
          </div>
        </div>

        {/* Body by state */}
        {room.phase === 'connecting' && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-sm text-zinc-400">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
            <span>{isZh ? '正在连接私密房间…' : 'Connecting to secret room…'}</span>
          </div>
        )}

        {room.phase === 'host_waiting' && (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
            <p className="text-sm text-zinc-200">
              {isZh
                ? '房间已开启！把链接分享到 X / Threads / 小红书，第一位访客点进来即可开聊。'
                : 'Room is live! Share your link anywhere — the first visitor chats with you right away.'}
            </p>
            <code className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-indigo-300">
              {shareUrl}
            </code>
            {room.notice && <p className="text-xs text-zinc-500">{room.notice}</p>}
          </div>
        )}

        {room.phase === 'guest_queued' && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
            <p className="text-base font-medium text-zinc-100">
              {isZh
                ? `你当前排在第 ${room.queuePosition ?? 1} 位`
                : `You are #${room.queuePosition ?? 1} in the queue`}
            </p>
            <p className="text-xs text-zinc-400">
              {isZh
                ? `前方有他人正在与房主 1v1 聊天（当前排队共 ${room.queueLength} 人），保持页面打开轮到你会自动进入。`
                : `The host is chatting with another visitor (${room.queueLength} in queue). Stay here and you will connect automatically.`}
            </p>
          </div>
        )}

        {room.phase === 'chatting' && (
          <>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {room.bubbles.map((b) => (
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

              {room.peerTyping && (
                <div className="text-xs italic text-zinc-400">
                  {isZh ? '对方正在输入…' : 'Partner is typing…'}
                </div>
              )}

              {room.notice && (
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-center text-xs text-zinc-400">
                  {room.notice}
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            <form
              onSubmit={handleSend}
              className="flex items-center gap-2 border-t border-zinc-800 p-3"
            >
              <input
                type="text"
                value={draft}
                maxLength={500}
                onChange={(e) => {
                  setDraft(e.target.value)
                  room.notifyTyping(e.target.value.length > 0)
                }}
                placeholder={isZh ? '发送纯文字消息…（禁止外链）' : 'Send a message… (no links)'}
                className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!draft.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </>
        )}

        {(room.phase === 'ended' || room.phase === 'closed' || room.phase === 'error') && (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <p className="text-sm text-zinc-300">
              {room.notice ?? (isZh ? '房间已结束。' : 'This secret room has ended.')}
            </p>
            <div className="flex items-center gap-3">
              <Link
                to="/secret"
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
              >
                {isZh ? '创建我的私密房' : 'Create my own room'}
              </Link>
              <Link
                to="/"
                className="rounded-xl border border-zinc-800 px-4 py-2 text-xs text-zinc-300 hover:bg-zinc-800"
              >
                {isZh ? '返回随机聊天' : 'Back to random chat'}
              </Link>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
