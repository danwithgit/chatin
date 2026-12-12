import { createFileRoute } from '@tanstack/react-router'
import { MissedConnectionsView } from '~/features/missed-connections/MissedConnectionsView'
import { useLocale } from '~/lib/locale-context'

export const Route = createFileRoute('/missed-connections')({
  head: () => ({
    meta: [
      { title: 'Missed Connections — ChatIn' },
      {
        name: 'description',
        content: 'Leave an anonymous Missed Connection notice with free author-only private replies.',
      },
    ],
  }),
  component: MissedConnectionsPage,
})

function MissedConnectionsPage() {
  const locale = useLocale()
  return <MissedConnectionsView locale={locale} />
}
