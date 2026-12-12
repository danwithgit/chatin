export interface CountryEncounter {
  count: number
  firstMetAt: number
  lastMetAt: number
}

export interface WorldMapStoreData {
  version: 1
  countries: Record<string, CountryEncounter>
}

const STORAGE_KEY = 'chatin_world_map_v1'

export function createEmptyWorldMap(): WorldMapStoreData {
  return { version: 1, countries: {} }
}

export function loadWorldMap(): WorldMapStoreData {
  if (typeof window === 'undefined') return createEmptyWorldMap()
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return createEmptyWorldMap()
    const parsed = JSON.parse(raw) as Partial<WorldMapStoreData>
    if (!parsed || typeof parsed.countries !== 'object' || !parsed.countries) {
      return createEmptyWorldMap()
    }
    return { version: 1, countries: parsed.countries }
  } catch {
    return createEmptyWorldMap()
  }
}

export function saveWorldMap(data: WorldMapStoreData): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch {
    // ignore storage quota errors
  }
}

export function recordCountryEncounter(
  countryCode: string | null | undefined,
  nowMs = Date.now(),
): WorldMapStoreData {
  const current = loadWorldMap()
  if (!countryCode) return current
  const code = countryCode.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(code) || code === 'XX') return current

  const prev = current.countries[code]
  current.countries[code] = prev
    ? {
        count: prev.count + 1,
        firstMetAt: prev.firstMetAt,
        lastMetAt: nowMs,
      }
    : {
        count: 1,
        firstMetAt: nowMs,
        lastMetAt: nowMs,
      }

  saveWorldMap(current)
  return current
}

export function summarizeWorldMap(data: WorldMapStoreData): {
  placesLit: number
  totalChats: number
} {
  const entries = Object.values(data.countries)
  return {
    placesLit: entries.length,
    totalChats: entries.reduce((sum, item) => sum + item.count, 0),
  }
}

export function exportWorldMapJson(data: WorldMapStoreData): string {
  return JSON.stringify(data, null, 2)
}

export function importWorldMapJson(rawJson: string): {
  ok: boolean
  data?: WorldMapStoreData
  error?: string
} {
  try {
    const parsed = JSON.parse(rawJson) as Partial<WorldMapStoreData>
    if (!parsed || typeof parsed.countries !== 'object' || !parsed.countries) {
      return { ok: false, error: 'Invalid backup format.' }
    }
    const existing = loadWorldMap()
    const merged: Record<string, CountryEncounter> = { ...existing.countries }

    for (const [key, val] of Object.entries(parsed.countries)) {
      const code = key.trim().toUpperCase()
      if (!/^[A-Z]{2}$/.test(code)) continue
      if (
        !val ||
        typeof val.count !== 'number' ||
        val.count < 1 ||
        !Number.isFinite(val.count)
      ) {
        continue
      }
      const prev = merged[code]
      const firstMetAt =
        typeof val.firstMetAt === 'number' ? val.firstMetAt : Date.now()
      const lastMetAt =
        typeof val.lastMetAt === 'number' ? val.lastMetAt : firstMetAt

      merged[code] = prev
        ? {
            count: Math.max(prev.count, Math.floor(val.count)),
            firstMetAt: Math.min(prev.firstMetAt, firstMetAt),
            lastMetAt: Math.max(prev.lastMetAt, lastMetAt),
          }
        : {
            count: Math.floor(val.count),
            firstMetAt,
            lastMetAt,
          }
    }

    const next: WorldMapStoreData = { version: 1, countries: merged }
    saveWorldMap(next)
    return { ok: true, data: next }
  } catch {
    return { ok: false, error: 'Could not parse JSON file.' }
  }
}
