import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { Activity, CheckCircle2, Database, Layers, ShieldAlert } from 'lucide-react'
import type { PublicFeatureFlags } from '@chatin/protocol'
import { useLocale } from '~/lib/locale-context'

interface HealthPayload {
  ok: boolean
  service: string
  shards: number
  features: PublicFeatureFlags
  providers: {
    moderation: string
    translate: string
  }
  metrics: {
    dbReady: boolean
    activePasses: number
    openMissedPosts: number
    activeBans: number
    todayTranslations: number
    dailyTranslateLimit: number
    translateCircuitOpen: boolean
  }
  ts: number
}

export const Route = createFileRoute('/status')({
  head: () => ({
    meta: [{ title: 'System Status — ChatIn' }],
  }),
  component: StatusPage,
})

function StatusPage() {
  const locale = useLocale()
  const isZh = locale === 'zh'
  const [health, setHealth] = useState<HealthPayload | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? (r.json() as Promise<HealthPayload>) : Promise.reject(r.status)))
      .then((data) => setHealth(data))
      .catch(() => setError(isZh ? '无法获取状态数据。' : 'Failed to load health status.'))
  }, [isZh])

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div className="space-y-1">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
          <Activity className="h-3.5 w-3.5" />
          {isZh ? '轻量观测与成本熔断面板（零个人隐私）' : 'Lightweight observability & cost guard'}
        </div>
        <h1 className="text-2xl font-semibold text-zinc-50">
          {isZh ? '系统运行状态' : 'System Status'}
        </h1>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          {error}
        </div>
      )}

      {health && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard
              icon={<CheckCircle2 className="h-4 w-4 text-emerald-400" />}
              label={isZh ? '边缘网关' : 'Edge Worker'}
              value={health.ok ? 'Operational' : 'Degraded'}
            />
            <StatCard
              icon={<Layers className="h-4 w-4 text-indigo-400" />}
              label={isZh ? '匹配队列分片' : 'Match Shards'}
              value={String(health.shards)}
            />
            <StatCard
              icon={<Database className="h-4 w-4 text-sky-400" />}
              label={isZh ? 'D1 数据库' : 'D1 Database'}
              value={health.metrics.dbReady ? 'Ready' : 'Memory'}
            />
            <StatCard
              icon={<ShieldAlert className="h-4 w-4 text-amber-400" />}
              label={isZh ? '活跃封禁数' : 'Active Bans'}
              value={String(health.metrics.activeBans)}
            />
          </div>

          <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 text-xs">
            <h2 className="text-sm font-semibold text-zinc-100">
              {isZh ? '翻译日预算熔断与活跃指标' : 'Daily Translation Circuit Breaker & Counters'}
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
                <div className="text-zinc-500">{isZh ? '今日翻译用量' : 'Today Translations'}</div>
                <div className="mt-1 font-mono text-base font-semibold text-zinc-100">
                  {health.metrics.todayTranslations} / {health.metrics.dailyTranslateLimit}
                </div>
                <div className="mt-1 text-[11px] text-zinc-500">
                  {health.metrics.translateCircuitOpen
                    ? isZh
                      ? '已触发日预算熔断'
                      : 'Circuit OPEN (budget cap reached)'
                    : isZh
                      ? '正常（未熔断）'
                      : 'Healthy (budget available)'}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
                <div className="text-zinc-500">{isZh ? '活跃 24h 通票' : 'Active 24h Passes'}</div>
                <div className="mt-1 font-mono text-base font-semibold text-zinc-100">
                  {health.metrics.activePasses}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
                <div className="text-zinc-500">{isZh ? '待找回寻人帖' : 'Open Missed Notices'}</div>
                <div className="mt-1 font-mono text-base font-semibold text-zinc-100">
                  {health.metrics.openMissedPosts}
                </div>
              </div>
            </div>
          </section>

          <section className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 text-xs">
            <h2 className="text-sm font-semibold text-zinc-100">
              {isZh ? '插件与 Feature Flags' : 'Active Plugins & Feature Flags'}
            </h2>
            <div className="flex flex-wrap gap-2 pt-1">
              {Object.entries(health.features).map(([k, v]) => (
                <span
                  key={k}
                  className={`rounded-full px-3 py-1 font-mono text-[11px] ${
                    v
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-zinc-800 text-zinc-500'
                  }`}
                >
                  {k}: {String(v)}
                </span>
              ))}
              <span className="rounded-full bg-indigo-500/15 px-3 py-1 font-mono text-[11px] text-indigo-300">
                moderation={health.providers.moderation}
              </span>
              <span className="rounded-full bg-indigo-500/15 px-3 py-1 font-mono text-[11px] text-indigo-300">
                translate={health.providers.translate}
              </span>
            </div>
          </section>
        </>
      )}
    </div>
  )
}

function StatCard({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode
  label: string
  value: string
}) {
  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
      <div className="flex items-center gap-2 text-xs text-zinc-400">
        {icon}
        <span>{label}</span>
      </div>
      <div className="mt-2 font-mono text-lg font-semibold text-zinc-100">{value}</div>
    </div>
  )
}
