import { createFileRoute } from '@tanstack/react-router'
import { WorldMapView } from '~/features/world-map/WorldMapView'
import { useLocale } from '~/lib/locale-context'

export const Route = createFileRoute('/map')({
  head: () => ({
    meta: [
      { title: 'World Map — ChatIn' },
      {
        name: 'description',
        content: 'Light up every country you meet on ChatIn and export a shareable PNG map card.',
      },
    ],
  }),
  component: MapPage,
})

function MapPage() {
  const locale = useLocale()
  return <WorldMapView locale={locale} />
}
