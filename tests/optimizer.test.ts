import { describe, expect, it } from 'vitest'
import { optimizeTrip } from '@/core/optimizer'
import type {
  FuelPlan,
  OptimizerSettings,
  PricedStation,
  VehicleProfile,
} from '@/core/types'

function station(
  id: string,
  alongMi: number,
  price: number,
  detourMi = 0,
): PricedStation {
  return {
    id,
    name: `Station ${id}`,
    lat: 0,
    lng: 0,
    alongMi,
    offsetMi: detourMi / 2,
    detourMi,
    price,
    priceSource: 'reported',
  }
}

const settings: OptimizerSettings = {
  corridorMi: 0.5,
  stopTolerancePct: 25,
  minExtraStops: 1,
}

// Simple test vehicle: 12 gal tank, 20 MPG, no reserve => 240 mi range.
const car: VehicleProfile = {
  name: 'Test car',
  tankGal: 12,
  reserveGal: 0,
  baseMpg: 20,
  loadAdjustPct: 0,
  fuelGrade: 'regular',
  priceBasis: 'credit',
  startFuelGal: 12,
  endAboveReserveGal: 0,
}

function simulate(plan: FuelPlan, stations: PricedStation[], distanceMi: number, mpg: number) {
  let fuel = 12
  let pos = 0
  let maxDeficit = 0
  for (const stop of plan.stops) {
    const st = stations.find((s) => s.id === stop.stationId)!
    fuel -= (st.alongMi - pos) / mpg
    maxDeficit = Math.min(maxDeficit, fuel)
    expect(stop.buyGal).toBeGreaterThanOrEqual(0)
    fuel += stop.buyGal
    expect(fuel).toBeLessThanOrEqual(12 + 1e-6)
    fuel -= st.detourMi / mpg
    maxDeficit = Math.min(maxDeficit, fuel)
    pos = st.alongMi
  }
  fuel -= (distanceMi - pos) / mpg
  maxDeficit = Math.min(maxDeficit, fuel)
  return { finalFuel: fuel, maxDeficit }
}

describe('optimizer', () => {
  it('returns a zero-stop plan when the starting tank covers the trip', () => {
    const res = optimizeTrip({
      distanceMi: 200,
      vehicle: car,
      settings,
      stations: [],
    })
    expect(res.minStops).toBe(0)
    expect(res.maxStops).toBe(0)
    expect(res.constrained.feasible).toBe(true)
    expect(res.constrained.stopCount).toBe(0)
    expect(res.constrained.totalCost).toBe(0)
    expect(res.naive?.feasible).toBe(true)
    expect(res.naive?.stopCount).toBe(0)
  })

  it('finds the known optimum on a 600 mile trip', () => {
    const stations = [
      station('A', 100, 4.0),
      station('B', 200, 2.0),
      station('C', 320, 4.5),
      station('D', 420, 2.2),
      station('E', 540, 5.0),
    ]
    const res = optimizeTrip({ distanceMi: 600, vehicle: car, settings, stations })
    expect(res.minStops).toBe(2)
    expect(res.maxStops).toBe(3)

    const plan = res.constrained
    expect(plan.feasible).toBe(true)
    expect(plan.stopCount).toBe(2)
    expect(plan.stops.map((s) => s.stationId)).toEqual(['B', 'D'])
    // 10 gal @ $2.00 at B, 8 gal @ $2.20 at D.
    expect(plan.totalCost).toBeCloseTo(37.6, 1)
    expect(plan.totalGallons).toBeCloseTo(18, 1)
    expect(res.cheapest?.totalCost).toBeCloseTo(37.6, 1)

    // Naive fills up at B and D: 10 gal @ $2 + 11 gal @ $2.20.
    expect(res.naive?.feasible).toBe(true)
    expect(res.naive?.totalCost).toBeCloseTo(44.2, 1)
    expect(plan.totalCost).toBeLessThan((res.naive?.totalCost ?? 0) - 1)

    const sim = simulate(plan, stations, 600, 20)
    expect(sim.maxDeficit).toBeGreaterThan(-0.05)
    expect(sim.finalFuel).toBeGreaterThanOrEqual(-0.02)
  })

  it('counts detour fuel when choosing a cheaper station', () => {
    const stations = [
      station('A', 200, 4.0, 0),
      station('B', 200.5, 3.95, 20),
    ]
    const res = optimizeTrip({ distanceMi: 300, vehicle: car, settings, stations })
    expect(res.constrained.feasible).toBe(true)
    expect(res.constrained.stopCount).toBe(1)
    expect(res.constrained.stops[0].stationId).toBe('A')
  })

  it('picks the off-route station when it is cheap enough', () => {
    const stations = [
      station('A', 200, 4.0, 0),
      station('B', 200.5, 2.5, 20),
    ]
    const res = optimizeTrip({ distanceMi: 300, vehicle: car, settings, stations })
    expect(res.constrained.feasible).toBe(true)
    expect(res.constrained.stops[0].stationId).toBe('B')
  })

  it('reports infeasible when there is a gap larger than full-tank range', () => {
    const stations = [station('A', 100, 3.0), station('B', 200, 3.0)]
    const res = optimizeTrip({ distanceMi: 600, vehicle: car, settings, stations })
    expect(res.constrained.feasible).toBe(false)
    expect(res.constrained.reason).toMatch(/gap/i)
    expect(res.naive?.feasible).toBe(false)
  })

  it('reports infeasible with no stations on a trip longer than range', () => {
    const res = optimizeTrip({ distanceMi: 500, vehicle: car, settings, stations: [] })
    expect(res.constrained.feasible).toBe(false)
    expect(res.constrained.reason).toMatch(/gap/i)
  })

  it('limits stops to K_max and keeps the stop count honest', () => {
    const stations = [
      station('S1', 60, 1.0),
      station('S2', 120, 5.0),
      station('S3', 180, 1.0),
      station('S4', 240, 5.0),
      station('S5', 300, 1.0),
      station('S6', 360, 5.0),
      station('S7', 420, 1.0),
      station('S8', 480, 5.0),
      station('S9', 540, 1.0),
    ]
    const res = optimizeTrip({ distanceMi: 600, vehicle: car, settings, stations })
    expect(res.constrained.feasible).toBe(true)
    expect(res.constrained.stopCount).toBeLessThanOrEqual(res.maxStops)
    expect(res.constrained.stopCount).toBeLessThanOrEqual(3)
    expect(res.constrained.totalCost).toBeCloseTo(18, 1)
    expect(res.constrained.totalCost).toBeLessThanOrEqual(res.naive?.totalCost ?? Infinity)
    expect(res.constrained.totalGallons).toBeCloseTo(18, 1)
    const sim = simulate(res.constrained, stations, 600, 20)
    expect(sim.maxDeficit).toBeGreaterThan(-0.05)
  })

  it('runs the surplus-trip scenario with the loaded RAV4 defaults', () => {
    const stations: PricedStation[] = []
    for (let mi = 100; mi < 1200; mi += 100) {
      stations.push(station(`R${mi}`, mi, 3.0 + (mi % 300 === 0 ? -0.5 : 0.4)))
    }
    const res = optimizeTrip({
      distanceMi: 1200,
      vehicle: {
        name: '2025 RAV4 Hybrid',
        tankGal: 14.5,
        reserveGal: 1,
        baseMpg: 38,
        loadAdjustPct: -10,
        fuelGrade: 'regular',
        priceBasis: 'credit',
        startFuelGal: 14.5,
        endAboveReserveGal: 0,
      },
      settings,
      stations,
    })
    expect(res.constrained.feasible).toBe(true)
    expect(res.constrained.stopCount).toBeLessThanOrEqual(res.maxStops)
    expect(res.maxStops).toBe(3)
    expect(res.constrained.totalCost).toBeGreaterThan(0)
    expect(res.cheapest?.feasible).toBe(true)
    if (res.cheapest?.feasible) {
      expect(res.constrained.totalCost).toBeGreaterThanOrEqual(
        res.cheapest.totalCost - 0.05,
      )
    }
    expect(res.warnings.some((w) => /full stop budget/i.test(w)) || res.constrained.stopCount <= res.maxStops).toBe(true)
  })

  it('marks simulated prices with a warning', () => {
    const stations = [{ ...station('A', 100, 3.0), priceSource: 'demo' as const }]
    const res = optimizeTrip({ distanceMi: 150, vehicle: car, settings, stations })
    expect(res.warnings.some((w) => /simulated/i.test(w))).toBe(true)
  })
})
