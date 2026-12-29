export interface PlaceResult {
  /** Short label, e.g. "Amarillo, TX". */
  label: string
  /** Full Nominatim display name for disambiguation in the dropdown. */
  detail: string
  lat: number
  lng: number
}

interface NominatimItem {
  display_name?: string
  name?: string
  lat?: string
  lon?: string
  address?: Record<string, string | undefined>
}

const ENDPOINT = 'https://nominatim.openstreetmap.org/search'

function firstText(...values: Array<string | undefined>): string | undefined {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return undefined
}

function buildShortLabel(item: NominatimItem, fallback: string): string {
  const addr = item.address
  const primary =
    firstText(
      addr?.city,
      addr?.town,
      addr?.village,
      addr?.hamlet,
      addr?.municipality,
      item.name,
      [addr?.house_number, addr?.road].filter(Boolean).join(' '),
    ) ?? fallback.split(',')[0]?.trim()
  const iso = firstText(addr?.['ISO3166-2-lvl4'])
  const stateCode = iso?.includes('-') ? iso.split('-').pop() : firstText(addr?.state)
  if (primary && stateCode) return `${primary}, ${stateCode}`
  return primary ?? fallback
}

/**
 * US-only place search via public Nominatim (no API key). Keep queries
 * user-initiated / debounced (public Nominatim asks for max 1 request/sec).
 */
export async function searchPlaces(
  query: string,
  signal?: AbortSignal,
): Promise<PlaceResult[]> {
  const q = query.trim()
  if (q.length < 2) return []
  const url = `${ENDPOINT}?format=jsonv2&addressdetails=1&limit=6&countrycodes=us&q=${encodeURIComponent(q)}`
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: signal ?? AbortSignal.timeout(15000),
  })
  if (!res.ok) {
    throw new Error(`Place search failed (HTTP ${res.status}). Try again shortly.`)
  }
  const json: unknown = await res.json()
  if (!Array.isArray(json)) return []
  const out: PlaceResult[] = []
  for (const raw of json as NominatimItem[]) {
    const lat = Number(raw.lat)
    const lng = Number(raw.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
    const detail =
      raw.display_name ?? raw.name ?? `${lat.toFixed(4)}, ${lng.toFixed(4)}`
    out.push({ label: buildShortLabel(raw, detail), detail, lat, lng })
  }
  return out
}
