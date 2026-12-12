import { useEffect, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  HeartHandshake,
  Inbox,
  KeyRound,
  Link2,
  MessageCircle,
  Send,
} from 'lucide-react'
import type { MissedPostPublic, MissedReply } from '@chatin/protocol'
import type { Locale } from '~/lib/i18n'
import { renderMissedPosterPng } from './renderMissedPosterPng'

const KEYS_STORAGE = 'chatin_missed_author_keys_v1'

function loadSavedKeys(): Record<string, string> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(KEYS_STORAGE)
    return raw ? (JSON.parse(raw) as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function saveAuthorKey(postId: string, secret: string): void {
  if (typeof window === 'undefined') return
  try {
    const all = loadSavedKeys()
    all[postId] = secret
    window.localStorage.setItem(KEYS_STORAGE, JSON.stringify(all))
  } catch {
    // ignore
  }
}

export function MissedConnectionsView({ locale }: { locale: Locale }) {
  const isZh = locale === 'zh'
  const [posts, setPosts] = useState<MissedPostPublic[]>([])
  const [loading, setLoading] = useState(true)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const [savedKeys, setSavedKeys] = useState<Record<string, string>>({})

  // Create form state
  const [showCreate, setShowCreate] = useState(false)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [countryTo, setCountryTo] = useState('')
  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [newSecretBanner, setNewSecretBanner] = useState<{
    postId: string
    secret: string
  } | null>(null)

  // Per-post interactive drawers
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')
  const [replyMsg, setReplyMsg] = useState<string | null>(null)

  const [inboxTargetId, setInboxTargetId] = useState<string | null>(null)
  const [inboxSecretInput, setInboxSecretInput] = useState('')
  const [inboxReplies, setInboxReplies] = useState<MissedReply[] | null>(null)
  const [inboxError, setInboxError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const loadPosts = async () => {
    try {
      const res = await fetch('/api/missed')
      if (res.ok) {
        const data = (await res.json()) as { posts: MissedPostPublic[] }
        setPosts(data.posts ?? [])
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setSavedKeys(loadSavedKeys())
    const params = new URLSearchParams(window.location.search)
    setHighlightId(params.get('post'))
    const mcSession = params.get('mc_session')
    if (mcSession) {
      fetch(`/api/missed/confirm?session_id=${encodeURIComponent(mcSession)}`)
        .then((r) => (r.ok ? (r.json() as Promise<{ post?: MissedPostPublic }>) : null))
        .then((data) => {
          const pendingSecret = window.sessionStorage.getItem('chatin_pending_mc_secret')
          if (data?.post && pendingSecret) {
            saveAuthorKey(data.post.id, pendingSecret)
            window.sessionStorage.removeItem('chatin_pending_mc_secret')
            setSavedKeys(loadSavedKeys())
            setNewSecretBanner({ postId: data.post.id, secret: pendingSecret })
          }
          void loadPosts()
        })
        .catch(() => {})
    }
    void loadPosts()
  }, [])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setCreating(true)
    setFormError(null)
    try {
      const res = await fetch('/api/missed', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          content: content.trim(),
          countryTo: countryTo.trim().toUpperCase() || undefined,
        }),
      })
      const data = (await res.json()) as {
        mode?: 'stripe' | 'free'
        checkoutUrl?: string
        post?: MissedPostPublic
        authorSecret?: string
        error?: string
      }
      if (!res.ok) {
        setFormError(data.error ?? 'Failed to publish notice.')
        return
      }
      if (data.mode === 'stripe' && data.checkoutUrl && data.authorSecret) {
        window.sessionStorage.setItem('chatin_pending_mc_secret', data.authorSecret)
        window.location.href = data.checkoutUrl
        return
      }
      if (data.post && data.authorSecret) {
        saveAuthorKey(data.post.id, data.authorSecret)
        setSavedKeys(loadSavedKeys())
        setNewSecretBanner({ postId: data.post.id, secret: data.authorSecret })
        setPosts((prev) => [data.post!, ...prev])
        setTitle('')
        setContent('')
        setCountryTo('')
        setShowCreate(false)
      }
    } finally {
      setCreating(false)
    }
  }

  const handleSendReply = async (postId: string, e: React.FormEvent) => {
    e.preventDefault()
    if (!replyText.trim()) return
    setReplyMsg(null)
    const res = await fetch(`/api/missed/${encodeURIComponent(postId)}/replies`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: replyText.trim() }),
    })
    const data = (await res.json()) as { error?: string }
    if (!res.ok) {
      setReplyMsg(data.error ?? 'Could not send reply.')
      return
    }
    setReplyText('')
    setReplyMsg(
      isZh
        ? '私密回复已发送！只有发帖人持私钥才能查看。'
        : 'Private reply delivered! Only the author can read it with their key.',
    )
  }

  const handleOpenInbox = async (postId: string, overrideSecret?: string) => {
    const secret = (overrideSecret ?? inboxSecretInput).trim()
    setInboxError(null)
    setInboxReplies(null)
    if (!secret) return

    const res = await fetch(`/api/missed/${encodeURIComponent(postId)}/inbox`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ authorSecret: secret }),
    })
    const data = (await res.json()) as { replies?: MissedReply[]; error?: string }
    if (!res.ok) {
      setInboxError(data.error ?? 'Invalid private key.')
      return
    }
    saveAuthorKey(postId, secret)
    setSavedKeys(loadSavedKeys())
    setInboxReplies(data.replies ?? [])
  }

  const handleConfirmFound = async (postId: string) => {
    const secret = (inboxSecretInput || savedKeys[postId] || '').trim()
    if (!secret) return
    const res = await fetch(`/api/missed/${encodeURIComponent(postId)}/found`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ authorSecret: secret }),
    })
    if (res.ok) {
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, status: 'found' } : p)),
      )
    }
  }

  const handleDownloadPoster = (post: MissedPostPublic) => {
    const shareUrl = `${window.location.origin}/missed-connections?post=${encodeURIComponent(post.id)}`
    const dataUrl = renderMissedPosterPng(post, shareUrl)
    const a = document.createElement('a')
    a.href = dataUrl
    a.download = `chatin-missed-${post.id.slice(0, 8)}.png`
    a.click()
  }

  const handleCopyLink = async (postId: string) => {
    const shareUrl = `${window.location.origin}/missed-connections?post=${encodeURIComponent(postId)}`
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopiedId(postId)
      window.setTimeout(() => setCopiedId(null), 1800)
    } catch {
      // ignore
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400">
            <HeartHandshake className="h-3.5 w-3.5" />
            {isZh ? '免费私密回复 · 仅发帖人持私钥可见' : 'Free private replies · Author-only private key'}
          </div>
          <h1 className="text-2xl font-semibold text-zinc-50 sm:text-3xl">
            {isZh ? '寻人启事墙 · Missed Connections' : 'Missed Connections'}
          </h1>
          <p className="text-sm text-zinc-400">
            {isZh
              ? '还念着一段太快断联的对话？留下一则匿名寻人帖，或一键导出寻人海报发到社媒找回 TA。'
              : 'Still thinking about a chat that ended too soon? Post an anonymous notice or export a shareable Help-Find poster.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="rounded-xl bg-zinc-100 px-4 py-2.5 text-xs font-medium text-zinc-950 hover:bg-white"
        >
          {showCreate
            ? isZh
              ? '收起发帖框'
              : 'Cancel'
            : isZh
              ? '发布寻人启事'
              : 'Post a notice'}
        </button>
      </div>

      {/* Private key backup banner right after posting */}
      {newSecretBanner && (
        <div className="space-y-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-100">
          <div className="flex items-center gap-2 font-semibold text-emerald-300">
            <KeyRound className="h-4 w-4" />
            {isZh
              ? '发帖成功！请务必保存你的发帖人私钥（仅展示一次，查看私密回复与标记已找到必备）：'
              : 'Notice published! Save your private author key (needed to read private replies or mark Found):'}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-zinc-950/70 px-3 py-2">
            <code className="break-all font-mono text-emerald-300">
              {newSecretBanner.secret}
            </code>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(newSecretBanner.secret)}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 px-2.5 py-1 text-[11px] hover:bg-emerald-500/20"
            >
              <Copy className="h-3 w-3" />
              {isZh ? '复制私钥' : 'Copy key'}
            </button>
          </div>
        </div>
      )}

      {/* Create Notice Form */}
      {showCreate && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5"
        >
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              required
              minLength={3}
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isZh ? '标题（例：昨晚聊音乐的东京朋友）' : 'Title (e.g. Night owl from Tokyo who loves jazz)'}
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
            />
            <input
              type="text"
              maxLength={2}
              value={countryTo}
              onChange={(e) => setCountryTo(e.target.value.toUpperCase())}
              placeholder={isZh ? '对方地区如 JP' : 'Peer ISO e.g. JP'}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-500 sm:w-36"
            />
          </div>

          <textarea
            required
            rows={4}
            minLength={10}
            maxLength={500}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={
              isZh
                ? '描述你们聊过的话题或只有 TA 懂的暗号（请勿包含真实姓名、手机号或外链）…'
                : 'Describe your conversation or an inside clue only they would recognize (no real names, phone numbers, or links)…'
            }
            className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
          />

          {formError && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
              {formError}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              {creating ? (isZh ? '发布中…' : 'Publishing…') : isZh ? '确认发布' : 'Publish notice'}
            </button>
          </div>
        </form>
      )}

      {/* Notices Feed */}
      <div className="space-y-4">
        {loading ? (
          <p className="py-10 text-center text-xs text-zinc-500">
            {isZh ? '加载寻人帖中…' : 'Loading notices…'}
          </p>
        ) : posts.length === 0 ? (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-10 text-center text-xs text-zinc-500">
            {isZh
              ? '还没有寻人启事。如果错过了某位聊得来的陌生人，可以点击右上角发布第一条。'
              : 'No missed connections yet. Click "Post a notice" to leave the first one.'}
          </div>
        ) : (
          posts.map((post) => {
            const isHighlighted = highlightId === post.id
            const isFound = post.status === 'found'
            const hasSavedKey = Boolean(savedKeys[post.id])

            return (
              <article
                key={post.id}
                className={`space-y-3 rounded-2xl border p-5 transition ${
                  isHighlighted
                    ? 'border-indigo-500 bg-indigo-950/20'
                    : 'border-zinc-800 bg-zinc-900/60'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold text-zinc-100">{post.title}</h2>
                    {isFound && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        {isZh ? '已找到' : 'Found'}
                      </span>
                    )}
                  </div>
                  {(post.countryFrom || post.countryTo) && (
                    <span className="rounded-md bg-zinc-950 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                      {post.countryFrom ?? 'ANY'} → {post.countryTo ?? 'ANY'}
                    </span>
                  )}
                </div>

                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-300">
                  {post.content}
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                  {!isFound && (
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTargetId((prev) => (prev === post.id ? null : post.id))
                        setReplyMsg(null)
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600/20 px-3 py-1.5 font-medium text-indigo-300 hover:bg-indigo-600/30"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      {isZh ? '免费私密回复' : 'Private reply'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const nextOpen = inboxTargetId === post.id ? null : post.id
                      setInboxTargetId(nextOpen)
                      setInboxReplies(null)
                      setInboxError(null)
                      if (nextOpen) {
                        const saved = savedKeys[post.id] ?? ''
                        setInboxSecretInput(saved)
                        if (saved) void handleOpenInbox(post.id, saved)
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-3 py-1.5 text-zinc-300 hover:bg-zinc-800"
                  >
                    <Inbox className="h-3.5 w-3.5" />
                    {hasSavedKey
                      ? isZh
                        ? '查看我的私密信箱'
                        : 'My inbox'
                      : isZh
                        ? '作者凭私钥查看'
                        : 'Author inbox'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDownloadPoster(post)}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-3 py-1.5 text-zinc-300 hover:bg-zinc-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {isZh ? '导出寻人海报 PNG' : 'Help-Find Poster'}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyLink(post.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2.5 py-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                  >
                    {copiedId === post.id ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" />
                    )}
                    {copiedId === post.id ? (isZh ? '已复制' : 'Copied') : isZh ? '复制直链' : 'Copy link'}
                  </button>
                </div>

                {/* Private Reply Form */}
                {replyTargetId === post.id && !isFound && (
                  <form
                    onSubmit={(e) => void handleSendReply(post.id, e)}
                    className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3"
                  >
                    <textarea
                      rows={2}
                      maxLength={400}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder={
                        isZh
                          ? '如果你是 TA，在这里留下只有你们懂的回应…（完全私密，仅发帖人可见）'
                          : 'If this was you, leave a private note only the author can read…'
                      }
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
                    />
                    {replyMsg && <p className="text-[11px] text-emerald-300">{replyMsg}</p>}
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={replyText.trim().length < 2}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
                      >
                        {isZh ? '发送私密回复' : 'Send private reply'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Author Private-Key Inbox Drawer */}
                {inboxTargetId === post.id && (
                  <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5 text-xs">
                    <div className="flex items-center gap-2">
                      <input
                        type="password"
                        value={inboxSecretInput}
                        onChange={(e) => setInboxSecretInput(e.target.value)}
                        placeholder={isZh ? '输入发帖人私钥 mc_...' : 'Paste author private key mc_...'}
                        className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-200"
                      />
                      <button
                        type="button"
                        onClick={() => void handleOpenInbox(post.id)}
                        className="rounded-lg bg-zinc-100 px-3 py-1.5 font-medium text-zinc-950 hover:bg-white"
                      >
                        {isZh ? '解锁查看' : 'Unlock'}
                      </button>
                    </div>

                    {inboxError && <p className="text-rose-300">{inboxError}</p>}

                    {inboxReplies && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-zinc-400">
                            {isZh
                              ? `共收到 ${inboxReplies.length} 条私密回复`
                              : `${inboxReplies.length} private replies`}
                          </span>
                          {!isFound && (
                            <button
                              type="button"
                              onClick={() => void handleConfirmFound(post.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/20 px-2.5 py-1 text-emerald-300 hover:bg-emerald-600/30"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {isZh ? '确认已找到并关闭回复' : 'Confirm Found'}
                            </button>
                          )}
                        </div>

                        {inboxReplies.length === 0 ? (
                          <p className="text-zinc-500">
                            {isZh ? '暂时还没有人回复，可以导出寻人海报扩散一下。' : 'No replies yet.'}
                          </p>
                        ) : (
                          inboxReplies.map((r) => (
                            <div
                              key={r.id}
                              className="rounded-lg border border-zinc-800 bg-zinc-900 p-2.5 text-zinc-200"
                            >
                              {r.content}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            )
          })
        )}
      </div>
    </div>
  )
}
