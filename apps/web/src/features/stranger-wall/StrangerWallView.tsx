import { useEffect, useState } from 'react'
import { MessageSquareQuote, Send, ShieldCheck } from 'lucide-react'
import type { StrangerWallPost } from '@chatin/protocol'
import type { Locale } from '~/lib/i18n'

function formatRelative(ts: number, isZh: boolean): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return isZh ? '刚刚' : 'just now'
  const min = Math.floor(diffSec / 60)
  if (min < 60) return isZh ? `${min} 分钟前` : `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return isZh ? `${hr} 小时前` : `${hr}h ago`
  const days = Math.floor(hr / 24)
  return isZh ? `${days} 天前` : `${days}d ago`
}

export function StrangerWallView({ locale }: { locale: Locale }) {
  const isZh = locale === 'zh'
  const [posts, setPosts] = useState<StrangerWallPost[]>([])
  const [loading, setLoading] = useState(true)
  const [nickname, setNickname] = useState('')
  const [content, setContent] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadPosts = async () => {
    try {
      const res = await fetch('/api/wall')
      if (res.ok) {
        const data = (await res.json()) as { posts: StrangerWallPost[] }
        setPosts(data.posts ?? [])
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadPosts()
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!nickname.trim() || !content.trim()) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/wall', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ nickname: nickname.trim(), content: content.trim() }),
      })
      const data = (await res.json()) as { post?: StrangerWallPost; error?: string }
      if (!res.ok) {
        setError(data.error ?? (isZh ? '发送失败，请稍后重试。' : 'Failed to post.'))
        return
      }
      if (data.post) {
        setPosts((prev) => [data.post!, ...prev])
        setContent('')
      }
    } catch {
      setError(isZh ? '网络错误，请重试。' : 'Network error. Please retry.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <div className="space-y-1">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400">
          <MessageSquareQuote className="h-3.5 w-3.5" />
          {isZh ? '保留 3 天自动过期 · 仅展示首字母' : 'Stays for 3 days · First initial only'}
        </div>
        <h1 className="text-2xl font-semibold text-zinc-50 sm:text-3xl">
          {isZh ? '陌生人留言墙' : 'Stranger Wall'}
        </h1>
        <p className="text-sm text-zinc-400">
          {isZh
            ? '有些对话结束了，但有些话留了下来。'
            : 'Some conversations end. Some words stay.'}
        </p>
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={nickname}
            maxLength={24}
            onChange={(e) => setNickname(e.target.value)}
            placeholder={isZh ? '你的昵称（仅显示首字）' : 'Nickname (initial only)'}
            className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none sm:w-48"
          />
          <input
            type="text"
            value={content}
            maxLength={240}
            onChange={(e) => setContent(e.target.value)}
            placeholder={
              isZh ? '留给下一位陌生人的一句话…（禁止外链和联系方式）' : 'Leave a note for the next stranger…'
            }
            className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        {error && (
          <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11px] text-zinc-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            {isZh
              ? '自动审核外链、联系方式与违规词 · 3 天后销毁'
              : 'Moderated for links, handles & abuse · Auto-expires in 3d'}
          </span>
          <button
            type="submit"
            disabled={submitting || !nickname.trim() || content.trim().length < 2}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
            {submitting ? (isZh ? '发送中…' : 'Posting…') : isZh ? '发布留言' : 'Post'}
          </button>
        </div>
      </form>

      <div className="space-y-3">
        {loading ? (
          <p className="py-8 text-center text-xs text-zinc-500">
            {isZh ? '加载留言中…' : 'Loading notes…'}
          </p>
        ) : posts.length === 0 ? (
          <p className="rounded-2xl border border-zinc-800/70 bg-zinc-900/30 py-10 text-center text-xs text-zinc-500">
            {isZh ? '还没有人留言，成为第一位留下话语的陌生人吧。' : 'No notes yet. Leave the very first one.'}
          </p>
        ) : (
          posts.map((post) => (
            <article
              key={post.id}
              className="flex items-start gap-3 rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-4"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-500/15 text-sm font-semibold text-indigo-300">
                {post.initial}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-100">
                  {post.content}
                </p>
                <div className="text-[11px] text-zinc-500">
                  {formatRelative(post.createdAt, isZh)}
                </div>
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  )
}
