import { useState } from 'react'
import { Download, Moon, Sun, Ticket } from 'lucide-react'
import type { Locale } from '~/lib/i18n'
import { renderKeepsakeTicketPng, type TicketTheme } from './renderKeepsakePng'

interface KeepsakePanelProps {
  locale: Locale
  selfCountry: string | null
  peerCountry: string | null
  durationSec: number
  messageCount: number
}

export function KeepsakePanel({
  locale,
  selfCountry,
  peerCountry,
  durationSec,
  messageCount,
}: KeepsakePanelProps) {
  const isZh = locale === 'zh'
  const [open, setOpen] = useState(false)
  const [theme, setTheme] = useState<TicketTheme>('dark')
  const [line, setLine] = useState('')

  const handleDownload = () => {
    const dataUrl = renderKeepsakeTicketPng({
      selfCountry,
      peerCountry,
      durationSec,
      messageCount,
      memorableLine: line,
      theme,
      siteHost: window.location.host,
    })
    const a = document.createElement('a')
    a.href = dataUrl
    a.download = `chatin-boarding-pass-${theme}.png`
    a.click()
  }

  if (!open) {
    return (
      <div className="flex justify-center pt-1">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/20"
        >
          <Ticket className="h-3.5 w-3.5" />
          {isZh ? '生成本次相遇登机牌纪念票（纯本地）' : 'Export Boarding-Pass Keepsake (Local PNG)'}
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3.5">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
          <Ticket className="h-3.5 w-3.5 text-indigo-400" />
          {isZh ? '相遇纪念登机牌（绝不上传服务器）' : 'Encounter Keepsake Ticket (Browser-only)'}
        </span>
        <button
          type="button"
          onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-900"
        >
          {theme === 'dark' ? <Sun className="h-3 w-3" /> : <Moon className="h-3 w-3" />}
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </div>

      <input
        type="text"
        value={line}
        maxLength={90}
        onChange={(e) => setLine(e.target.value)}
        placeholder={
          isZh
            ? '可选：留下一句难忘的话印在纪念票上…'
            : 'Optional: add one memorable line to your boarding pass…'
        }
        className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
      />

      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-zinc-500">
          {(selfCountry && selfCountry !== 'XX' ? selfCountry : 'YOU')} →{' '}
          {(peerCountry && peerCountry !== 'XX' ? peerCountry : 'ANY')} · {messageCount}{' '}
          {isZh ? '条消息' : 'msgs'}
        </span>
        <button
          type="button"
          onClick={handleDownload}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
        >
          <Download className="h-3.5 w-3.5" />
          {isZh ? '下载 PNG' : 'Download PNG'}
        </button>
      </div>
    </div>
  )
}
