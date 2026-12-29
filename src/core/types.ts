export type FuelGrade = 'regular' | 'midgrade' | 'premium' | 'diesel'
export type PriceBasis = 'credit' | 'cash'
export type PriceSource = 'demo' | 'manual' | 'reported' | 'estimated'

export interface LatLng {
  lat: number
  lng: number
}

export interface Waypoint extends LatLng {
  id: string
  label: string
}

export interface VehicleProfile {
  name: string
  tankGal: number
  reserveGal: number
  /** Highway MPG unloaded (used as the base for a road trip). */
  baseMpg: number
  /** Percent adjustment for load; -10 means 10% lower MPG. */
  loadAdjustPct: number
  fuelGrade: FuelGrade
  priceBasis: PriceBasis
  /** Actual fuel in the tank at departure, including reserve (gallons). */
  startFuelGal: number
  /** Usable gallons above reserve required when arriving at the destination. */
  endAboveReserveGal: number
}

export interface OptimizerSettings {
  corridorMi: number
  stopTolerancePct: number
  minExtraStops: number
}

export interface RouteData {
  points: LatLng[]
  distanceMi: number
  durationMin: number
  source: 'osrm' | 'demo'
}

export interface Station {
  id: string
  name: string
  brand?: string
  address?: string
  lat: number
  lng: number
  /** Distance along the route to the nearest point (miles). */
  alongMi: number
  /** Perpendicular distance from the route (miles). */
  offsetMi: number
  /** Estimated round-trip detour distance (2 x offset, miles). */
  detourMi: number
  price?: number
  priceSource?: PriceSource
  pricePostedAt?: string
}

export interface PricedStation extends Station {
  price: number
  priceSource: PriceSource
}

export interface PlannedStop {
  stationId: string
  stationName: string
  alongMi: number
  detourMi: number
  price: number
  priceSource?: PriceSource
  pricePostedAt?: string
  buyGal: number
  arriveFuelGal: number
  departFuelGal: number
  cost: number
}

export interface FuelPlan {
  kind: 'constrained' | 'cheapest' | 'naive'
  label: string
  feasible: boolean
  reason?: string
  stops: PlannedStop[]
  stopCount: number
  totalCost: number
  totalGallons: number
  finalFuelGal: number
  detourMi: number
  detourGal: number
  detourCostEstimate: number
}

export interface PlanResult {
  minStops: number
  maxStops: number
  effectiveMpg: number
  usableCapacityGal: number
  startFuelUsableGal: number
  routeDistanceMi: number
  constrained: FuelPlan
  cheapest: FuelPlan | null
  naive: FuelPlan | null
  warnings: string[]
}
