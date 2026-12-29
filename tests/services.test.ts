import { describe, expect, it } from 'vitest'
import { cumulativeDistances } from '@/core/corridor'
import { createDemoTrip } from '@/services/demo'
import { simulatePrice } from '@/services/pricing/demo'
import {
  fetchScrappaStationsNear,
  matchScrappaToStations,
  parseScrappaStations,
} from '@/services/pricing/scrappa'
import type { Station } from '@/core/types'

describe('simulated demo prices', () => {
  const station = { id: 'osm:node:1', name: 'Shell', brand: 'Shell', alongMi: 123.4 }

  it('is deterministic for the same station', () => {
    expect(simulatePrice(station, 'regular', 'credit')).toBe(
      simulatePrice(station, 'regular', 'credit'),
    )
  })

  it('keeps prices in a plausible range and applies grade/basis shifts', () => {
    const regular = simulatePrice(station, 'regular', 'credit')
    expect(regular).toBeGreaterThan(2.4)
    expect(regular).toBeLessThan(6)
    expect(simulatePrice(station, 'premium', 'credit')).toBeGreaterThan(regular)
    expect(simulatePrice(station, 'regular', 'cash')).toBeLessThan(regular)
    expect(Math.round(regular * 1000) / 1000).toBe(regular)
  })

  it('reflects brand positioning', () => {
    const costco = simulatePrice(
      { id: 'osm:node:1', name: 'Costco Gas', brand: 'Costco', alongMi: 123.4 },
      'regular',
      'credit',
    )
    const shell = simulatePrice(station, 'regular', 'credit')
    expect(costco).toBeLessThan(shell)
  })
})

describe('scrappa parser', () => {
  const sample = {
    success: true,
    data: {
      countryCode: 'US',
      displayName: '85396',
      stations: {
        count: 3,
        cursor: { next: null },
        results: [
          {
            id: 205033,
            name: 'Sunoco',
            lat: 33.45,
            lng: -112.07,
            brands: [{ name: 'Shell', brandId: 122 }],
            currency: 'USD',
            priceUnit: 'dollars_per_gallon',
            prices: [
              { fuelProduct: 'regular', price: 4.15, postedTime: '2026-11-16T22:08:51.514Z', cash: { price: 4.05, postedTime: '2026-11-16T20:00:00.000Z' } },
              { fuelProduct: 'premium', price: 4.85, postedTime: '2026-11-16T22:08:51.514Z' },
            ],
          },
          {
            id: 205034,
            name: 'Maple Gas',
            latitude: 33.5,
            longitude: -112.1,
            currency: 'CAD',
            priceUnit: 'cents_per_litre',
            prices: [{ fuelProduct: 'regular', price: 1.55 }],
          },
          {
            id: 205035,
            name: 'No Coords',
            prices: [{ fuelProduct: 'regular_gas', price: 3.99 }],
          },
        ],
      },
    },
    meta: { billable: true },
  }

  it('extracts matching fuel prices and skips metric entries', () => {
    const credit = parseScrappaStations(sample, { grade: 'regular', basis: 'credit' })
    expect(credit).toHaveLength(2)
    expect(credit[0]).toMatchObject({ id: '205033', name: 'Sunoco', brand: 'Shell', price: 4.15 })
    expect(credit[0].lat).toBe(33.45)
    expect(credit[0].postedAt).toBe('2026-11-16T22:08:51.514Z')
    expect(credit[1].name).toBe('No Coords')
    expect(credit[1].lat).toBeUndefined()
  })

  it('uses cash price for the cash basis', () => {
    const cash = parseScrappaStations(sample, { grade: 'regular', basis: 'cash' })
    expect(cash[0].price).toBe(4.05)
    expect(cash[0].postedAt).toBe('2026-11-16T20:00:00.000Z')
  })

  it('returns nothing for an unsupported grade or error payload', () => {
    expect(parseScrappaStations(sample, { grade: 'diesel', basis: 'credit' })).toHaveLength(0)
    expect(parseScrappaStations({ success: false, error: 'nope' }, { grade: 'regular', basis: 'credit' })).toHaveLength(0)
  })

  it('matches results to stations by proximity one-to-one', () => {
    const stations: Station[] = [
      { id: 'a', name: 'A', lat: 33.4501, lng: -112.0701, alongMi: 10, offsetMi: 0.1, detourMi: 0.2 },
      { id: 'b', name: 'B', lat: 33.6, lng: -112.2, alongMi: 30, offsetMi: 0.1, detourMi: 0.2 },
      { id: 'c', name: 'C', lat: 33.4502, lng: -112.0702, alongMi: 11, offsetMi: 0.1, detourMi: 0.2 },
    ]
    const results = parseScrappaStations(sample, { grade: 'regular', basis: 'credit' })
    const matches = matchScrappaToStations(results, stations)
    expect(Object.keys(matches)).toEqual(['a'])
    expect(matches.a.price).toBe(4.15)
  })

  it('requires an api key before calling the network', async () => {
    await expect(
      fetchScrappaStationsNear('  ', 33, -112, { grade: 'regular', basis: 'credit' }),
    ).rejects.toThrow(/API key/i)
  })
})

describe('bundled demo trip', () => {
  const demo = createDemoTrip()

  it('has a complete route and waypoints', () => {
    expect(demo.waypoints).toHaveLength(5)
    expect(demo.route.source).toBe('demo')
    expect(demo.route.points.length).toBeGreaterThan(100)
    expect(demo.route.distanceMi).toBeGreaterThan(1100)
    expect(demo.route.distanceMi).toBeLessThan(1300)
    const cum = cumulativeDistances(demo.route.points)
    expect(cum[cum.length - 1]).toBeCloseTo(demo.route.distanceMi, 0)
  })

  it('ships stations inside the default corridor, sorted by mile', () => {
    expect(demo.stations.length).toBeGreaterThan(100)
    for (let i = 0; i < demo.stations.length; i++) {
      const s = demo.stations[i]
      expect(s.offsetMi).toBeLessThanOrEqual(0.52)
      expect(s.alongMi).toBeGreaterThan(0)
      expect(s.alongMi).toBeLessThan(demo.route.distanceMi)
      expect(s.detourMi).toBeCloseTo(s.offsetMi * 2, 1)
      if (i > 0) expect(s.alongMi).toBeGreaterThanOrEqual(demo.stations[i - 1].alongMi)
    }
  })
})
