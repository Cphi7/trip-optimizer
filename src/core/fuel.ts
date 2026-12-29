import type { OptimizerSettings, VehicleProfile } from './types'

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function effectiveMpg(
  vehicle: Pick<VehicleProfile, 'baseMpg' | 'loadAdjustPct'>,
): number {
  return vehicle.baseMpg * (1 + vehicle.loadAdjustPct / 100)
}

export function usableCapacity(
  vehicle: Pick<VehicleProfile, 'tankGal' | 'reserveGal'>,
): number {
  return Math.max(0, vehicle.tankGal - vehicle.reserveGal)
}

export function startUsableFuel(
  vehicle: Pick<VehicleProfile, 'tankGal' | 'reserveGal' | 'startFuelGal'>,
): number {
  return clamp(
    vehicle.startFuelGal - vehicle.reserveGal,
    0,
    usableCapacity(vehicle),
  )
}

/**
 * Fewest fuel stops physically required with ideal station availability.
 * Uses the full usable tank at each stop; detours are ignored in this baseline.
 */
export function computeMinStops(
  vehicle: VehicleProfile,
  distanceMi: number,
): number {
  const mpg = effectiveMpg(vehicle)
  const capacity = usableCapacity(vehicle)
  if (mpg <= 0 || capacity <= 0 || !Number.isFinite(distanceMi)) return Infinity
  if (distanceMi <= 0) return 0

  const needed = distanceMi / mpg + Math.max(0, vehicle.endAboveReserveGal)
  const remaining = needed - startUsableFuel(vehicle)
  if (remaining <= 1e-9) return 0
  return Math.ceil(remaining / capacity - 1e-9)
}

/** Hard ceiling on stops: N_min + max(minExtra, floor(tolerance% x N_min)). */
export function computeMaxStops(
  minStops: number,
  settings: Pick<OptimizerSettings, 'stopTolerancePct' | 'minExtraStops'>,
): number {
  if (!Number.isFinite(minStops)) return 0
  if (minStops <= 0) return 0
  const tolerance = Math.max(0, settings.stopTolerancePct)
  const minExtra = Math.max(0, Math.floor(settings.minExtraStops))
  const extra = Math.max(minExtra, Math.floor((minStops * tolerance) / 100 + 1e-9))
  return minStops + extra
}
