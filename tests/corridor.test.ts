import { describe, expect, it } from 'vitest'
import {
  cumulativeDistances,
  haversineMiles,
  pointAtDistance,
  projectOntoRoute,
  sampleRoute,
} from '@/core/corridor'
import type { LatLng } from '@/core/types'

describe('corridor geometry', () => {
  it('measures one degree of latitude with haversine', () => {
    expect(haversineMiles({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(69.09, 0)
  })

  it('projects a point onto a straight route', () => {
    const route: LatLng[] = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.1446 }, // ~10 miles at the equator
    ]
    const cum = cumulativeDistances(route)
    const total = cum[1]
    expect(total).toBeCloseTo(10, 0)

    const p = projectOntoRoute({ lat: 0.004, lng: 0.0723 }, route, cum)
    expect(p.alongMi).toBeCloseTo(total / 2, 1)
    expect(p.offsetMi).toBeCloseTo(0.004 * 69.055, 2)
  })

  it('finds the nearest segment when the route turns', () => {
    const route: LatLng[] = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.1446 },
      { lat: 0.1446, lng: 0.1446 },
    ]
    const p = projectOntoRoute({ lat: 0.07, lng: 0.15 }, route)
    const total = haversineMiles(route[0], route[1]) + haversineMiles(route[1], route[2])
    expect(p.alongMi).toBeGreaterThan(total / 2)
    expect(p.offsetMi).toBeLessThan(1)
  })

  it('samples along the route and includes both ends', () => {
    const route: LatLng[] = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.2892 }, // ~20 miles
    ]
    const samples = sampleRoute(route, 5)
    expect(samples[0].alongMi).toBe(0)
    expect(samples[samples.length - 1].alongMi).toBeCloseTo(20, 0)
    expect(samples.length).toBe(5)
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i].alongMi).toBeGreaterThan(samples[i - 1].alongMi)
    }
  })

  it('interpolates points at a given distance', () => {
    const route: LatLng[] = [
      { lat: 40, lng: -100 },
      { lat: 40, lng: -99 },
    ]
    const cum = cumulativeDistances(route)
    const mid = pointAtDistance(route, cum, cum[1] / 2)
    expect(mid.lat).toBeCloseTo(40, 6)
    expect(mid.lng).toBeCloseTo(-99.5, 6)
  })
})
