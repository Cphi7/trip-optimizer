import {
  cumulativeDistances,
  projectOntoRoute,
  sampleRoute,
} from '@/core/corridor'
import type { RouteData, Station } from '@/core/types'

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]
const METERS_PER_MILE = 1609.344
const BATCH_SIZE = 25
const MAX_RADIUS_MI = 8

interface OverpassElement {
  type?: string
  id?: number
  lat?: number
  lon?: number
  center?: { lat?: number; lon?: number }
  tags?: Record<string, string>
}

interface OverpassResponse {
  elements?: OverpassElement[]
  remark?: string
}

export interface StationSearchProgress {
  batch: number
  batches: number
  found: number
  phase: 'stations' | 'projecting'
}

export interface StationSearchOptions {
  corridorMi: number
  onProgress?: (progress: StationSearchProgress) => void
  onStatus?: (message: string) => void
  signal?: AbortSignal
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onOuterAbort = () => controller.abort()
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort()
    else outerSignal.addEventListener('abort', onOuterAbort, { once: true })
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
    outerSignal?.removeEventListener('abort', onOuterAbort)
  }
}

async function queryOverpass(
  query: string,
  onRetry: (message: string) => void,
  signal?: AbortSignal,
): Promise<OverpassResponse> {
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const endpoint = OVERPASS_ENDPOINTS[attempt % OVERPASS_ENDPOINTS.length]
    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: 'data=' + encodeURIComponent(query),
        },
        90000,
        signal,
      )
      if (!res.ok) {
        throw new HttpError(res.status, `HTTP ${res.status}`)
      }
      const json = (await res.json()) as OverpassResponse
      if (json.remark && /error/i.test(json.remark)) {
        throw new Error(json.remark)
      }
      return json
    } catch (err) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError')
      }
      lastError = err
      if (attempt < 2) {
        const status = err instanceof HttpError ? err.status : 0
        const waitMs = status === 429 ? 6000 * (attempt + 1) : 2500 * (attempt + 1)
        onRetry(
          `Station search was rate-limited or busy (${err instanceof Error ? err.message : 'error'}); retrying in ${Math.round(waitMs / 1000)}s…`,
        )
        await sleep(waitMs, signal)
      }
    }
  }
  throw new Error(
    `OpenStreetMap Overpass did not respond (${lastError instanceof Error ? lastError.message : 'unknown error'}). Try again in a minute.`,
  )
}

const OUT_OF_CORRIDOR = 0.02

/**
 * Finds fuel stations near a route using the public OpenStreetMap Overpass API
 * (no API key). Stations are projected onto the route and filtered to the
 * corridor. Query radius is deliberately wider than the corridor and results
 * are filtered locally, so changing the corridor between 0.25 and the default
 * can reuse the same station set.
 */
export async function fetchStationsAlongRoute(
  route: RouteData,
  options: StationSearchOptions,
): Promise<Station[]> {
  const { corridorMi, onProgress, onStatus, signal } = options
  if (!route.points.length || route.distanceMi <= 0) return []

  const radiusMi = Math.min(MAX_RADIUS_MI, Math.max(5, corridorMi + 3))
  const spacingMi = Math.max(
    2,
    Math.min(
      8,
      1.7 *
        Math.sqrt(Math.max(0.1, radiusMi * radiusMi - corridorMi * corridorMi)),
    ),
  )
  const centers = sampleRoute(route.points, spacingMi)
  const raw = new Map<string, OverpassElement>()

  const batches = Math.ceil(centers.length / BATCH_SIZE)
  for (let b = 0; b < batches; b++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const batch = centers.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE)
    const clauses = batch
      .map(
        (c) =>
          `  nwr["amenity"="fuel"](around:${Math.round(radiusMi * METERS_PER_MILE)},${c.lat.toFixed(5)},${c.lng.toFixed(5)});`,
      )
      .join('\n')
    const query = `[out:json][timeout:60];\n(\n${clauses}\n);\nout center;`
    onProgress?.({
      batch: b + 1,
      batches,
      found: raw.size,
      phase: 'stations',
    })
    const json = await queryOverpass(
      query,
      (message) => onStatus?.(message),
      signal,
    )
    for (const el of json.elements ?? []) {
      const key = `${el.type ?? 'node'}/${el.id ?? Math.random()}`
      if (!raw.has(key)) raw.set(key, el)
    }
    if (b < batches - 1) {
      await sleep(1400, signal)
    }
  }

  onProgress?.({ batch: batches, batches, found: raw.size, phase: 'projecting' })

  const cum = cumulativeDistances(route.points)
  const stations: Station[] = []
  const maxOffset = corridorMi + OUT_OF_CORRIDOR

  for (const [key, el] of raw) {
    const lat = el.lat ?? el.center?.lat
    const lng = el.lon ?? el.center?.lon
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
    const tags = el.tags ?? {}
    const proj = projectOntoRoute({ lat: lat as number, lng: lng as number }, route.points, cum)
    if (proj.offsetMi > maxOffset) continue
    if (proj.alongMi < 0.05 || proj.alongMi > route.distanceMi - 0.05) continue
    const addrParts = [
      [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' '),
      tags['addr:city'],
      tags['addr:state'],
      tags['addr:postcode'],
    ].filter(Boolean)
    const [type, id] = key.split('/')
    stations.push({
      id: `osm:${type}:${id}`,
      name: tags.name || tags.brand || tags.operator || 'Fuel station',
      brand: tags.brand || tags.operator || undefined,
      address: addrParts.length ? addrParts.join(', ') : undefined,
      lat: Number((lat as number).toFixed(6)),
      lng: Number((lng as number).toFixed(6)),
      alongMi: Number(proj.alongMi.toFixed(2)),
      offsetMi: Number(proj.offsetMi.toFixed(2)),
      detourMi: Number((proj.offsetMi * 2).toFixed(2)),
    })
  }

  stations.sort((a, b) => a.alongMi - b.alongMi || a.id.localeCompare(b.id))
  return stations
}
