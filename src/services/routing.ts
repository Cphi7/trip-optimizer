import { cumulativeDistances } from '@/core/corridor'
import type { LatLng, RouteData, Waypoint } from '@/core/types'

const OSRM_ENDPOINTS = [
  'https://router.project-osrm.org/route/v1/driving/',
  'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
]

const REQUEST_TIMEOUT_MS = 30000
const MAX_ROUTE_POINTS = 12000

interface OsrmResponse {
  code?: string
  message?: string
  routes?: Array<{
    distance: number
    duration: number
    geometry?: { coordinates?: Array<[number, number]> }
  }>
}

function buildRouteData(
  coords: Array<[number, number]>,
  durationSec: number,
): RouteData {
  let lngLat = coords.filter(
    (c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]),
  )
  if (lngLat.length > MAX_ROUTE_POINTS) {
    const stride = Math.ceil(lngLat.length / MAX_ROUTE_POINTS)
    const thinned = lngLat.filter((_, i) => i % stride === 0)
    const last = lngLat[lngLat.length - 1]
    if (thinned[thinned.length - 1] !== last) thinned.push(last)
    lngLat = thinned
  }
  const points: LatLng[] = lngLat.map(([lng, lat]) => ({ lat, lng }))
  if (points.length < 2) {
    throw new Error('The routing service returned an empty geometry.')
  }
  const cum = cumulativeDistances(points)
  const distanceMi = cum[cum.length - 1]
  return {
    points,
    distanceMi,
    durationMin: durationSec / 60,
    source: 'osrm',
  }
}

/**
 * Fetches a driving route from public OSRM servers (no API key required).
 * Tries the main demo server first, then the FOSSGIS mirror.
 */
export async function fetchRoute(
  waypoints: Array<Pick<Waypoint, 'lat' | 'lng'>>,
): Promise<RouteData> {
  if (waypoints.length < 2) {
    throw new Error('At least a start and a destination are required.')
  }
  const coords = waypoints
    .map((w) => `${w.lng.toFixed(5)},${w.lat.toFixed(5)}`)
    .join(';')
  const query = '?overview=full&geometries=geojson&steps=false'
  const errors: string[] = []

  for (const endpoint of OSRM_ENDPOINTS) {
    try {
      const res = await fetch(endpoint + coords + query, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!res.ok) {
        errors.push(`${new URL(endpoint).host}: HTTP ${res.status}`)
        continue
      }
      const json = (await res.json()) as OsrmResponse
      if (json.code !== 'Ok' || !json.routes?.length) {
        errors.push(
          `${new URL(endpoint).host}: ${json.message ?? json.code ?? 'no route found'}`,
        )
        continue
      }
      const route = json.routes[0]
      const coordsGeo = route.geometry?.coordinates
      if (!coordsGeo?.length) {
        errors.push(`${new URL(endpoint).host}: route geometry missing`)
        continue
      }
      return buildRouteData(coordsGeo, route.duration)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      errors.push(`${new URL(endpoint).host}: ${msg}`)
    }
  }

  throw new Error(
    `Could not compute a driving route (${errors.join('; ')}). Check your connection or try again.`,
  )
}
