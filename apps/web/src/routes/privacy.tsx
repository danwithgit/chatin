import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/privacy')({
  head: () => ({
    meta: [{ title: 'Privacy — ChatIn' }],
  }),
  component: PrivacyPage,
})

function PrivacyPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-5 text-sm leading-relaxed text-zinc-300">
      <h1 className="text-2xl font-semibold text-zinc-50">Privacy · 隐私说明</h1>
      <ul className="list-disc space-y-2.5 pl-5 text-zinc-400">
        <li>
          <strong className="text-zinc-200">聊天记录零落盘：</strong>
          普通 1v1 文字消息仅在实时内存通道透传，房间关闭后即刻销毁，不写入数据库。
        </li>
        <li>
          <strong className="text-zinc-200">双 Cookie 零账号设计：</strong>
          使用签名 HttpOnly Cookie 维持最多 24 小时的匿名会话；付费通票使用独立签名 Cookie 绑定，并支持短恢复码防切换浏览器丢失。
        </li>
        <li>
          <strong className="text-zinc-200">本地偏好：</strong>
          界面设置与世界地图记录仅存于你的浏览器 localStorage，不上传服务器。
        </li>
        <li>
          <strong className="text-zinc-200">风控最小化：</strong>
          仅对连接 IP 做不可逆加盐单向 Hash 用于防刷与封禁，不存储明文 IP。
        </li>
      </ul>
    </article>
  )
}
