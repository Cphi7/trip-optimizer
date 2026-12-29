import type { LatLng } from './types'

const EARTH_RADIUS_MI = 3958.7613
const MI_PER_DEG_LAT = 69.055
const MI_PER_DEG_LNG_EQUATOR = 69.172

function toRad(deg: number): number {
  return (deg * Math.PI) / 180
}

export function haversineMiles(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** cumulative[i] = distance along the polyline from points[0] to points[i]. */
export function cumulativeDistances(points: LatLng[]): number[] {
  const cum: number[] = new Array(points.length)
  if (points.length === 0) return cum
  cum[0] = 0
  for (let i = 1; i < points.length; i++) {
    cum[i] = cum[i - 1] + haversineMiles(points[i - 1], points[i])
  }
  return cum
}

export interface Projection {
  alongMi: number
  offsetMi: number
}

/**
 * Projects a point onto the nearest part of the route polyline.
 * Returns distance along the route and perpendicular/nearest distance in miles.
 */
export function projectOntoRoute(
  point: LatLng,
  points: LatLng[],
  cum?: number[],
): Projection {
  if (points.length === 0) return { alongMi: 0, offsetMi: Infinity }
  if (points.length === 1) {
    return { alongMi: 0, offsetMi: haversineMiles(point, points[0]) }
  }
  const distances = cum ?? cumulativeDistances(points)
  let best: Projection = { alongMi: 0, offsetMi: Infinity }

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    const latRef = toRad((a.lat + b.lat) / 2)
    const kx = Math.cos(latRef) * MI_PER_DEG_LNG_EQUATOR
    const ax = a.lng * kx
    const ay = a.lat * MI_PER_DEG_LAT
    const bx = b.lng * kx
    const by = b.lat * MI_PER_DEG_LAT
    const px = point.lng * kx
    const py = point.lat * MI_PER_DEG_LAT
    const dx = bx - ax
    const dy = by - ay
    const lenSq = dx * dx + dy * dy
    let t = 0
    if (lenSq > 1e-12) {
      t = ((px - ax) * dx + (py - ay) * dy) / lenSq
      t = Math.min(1, Math.max(0, t))
    }
    const nx = ax + dx * t
    const ny = ay + dy * t
    const offset = Math.hypot(px - nx, py - ny)
    if (offset < best.offsetMi) {
      const segLen = distances[i + 1] - distances[i]
      best = { alongMi: distances[i] + segLen * t, offsetMi: offset }
    }
  }
  return best
}

/** Point at a given cumulative along-route distance (linear interpolation). */
export function pointAtDistance(
  points: LatLng[],
  cum: number[],
  alongMi: number,
): LatLng {
  if (points.length === 0) return { lat: 0, lng: 0 }
  if (points.length === 1 || alongMi <= 0) return points[0]
  const total = cum[cum.length - 1]
  if (alongMi >= total) return points[points.length - 1]
  let lo = 0
  let hi = cum.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (cum[mid] <= alongMi) lo = mid
    else hi = mid
  }
  const segLen = cum[hi] - cum[lo]
  const t = segLen > 0 ? (alongMi - cum[lo]) / segLen : 0
  const a = points[lo]
  const b = points[hi]
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }
}

/**
 * Samples points along the route at roughly `intervalMi` spacing, always
 * including the start and end points.
 */
export function sampleRoute(
  points: LatLng[],
  intervalMi: number,
): Array<LatLng & { alongMi: number }> {
  if (points.length === 0) return []
  const cum = cumulativeDistances(points)
  const total = cum[cum.length - 1]
  if (points.length === 1 || total <= 0) {
    return [{ ...points[0], alongMi: 0 }]
  }
  const step = Math.max(0.01, intervalMi)
  const samples: Array<LatLng & { alongMi: number }> = []
  for (let d = 0; d < total; d += step) {
    samples.push({ ...pointAtDistance(points, cum, d), alongMi: d })
  }
  samples.push({ ...points[points.length - 1], alongMi: total })
  return samples
}
