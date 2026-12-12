import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/rules')({
  head: () => ({
    meta: [{ title: 'Community Rules — ChatIn' }],
  }),
  component: RulesPage,
})

function RulesPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-5 text-sm leading-relaxed text-zinc-300">
      <h1 className="text-2xl font-semibold text-zinc-50">Community Rules · 社区规则</h1>
      <ul className="list-disc space-y-2.5 pl-5 text-zinc-400">
        <li>仅限 18 周岁及以上成年人使用。</li>
        <li>保持尊重：禁止骚扰、仇恨言论、色情开场白、广告刷屏与机器人行为。</li>
        <li>禁止在聊天中发送外部链接或索取个人隐私信息。</li>
        <li>为防止 0 秒按国籍秒切，对方大致所在地区将在双方互发消息或 15 秒后显示。</li>
        <li>短时间高频秒切或重复粘贴开场白会触发渐进式匹配冷却，多次被独立举报将自动临时封禁。</li>
      </ul>
    </article>
  )
}
