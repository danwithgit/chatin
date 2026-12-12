import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Download, Globe, Moon, Sun, Upload } from 'lucide-react'
import type { Locale } from '~/lib/i18n'
import {
  SMALL_REGION_MARKERS,
  getCountryDisplayName,
} from './countries'
import { renderWorldMapCardPng, type CardTheme } from './exportMapPng'
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  getProjectedWorldCountries,
  projectLonLat,
} from './projection'
import {
  createEmptyWorldMap,
  exportWorldMapJson,
  importWorldMapJson,
  loadWorldMap,
  summarizeWorldMap,
  type WorldMapStoreData,
} from './storage'

export function WorldMapView({ locale }: { locale: Locale }) {
  const isZh = locale === 'zh'
  const [data, setData] = useState<WorldMapStoreData>(() => createEmptyWorldMap())
  const [cardTheme, setCardTheme] = useState<CardTheme>('dark')
  const [hovered, setHovered] = useState<{ code: string; name: string; count: number } | null>(
    null,
  )
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setData(loadWorldMap())
  }, [])

  const countries = useMemo(() => getProjectedWorldCountries(), [])
  const { placesLit, totalChats } = useMemo(() => summarizeWorldMap(data), [data])

  const litEntries = useMemo(
    () =>
      Object.entries(data.countries).sort((a, b) => b[1].lastMetAt - a[1].lastMetAt),
    [data],
  )

  const handleDownloadPng = async () => {
    setExporting(true)
    setStatusMsg(null)
    try {
      const url = await renderWorldMapCardPng(data, cardTheme, window.location.origin)
      const a = document.createElement('a')
      a.href = url
      a.download = `chatin-world-map-${cardTheme}.png`
      a.click()
    } catch {
      setStatusMsg(isZh ? '生成 PNG 失败，请重试。' : 'Failed to export PNG.')
    } finally {
      setExporting(false)
    }
  }

  const handleExportJson = () => {
    const blob = new Blob([exportWorldMapJson(data)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'chatin-world-map-backup.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const text = await file.text()
    const res = importWorldMapJson(text)
    if (res.ok && res.data) {
      setData(res.data)
      setStatusMsg(isZh ? '已合并导入世界地图备份。' : 'World map backup imported.')
    } else {
      setStatusMsg(res.error ?? (isZh ? '导入失败。' : 'Import failed.'))
    }
    e.target.value = ''
  }

  const isLight = cardTheme === 'light'

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400">
            <Globe className="h-3.5 w-3.5" />
            {isZh ? '纯本地保存在当前浏览器' : 'Saved locally in this browser'}
          </div>
          <h1 className="text-2xl font-semibold text-zinc-50 sm:text-3xl">
            {isZh ? '陌生人世界地图' : 'Strangers World Map'}
          </h1>
          <p className="text-sm text-zinc-400">
            {isZh
              ? '每匹配并揭晓一位陌生人的所在地区，这里就会自动点亮。'
              : 'Every revealed stranger automatically lights up their region here.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCardTheme(isLight ? 'dark' : 'light')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800"
          >
            {isLight ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
            {isLight ? (isZh ? '切到暗黑卡' : 'Dark card') : isZh ? '切到明亮卡' : 'Light card'}
          </button>

          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleDownloadPng()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting
              ? isZh
                ? '生成中…'
                : 'Rendering…'
              : isZh
                ? '导出分享 PNG'
                : 'Download PNG'}
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-900"
          >
            <Download className="h-3.5 w-3.5" />
            JSON
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-900"
          >
            <Upload className="h-3.5 w-3.5" />
            {isZh ? '导入备份' : 'Import'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            onChange={(e) => void handleImportJson(e)}
            className="hidden"
          />
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2 text-xs text-zinc-300">
          {statusMsg}
        </div>
      )}

      {/* Interactive Map Card Preview */}
      <section
        className={`rounded-2xl border p-5 transition-colors ${
          isLight
            ? 'border-zinc-200 bg-white text-zinc-900'
            : 'border-zinc-800 bg-zinc-900/70 text-zinc-100'
        }`}
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-6">
            <div>
              <div className="text-2xl font-bold text-indigo-500">{placesLit}</div>
              <div className={`text-xs ${isLight ? 'text-zinc-500' : 'text-zinc-400'}`}>
                {isZh ? '已点亮地区' : 'Places lit'}
              </div>
            </div>
            <div>
              <div className="text-2xl font-bold text-indigo-500">{totalChats}</div>
              <div className={`text-xs ${isLight ? 'text-zinc-500' : 'text-zinc-400'}`}>
                {isZh ? '累计相遇次数' : 'Chats'}
              </div>
            </div>
          </div>

          <div className={`text-xs ${isLight ? 'text-zinc-500' : 'text-zinc-400'}`}>
            {hovered
              ? `${hovered.name} (${hovered.code}) · ${hovered.count} ${isZh ? '次相遇' : 'chats'}`
              : isZh
                ? '悬停或点击国家查看详情'
                : 'Hover or tap any country to inspect'}
          </div>
        </div>

        <svg
          viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
          className="h-auto w-full select-none"
          role="img"
          aria-label="Strangers World Map"
        >
          {countries.map((c) => {
            const encounter = c.alpha2 ? data.countries[c.alpha2] : undefined
            const isLit = Boolean(encounter)
            return (
              <path
                key={c.numericId}
                d={c.svgPath}
                fill={
                  isLit
                    ? isLight
                      ? '#4f46e5'
                      : '#6366f1'
                    : isLight
                      ? '#e4e4e7'
                      : '#27272a'
                }
                stroke={isLight ? '#ffffff' : '#18181b'}
                strokeWidth={0.65}
                className="cursor-pointer transition-opacity hover:opacity-80"
                onMouseEnter={() => {
                  if (!c.alpha2) return
                  setHovered({
                    code: c.alpha2,
                    name: getCountryDisplayName(c.alpha2, locale),
                    count: encounter?.count ?? 0,
                  })
                }}
                onMouseLeave={() => setHovered(null)}
              />
            )
          })}

          {Object.entries(SMALL_REGION_MARKERS).map(([code, marker]) => {
            const encounter = data.countries[code]
            if (!encounter) return null
            const [cx, cy] = projectLonLat(marker.lon, marker.lat)
            return (
              <g
                key={code}
                className="cursor-pointer"
                onMouseEnter={() =>
                  setHovered({
                    code,
                    name: getCountryDisplayName(code, locale),
                    count: encounter.count,
                  })
                }
                onMouseLeave={() => setHovered(null)}
              >
                <circle cx={cx} cy={cy} r={8} fill="rgba(99,102,241,0.35)" />
                <circle cx={cx} cy={cy} r={4} fill="#6366f1" />
              </g>
            )
          })}
        </svg>
      </section>

      {/* Lit places list or empty CTA */}
      {litEntries.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/40 p-8 text-center">
          <p className="text-sm text-zinc-300">
            {isZh
              ? '你的世界地图还没有点亮第一站。去和陌生人聊一句吧！'
              : 'Your world map is ready for its first light.'}
          </p>
          <Link
            to="/"
            className="rounded-xl bg-zinc-100 px-5 py-2.5 text-xs font-medium text-zinc-950 hover:bg-white"
          >
            {isZh ? '去匹配聊天' : 'Start chatting'}
          </Link>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {litEntries.map(([code, info]) => (
            <span
              key={code}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1 text-xs text-zinc-200"
            >
              <span className="font-mono text-indigo-400">{code}</span>
              <span>{getCountryDisplayName(code, locale)}</span>
              <span className="text-zinc-500">×{info.count}</span>
            </span>
          ))}
        </div>
      )}

      <p className="text-xs text-zinc-500">
        {isZh
          ? '隐私说明：点亮记录仅存于当前浏览器 localStorage，绝不上传服务器；换设备前可用上方 JSON 按钮导出备份。'
          : 'Privacy note: Lit places stay strictly in this browser localStorage and are never uploaded. Use JSON export/import to move across devices.'}
      </p>
    </div>
  )
}
