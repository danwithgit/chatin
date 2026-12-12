import { feature } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import worldAtlasRaw from 'world-atlas/countries-110m.json'
import { NUMERIC_TO_ALPHA2 } from './countries'

export const MAP_WIDTH = 960
export const MAP_HEIGHT = 480

/**
 * Projects lon/lat onto a cropped equirectangular canvas (84°N to 56°S,
 * excluding Antarctica for balanced visual composition).
 */
export function projectLonLat(lon: number, lat: number): [number, number] {
  const x = ((lon + 180) / 360) * MAP_WIDTH
  const clampedLat = Math.max(-56, Math.min(84, lat))
  const y = ((84 - clampedLat) / 140) * MAP_HEIGHT
  return [x, y]
}

export interface ProjectedCountry {
  numericId: string
  alpha2: string | null
  name: string
  svgPath: string
  rings: Array<Array<[number, number]>>
}

function ringToProjectedPoints(ring: number[][]): Array<[number, number]> {
  const pts: Array<[number, number]> = []
  for (let i = 0; i < ring.length; i++) {
    const coord = ring[i]
    if (!coord || coord.length < 2) continue
    pts.push(projectLonLat(coord[0]!, coord[1]!))
  }
  return pts
}

function ringsToSvgPath(rings: Array<Array<[number, number]>>): string {
  const segments: string[] = []
  for (const ring of rings) {
    if (ring.length < 2) continue
    let sub = ''
    for (let i = 0; i < ring.length; i++) {
      const [x, y] = ring[i]!
      const prev = ring[i - 1]
      // Break segments that jump across the antimeridian
      const jump = prev ? Math.abs(x - prev[0]) > MAP_WIDTH * 0.45 : false
      const cmd = i === 0 || jump ? 'M' : 'L'
      sub += `${cmd}${x.toFixed(1)},${y.toFixed(1)}`
    }
    sub += 'Z'
    segments.push(sub)
  }
  return segments.join(' ')
}

let cachedCountries: ProjectedCountry[] | null = null

export function getProjectedWorldCountries(): ProjectedCountry[] {
  if (cachedCountries) return cachedCountries

  const topology = worldAtlasRaw as unknown as Topology<{
    countries: GeometryCollection<{ name?: string }>
  }>
  const fc = feature(topology, topology.objects.countries)
  const list: ProjectedCountry[] = []

  for (const feat of fc.features) {
    const numericId = String(feat.id ?? '').padStart(3, '0')
    // Exclude Antarctica (010)
    if (numericId === '010') continue

    const rings: Array<Array<[number, number]>> = []
    const geom = feat.geometry
    if (geom.type === 'Polygon') {
      for (const ring of geom.coordinates) {
        rings.push(ringToProjectedPoints(ring))
      }
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        for (const ring of poly) {
          rings.push(ringToProjectedPoints(ring))
        }
      }
    }

    list.push({
      numericId,
      alpha2: NUMERIC_TO_ALPHA2[numericId] ?? null,
      name: feat.properties?.name ?? numericId,
      svgPath: ringsToSvgPath(rings),
      rings,
    })
  }

  cachedCountries = list
  return list
}
