import { describe, expect, it } from 'vitest'
import { computeMaxStops, computeMinStops, effectiveMpg } from '@/core/fuel'
import type { VehicleProfile } from '@/core/types'

export const rav4: VehicleProfile = {
  name: '2025 RAV4 Hybrid (loaded)',
  tankGal: 14.5,
  reserveGal: 1,
  baseMpg: 38,
  loadAdjustPct: -10,
  fuelGrade: 'regular',
  priceBasis: 'credit',
  startFuelGal: 14.5,
  endAboveReserveGal: 0,
}

describe('fuel math', () => {
  it('applies the load adjustment to MPG', () => {
    expect(effectiveMpg(rav4)).toBeCloseTo(34.2, 6)
  })

  it('computes minimum stops for the loaded RAV4 on a 1000 mile trip', () => {
    // 1000 / 34.2 = 29.24 gal; 13.5 usable at start; 15.74 remaining; 13.5 per stop.
    expect(computeMinStops(rav4, 1000)).toBe(2)
  })

  it('needs no stops when the trip fits in the starting tank', () => {
    expect(computeMinStops(rav4, 100)).toBe(0)
    expect(computeMinStops(rav4, 460)).toBe(0)
    expect(computeMinStops(rav4, 470)).toBe(1)
  })

  it('treats fuel below reserve as unusable', () => {
    const low = { ...rav4, startFuelGal: 0.5 }
    expect(computeMinStops(low, 100)).toBe(1)
  })

  it('applies the stop formula: N_min + max(1, floor(25% * N_min))', () => {
    const settings = { stopTolerancePct: 25, minExtraStops: 1 }
    expect(computeMaxStops(0, settings)).toBe(0)
    expect(computeMaxStops(1, settings)).toBe(2)
    expect(computeMaxStops(2, settings)).toBe(3)
    expect(computeMaxStops(3, settings)).toBe(4)
    expect(computeMaxStops(4, settings)).toBe(5)
    expect(computeMaxStops(5, settings)).toBe(6)
    expect(computeMaxStops(8, settings)).toBe(10)
    expect(computeMaxStops(10, settings)).toBe(12)
  })

  it('is unusable with zero usable capacity', () => {
    expect(computeMinStops({ ...rav4, reserveGal: 14.5 }, 100)).toBe(Infinity)
  })
})
