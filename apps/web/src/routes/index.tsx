import { createFileRoute } from '@tanstack/react-router'
import { ChatStage } from '~/features/chat/ChatStage'
import { useLocale } from '~/lib/locale-context'

export const Route = createFileRoute('/')({
  component: HomePage,
})

function HomePage() {
  const locale = useLocale()
  return <ChatStage locale={locale} />
}
