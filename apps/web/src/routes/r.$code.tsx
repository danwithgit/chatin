import { createFileRoute } from '@tanstack/react-router'
import { SecretRoomStage } from '~/features/secret-room/SecretRoomStage'
import { useLocale } from '~/lib/locale-context'

export const Route = createFileRoute('/r/$code')({
  head: ({ params }) => ({
    meta: [
      { title: `Secret Room /r/${params.code} — ChatIn` },
      {
        name: 'description',
        content: 'Join an anonymous 1-on-1 queued text chat on ChatIn.',
      },
    ],
  }),
  component: SecretRoomRoutePage,
})

function SecretRoomRoutePage() {
  const { code } = Route.useParams()
  const locale = useLocale()
  return <SecretRoomStage code={code} locale={locale} />
}
