import { useState } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { ArrowRight, KeyRound, Loader2 } from 'lucide-react'
import { storeHostToken } from '~/features/secret-room/useSecretRoom'
import { useLocale } from '~/lib/locale-context'

export const Route = createFileRoute('/secret')({
  head: () => ({
    meta: [
      { title: '1-on-1 Secret Rooms — ChatIn' },
      {
        name: 'description',
        content: 'Create a private /r/code link so followers can queue to chat 1-on-1 anonymously.',
      },
    ],
  }),
  component: CreateSecretRoomPage,
})

function CreateSecretRoomPage() {
  const locale = useLocale()
  const isZh = locale === 'zh'
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleCreate = async () => {
    setCreating(true)
    setError(null)
    try {
      const res = await fetch('/api/secret-rooms', {
        method: 'POST',
        credentials: 'same-origin',
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(err.error ?? 'Failed to create room')
      }
      const data = (await res.json()) as { code: string; hostToken: string }
      storeHostToken(data.code, data.hostToken)
      await navigate({ to: '/r/$code', params: { code: data.code } })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create room')
      setCreating(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-6 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-400">
        <KeyRound className="h-6 w-6" />
      </div>

      <div className="space-y-2">
        <h1 className="text-2xl font-semibold text-zinc-50">
          {isZh ? '创建 1v1 私密排队房' : '1-on-1 Secret Rooms'}
        </h1>
        <p className="text-sm text-zinc-400">
          {isZh
            ? '生成一个专属 /r/code 链接发到 X、Threads、小红书或朋友圈。首位访客直接与你 1v1 匿名聊天，后续访客自动按顺序排队，随时可切下一位或关闭房间。'
            : 'Generate a private /r/code link to share on social media. The first visitor chats 1-on-1 right away while others queue in order with live positions.'}
        </p>
      </div>

      {error && (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}

      <button
        type="button"
        disabled={creating}
        onClick={() => void handleCreate()}
        className="inline-flex items-center gap-2 rounded-xl bg-zinc-100 px-6 py-3 text-sm font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
      >
        {creating ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <ArrowRight className="h-4 w-4" />
        )}
        {creating
          ? isZh
            ? '正在创建房间…'
            : 'Creating room…'
          : isZh
            ? '立即生成我的私密链接'
            : 'Create Secret Room'}
      </button>

      <p className="text-xs text-zinc-500">
        {isZh
          ? '独立房间隔离承载，绝不落盘聊天记录，免费开放。'
          : 'Isolated room instance · Zero stored transcripts · Free.'}
      </p>
    </div>
  )
}
