import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  DEFAULT_SETTINGS,
  DEFAULT_VEHICLE,
  parseImportedPayload,
  parsePersistedState,
  sanitizeManualPrices,
  sanitizeSettings,
  sanitizeVehicle,
  sanitizeWaypoints,
  useTripStore,
} from '@/stores/trip'

describe('trip store sanitizers and import', () => {
  it('clamps vehicle fields and fills defaults', () => {
    expect(sanitizeVehicle(undefined)).toEqual(DEFAULT_VEHICLE)
    const v = sanitizeVehicle({
      tankGal: 20,
      reserveGal: 999,
      baseMpg: -5,
      loadAdjustPct: 200,
      startFuelGal: 50,
      endAboveReserveGal: -2,
      fuelGrade: 'rocket fuel',
      priceBasis: 'bitcoin',
      name: '  My car  ',
    })
    expect(v.tankGal).toBe(20)
    expect(v.reserveGal).toBe(20)
    expect(v.baseMpg).toBe(1)
    expect(v.loadAdjustPct).toBe(40)
    expect(v.startFuelGal).toBe(20)
    expect(v.endAboveReserveGal).toBe(0)
    expect(v.fuelGrade).toBe('regular')
    expect(v.priceBasis).toBe('credit')
    expect(v.name).toBe('My car')
  })

  it('sanitizes settings and manual prices', () => {
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS)
    const s = sanitizeSettings({ corridorMi: 9, stopTolerancePct: -3, minExtraStops: 100 })
    expect(s.corridorMi).toBe(5)
    expect(s.stopTolerancePct).toBe(0)
    expect(s.minExtraStops).toBe(10)
    expect(sanitizeManualPrices({ a: 3.4999, b: 0, c: 'x', d: 99 })).toEqual({
      a: 3.5,
      d: 20,
    })
  })

  it('validates waypoint lists', () => {
    expect(sanitizeWaypoints([{ lat: 1, lng: 2 }])).toBeNull()
    expect(sanitizeWaypoints('nope')).toBeNull()
    const ok = sanitizeWaypoints([
      { label: 'A', lat: 32.7, lng: -96.8 },
      { label: 'B', lat: 35.2, lng: -101.8 },
    ])
    expect(ok).toHaveLength(2)
    expect(ok?.[0].id).toBeTruthy()
  })

  it('imports a valid export and ignores API keys inside the payload', () => {
    const imported = parseImportedPayload(
      JSON.stringify({
        app: 'trip-optimizer',
        apiKey: 'should-not-be-imported',
        waypoints: [
          { id: 'a', label: 'Start', lat: 32.7, lng: -96.8 },
          { id: 'b', label: 'End', lat: 35.2, lng: -101.8 },
        ],
        vehicle: { tankGal: 15, baseMpg: 30 },
        settings: { corridorMi: 0.25 },
        manualPrices: { 'osm:node:1': 2.999 },
      }),
    )
    expect(imported.waypoints.map((w) => w.label)).toEqual(['Start', 'End'])
    expect(imported.vehicle.tankGal).toBe(15)
    expect(imported.vehicle.baseMpg).toBe(30)
    expect(imported.settings.corridorMi).toBe(0.25)
    expect(imported.settings.stopTolerancePct).toBe(25)
    expect(imported.manualPrices).toEqual({ 'osm:node:1': 2.999 })
    expect('apiKey' in imported).toBe(false)
  })

  it('rejects bad import payloads', () => {
    expect(() => parseImportedPayload('not json')).toThrow(/JSON/i)
    expect(() => parseImportedPayload(JSON.stringify({ waypoints: [] }))).toThrow(/waypoints/i)
    expect(() => parseImportedPayload(JSON.stringify({ app: 'other', waypoints: [] }))).toThrow(/not exported/i)
  })

  it('tolerates invalid persisted state', () => {
    expect(parsePersistedState('{bad')).toBeNull()
    expect(parsePersistedState('[]')).toBeNull()
    expect(parsePersistedState('{"tripMode":"custom"}')).toEqual({ tripMode: 'custom' })
  })
})

describe('trip store behavior with the demo trip', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('loads the demo trip with priced stations and a feasible plan', () => {
    const store = useTripStore()
    store.applyDemo()
    expect(store.tripMode).toBe('demo')
    expect(store.waypoints).toHaveLength(5)
    expect(store.corridorStations.length).toBeGreaterThan(100)
    expect(store.priceCounts.demo).toBe(store.pricedStations.length)
    const plan = store.planResult
    expect(plan).not.toBeNull()
    expect(plan?.constrained.feasible).toBe(true)
    expect(plan?.maxStops).toBe(3)
    expect(plan?.constrained.stopCount).toBeLessThanOrEqual(3)
    expect(plan?.constrained.totalCost).toBeGreaterThan(0)
    expect(plan?.warnings.some((w) => /simulated/i.test(w))).toBe(true)
    expect(store.effectiveMpgValue).toBeCloseTo(34.2, 5)
  })

  it('applies manual overrides and clears them', () => {
    const store = useTripStore()
    store.applyDemo()
    const target = store.pricedStations[0]
    expect(target.priceSource).toBe('demo')
    store.setManualPrice(target.id, 1.9999)
    const updated = store.pricedStations.find((s) => s.id === target.id)
    expect(updated?.price).toBe(2)
    expect(updated?.priceSource).toBe('manual')
    expect(store.priceCounts.manual).toBe(1)
    store.setManualPrice(target.id, null)
    expect(store.manualPrices[target.id]).toBeUndefined()
    expect(store.priceCounts.manual).toBe(0)
  })

  it('narrows the corridor without refetching', () => {
    const store = useTripStore()
    store.applyDemo()
    const wide = store.corridorStations.length
    store.setSettings({ corridorMi: 0.25 })
    const narrow = store.corridorStations.length
    expect(narrow).toBeLessThan(wide)
    expect(narrow).toBeGreaterThan(0)
    const plan = store.planResult
    expect(plan?.constrained.feasible).toBe(true)
  })

  it('adjusts the stop limit when the tolerance changes', () => {
    const store = useTripStore()
    store.applyDemo()
    store.setSettings({ stopTolerancePct: 100 })
    expect(store.planResult?.maxStops).toBe(4)
    store.setSettings({ stopTolerancePct: 25, minExtraStops: 0 })
    expect(store.planResult?.maxStops).toBe(2)
  })

  it('exports a shareable payload without API keys', () => {
    const store = useTripStore()
    store.applyDemo()
    store.setApiKey('super-secret-key')
    store.setManualPrice('osm:node:1', 3.333)
    const text = store.exportData()
    expect(text).not.toContain('super-secret-key')
    expect(text).not.toContain('apiKey')
    const parsed = JSON.parse(text) as Record<string, unknown>
    expect(parsed.app).toBe('trip-optimizer')
    expect(Array.isArray(parsed.waypoints)).toBe(true)
    expect(parsed.manualPrices).toEqual({ 'osm:node:1': 3.333 })
    const roundTrip = parseImportedPayload(text)
    expect(roundTrip.waypoints).toHaveLength(5)
    expect(roundTrip.vehicle).toEqual(DEFAULT_VEHICLE)
  })

  it('changes effective MPG when the vehicle profile changes', () => {
    const store = useTripStore()
    store.applyDemo()
    store.setVehicle({ loadAdjustPct: 0, baseMpg: 40 })
    expect(store.effectiveMpgValue).toBe(40)
    const before = store.planResult?.constrained.totalCost ?? 0
    expect(before).toBeGreaterThan(0)
    store.setVehicle({ fuelGrade: 'premium' })
    expect(store.vehicle.fuelGrade).toBe('premium')
    expect(store.priceCounts.demo).toBe(store.pricedStations.length)
    expect(store.livePrices).toEqual({})
    store.resetVehicleDefaults()
    expect(store.vehicle).toEqual(DEFAULT_VEHICLE)
    expect(store.settings).toEqual(DEFAULT_SETTINGS)
  })
})
