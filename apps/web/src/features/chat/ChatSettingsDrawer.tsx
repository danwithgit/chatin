import { useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  EyeOff,
  Globe,
  KeyRound,
  Languages,
  SlidersHorizontal,
} from 'lucide-react'
import type {
  ActivePassSummary,
  PassFeature,
  PublicFeatureFlags,
} from '@chatin/protocol'
import type { Locale } from '~/lib/i18n'
import {
  QUICK_EXCLUDE_COUNTRIES,
  SUPPORTED_CHAT_LANGS,
  type ChatPreferences,
} from './preferences'

interface ChatSettingsDrawerProps {
  locale: Locale
  prefs: ChatPreferences
  onChangePrefs: (next: ChatPreferences) => void
  features: PublicFeatureFlags
  activePasses: ActivePassSummary[]
  onPassesUpdated: () => Promise<void>
}

function formatRemaining(expiresAt: number, isZh: boolean): string {
  const leftMs = Math.max(0, expiresAt - Date.now())
  const hrs = Math.floor(leftMs / 3_600_000)
  const mins = Math.floor((leftMs % 3_600_000) / 60_000)
  return isZh ? `剩余 ${hrs}h ${mins}m` : `${hrs}h ${mins}m left`
}

export function ChatSettingsDrawer({
  locale,
  prefs,
  onChangePrefs,
  features,
  activePasses,
  onPassesUpdated,
}: ChatSettingsDrawerProps) {
  const isZh = locale === 'zh'
  const [open, setOpen] = useState(false)
  const [customCountry, setCustomCountry] = useState('')
  const [recoveryInput, setRecoveryInput] = useState('')
  const [issuedCode, setIssuedCode] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busyFeature, setBusyFeature] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const findPass = (f: PassFeature) => activePasses.find((p) => p.feature === f)
  const canUse = (f: PassFeature) => !features.enableBilling || Boolean(findPass(f))

  const handleActivatePass = async (feature: PassFeature) => {
    setBusyFeature(feature)
    setMsg(null)
    try {
      const res = await fetch('/api/passes/checkout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ feature }),
      })
      const data = (await res.json()) as {
        mode?: 'stripe' | 'free'
        checkoutUrl?: string
        recoveryCode?: string
        error?: string
      }
      if (!res.ok) {
        setMsg(data.error ?? 'Could not activate pass.')
        return
      }
      if (data.mode === 'stripe' && data.checkoutUrl) {
        window.location.href = data.checkoutUrl
        return
      }
      if (data.recoveryCode) {
        setIssuedCode(data.recoveryCode)
      }
      await onPassesUpdated()
      if (feature === 'translate') onChangePrefs({ ...prefs, autoTranslate: true })
      if (feature === 'hide_ip') onChangePrefs({ ...prefs, hideIp: true })
      setMsg(
        isZh
          ? '24h 通票已激活（已绑定独立 HttpOnly Cookie，请保存恢复码防切换浏览器丢失）。'
          : '24h pass activated! Save your recovery code below in case you switch browsers.',
      )
    } finally {
      setBusyFeature(null)
    }
  }

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!recoveryInput.trim()) return
    setBusyFeature('recover')
    setMsg(null)
    try {
      const res = await fetch('/api/passes/recover', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recoveryCode: recoveryInput.trim() }),
      })
      const data = (await res.json()) as { error?: string }
      if (!res.ok) {
        setMsg(data.error ?? (isZh ? '恢复码无效或已过期。' : 'Recovery code invalid or expired.'))
        return
      }
      setRecoveryInput('')
      await onPassesUpdated()
      setMsg(
        isZh
          ? '通票已恢复到当前浏览器（旧设备通票已自动失效）。'
          : 'Pass restored to this browser (previous browser session invalidated).',
      )
    } finally {
      setBusyFeature(null)
    }
  }

  const toggleExcludedCountry = (code: string) => {
    const upper = code.trim().toUpperCase()
    if (!/^[A-Z]{2}$/.test(upper)) return
    const exists = prefs.excludedCountries.includes(upper)
    const next = exists
      ? prefs.excludedCountries.filter((c) => c !== upper)
      : [...prefs.excludedCountries, upper]
    onChangePrefs({ ...prefs, excludedCountries: next })
  }

  const handleCopyCode = async () => {
    if (!issuedCode) return
    try {
      await navigator.clipboard.writeText(issuedCode)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore
    }
  }

  const translatePass = findPass('translate')
  const hideIpPass = findPass('hide_ip')
  const excludePass = findPass('exclude_countries')

  return (
    <div className="w-full max-w-lg rounded-xl border border-zinc-800/90 bg-zinc-950/60 text-left">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-medium text-zinc-300 hover:text-zinc-100"
      >
        <span className="flex items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-400" />
          {isZh ? '匹配与聊天设置（翻译 / 屏蔽国家 / 隐藏IP）' : 'Chat settings (Translate / Exclude / Hide IP)'}
        </span>
        {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>

      {open && (
        <div className="space-y-4 border-t border-zinc-800/80 p-4 text-xs">
          {/* Language selector */}
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-zinc-300">
              <Languages className="h-3.5 w-3.5 text-zinc-400" />
              {isZh ? '我的聊天语言' : 'My language'}
            </span>
            <select
              value={prefs.chatLang}
              onChange={(e) => onChangePrefs({ ...prefs, chatLang: e.target.value })}
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-100"
            >
              {SUPPORTED_CHAT_LANGS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          {/* Auto-Translate */}
          {features.autoTranslate && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-800/70 bg-zinc-900/50 p-2.5">
              <div>
                <div className="font-medium text-zinc-200">
                  {isZh ? '自动双向翻译（发出前直译）' : 'Auto-Translate (Pre-delivery)'}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {translatePass
                    ? formatRemaining(translatePass.expiresAt, isZh)
                    : features.enableBilling
                      ? '$2 / 24h'
                      : isZh
                        ? '开源自部署免费模式'
                        : 'Free in self-hosted mode'}
                </div>
              </div>
              {canUse('translate') ? (
                <div className="flex items-center gap-2">
                  {!translatePass && (
                    <button
                      type="button"
                      disabled={busyFeature === 'translate'}
                      onClick={() => void handleActivatePass('translate')}
                      className="rounded-md border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                    >
                      {isZh ? '领24h通票' : 'Mint Pass'}
                    </button>
                  )}
                  <input
                    type="checkbox"
                    checked={prefs.autoTranslate}
                    onChange={(e) =>
                      onChangePrefs({ ...prefs, autoTranslate: e.target.checked })
                    }
                    className="h-4 w-4 accent-indigo-500"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busyFeature === 'translate'}
                  onClick={() => void handleActivatePass('translate')}
                  className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
                >
                  $2 / 24h
                </button>
              )}
            </div>
          )}

          {/* Hide IP Region */}
          <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-800/70 bg-zinc-900/50 p-2.5">
            <div className="flex items-start gap-2">
              <EyeOff className="mt-0.5 h-3.5 w-3.5 text-zinc-400" />
              <div>
                <div className="font-medium text-zinc-200">
                  {isZh ? '隐藏我的 IP 国家/地区' : 'Hide my country/region'}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {hideIpPass
                    ? formatRemaining(hideIpPass.expiresAt, isZh)
                    : features.enableBilling
                      ? '$2 / 24h'
                      : isZh
                        ? '全程不向对方展示归属地'
                        : 'Keep estimated region hidden'}
                </div>
              </div>
            </div>
            {canUse('hide_ip') ? (
              <input
                type="checkbox"
                checked={prefs.hideIp}
                onChange={(e) => onChangePrefs({ ...prefs, hideIp: e.target.checked })}
                className="h-4 w-4 accent-indigo-500"
              />
            ) : (
              <button
                type="button"
                disabled={busyFeature === 'hide_ip'}
                onClick={() => void handleActivatePass('hide_ip')}
                className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
              >
                $2 / 24h
              </button>
            )}
          </div>

          {/* Exclude Countries */}
          <div className="space-y-2 rounded-lg border border-zinc-800/70 bg-zinc-900/50 p-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-medium text-zinc-200">
                <Globe className="h-3.5 w-3.5 text-zinc-400" />
                {isZh ? '排除国家/地区' : 'Exclude countries'}
                {prefs.excludedCountries.length > 0 && (
                  <span className="text-indigo-400">
                    ({prefs.excludedCountries.length})
                  </span>
                )}
              </span>
              {!canUse('exclude_countries') ? (
                <button
                  type="button"
                  disabled={busyFeature === 'exclude_countries'}
                  onClick={() => void handleActivatePass('exclude_countries')}
                  className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
                >
                  $2 / 24h
                </button>
              ) : (
                excludePass && (
                  <span className="text-[11px] text-zinc-500">
                    {formatRemaining(excludePass.expiresAt, isZh)}
                  </span>
                )
              )}
            </div>

            {canUse('exclude_countries') && (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_EXCLUDE_COUNTRIES.map((code) => {
                    const active = prefs.excludedCountries.includes(code)
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => toggleExcludedCountry(code)}
                        className={`rounded-md px-2 py-0.5 font-mono text-[11px] transition ${
                          active
                            ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40'
                            : 'border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {active ? `× ${code}` : code}
                      </button>
                    )
                  })}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={customCountry}
                    maxLength={2}
                    onChange={(e) => setCustomCountry(e.target.value.toUpperCase())}
                    placeholder={isZh ? '自定义两位码如 SG' : 'Custom ISO-2 e.g. SG'}
                    className="w-36 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 font-mono text-[11px] text-zinc-200"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      toggleExcludedCountry(customCountry)
                      setCustomCountry('')
                    }}
                    className="rounded-md border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                  >
                    {isZh ? '添加/切换' : 'Toggle'}
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Recovery Code display + restore */}
          {issuedCode && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-200">
              <div className="space-y-0.5">
                <div className="text-[11px] text-emerald-300/80">
                  {isZh ? '通票恢复码（换浏览器/跳出 WebView 必备）' : 'Pass Recovery Code (save for browser switch)'}
                </div>
                <code className="font-mono text-xs font-semibold">{issuedCode}</code>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 px-2 py-1 text-[11px] hover:bg-emerald-500/20"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copied ? 'OK' : isZh ? '复制' : 'Copy'}
              </button>
            </div>
          )}

          <form onSubmit={(e) => void handleRecover(e)} className="flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            <input
              type="text"
              value={recoveryInput}
              onChange={(e) => setRecoveryInput(e.target.value.toUpperCase())}
              placeholder="PASS-XXXX-XXXX"
              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-200 placeholder:text-zinc-600"
            />
            <button
              type="submit"
              disabled={busyFeature === 'recover' || !recoveryInput.trim()}
              className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
            >
              {isZh ? '恢复通票' : 'Restore'}
            </button>
          </form>

          {msg && (
            <p className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-[11px] text-zinc-300">
              {msg}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
