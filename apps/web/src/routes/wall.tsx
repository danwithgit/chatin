import { createFileRoute } from '@tanstack/react-router'
import { StrangerWallView } from '~/features/stranger-wall/StrangerWallView'
import { useLocale } from '~/lib/locale-context'

export const Route = createFileRoute('/wall')({
  head: () => ({
    meta: [
      { title: 'Stranger Wall — ChatIn' },
      {
        name: 'description',
        content: 'Some conversations end. Some words stay for 3 days on ChatIn Stranger Wall.',
      },
    ],
  }),
  component: WallPage,
})

function WallPage() {
  const locale = useLocale()
  return <StrangerWallView locale={locale} />
}
