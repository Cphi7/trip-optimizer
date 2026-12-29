import {
  computeMaxStops,
  computeMinStops,
  effectiveMpg,
  startUsableFuel,
  usableCapacity,
} from './fuel'
import type {
  FuelPlan,
  OptimizerSettings,
  PlannedStop,
  PlanResult,
  PricedStation,
  VehicleProfile,
} from './types'

const GRID_GAL = 0.01
const EPS = 1e-9
const MAX_PROBLEM_STATES = 40_000_000

export interface OptimizeInput {
  distanceMi: number
  vehicle: VehicleProfile
  settings: OptimizerSettings
  stations: PricedStation[]
}

function emptyPlan(
  kind: FuelPlan['kind'],
  label: string,
  feasible: boolean,
  reason?: string,
): FuelPlan {
  return {
    kind,
    label,
    feasible,
    reason,
    stops: [],
    stopCount: 0,
    totalCost: 0,
    totalGallons: 0,
    finalFuelGal: 0,
    detourMi: 0,
    detourGal: 0,
    detourCostEstimate: 0,
  }
}

function validCandidates(
  stations: PricedStation[],
  distanceMi: number,
): PricedStation[] {
  return stations
    .filter(
      (s) =>
        Number.isFinite(s.alongMi) &&
        s.alongMi > 1e-6 &&
        s.alongMi < distanceMi - 1e-6 &&
        Number.isFinite(s.price) &&
        s.price > 0,
    )
    .sort((a, b) => a.alongMi - b.alongMi || a.id.localeCompare(b.id))
}

function nodeLabel(pos: number[], index: number, totalNodes: number): string {
  if (index === 0) return 'the start'
  if (index === totalNodes - 1) return 'the destination'
  return `mile ${pos[index].toFixed(0)}`
}

function findGap(
  pos: number[],
  maxRangeMi: number,
): { legMi: number; message: string } | null {
  for (let i = 0; i < pos.length - 1; i++) {
    const legMi = pos[i + 1] - pos[i]
    if (legMi > maxRangeMi + 1e-6) {
      return {
        legMi,
        message: `No priced station between ${nodeLabel(pos, i, pos.length)} and ${nodeLabel(pos, i + 1, pos.length)} (gap ${legMi.toFixed(0)} mi; full-tank range is ${maxRangeMi.toFixed(0)} mi).`,
      }
    }
  }
  return null
}

interface SolvedBase {
  effMpg: number
  r: number
  U: number
  startU: number
  endReq: number
  candidates: PricedStation[]
}

function prepareBase(
  candidates: PricedStation[],
  distanceMi: number,
  vehicle: VehicleProfile,
  kind: FuelPlan['kind'],
  label: string,
): { base?: SolvedBase; failure?: FuelPlan } {
  const mpg = effectiveMpg(vehicle)
  const U = usableCapacity(vehicle)
  if (!(mpg > 0) || !(U > 0)) {
    return {
      failure: emptyPlan(
        kind,
        label,
        false,
        'Vehicle settings leave no usable fuel capacity or range.',
      ),
    }
  }
  if (!(distanceMi > 0)) {
    return {
      base: {
        effMpg: mpg,
        r: 1 / mpg,
        U,
        startU: startUsableFuel(vehicle),
        endReq: Math.max(0, vehicle.endAboveReserveGal),
        candidates: [],
      },
    }
  }
  const endReq = Math.max(0, vehicle.endAboveReserveGal)
  if (endReq > U + EPS) {
    return {
      failure: emptyPlan(
        kind,
        label,
        false,
        'Required arrival fuel exceeds the usable tank capacity (tank minus reserve).',
      ),
    }
  }
  const base: SolvedBase = {
    effMpg: mpg,
    r: 1 / mpg,
    U,
    startU: startUsableFuel(vehicle),
    endReq,
    candidates: validCandidates(candidates, distanceMi),
  }
  return { base }
}

function finishTotals(
  stops: PlannedStop[],
  r: number,
  finalFuelGal: number,
  kind: FuelPlan['kind'],
  label: string,
): FuelPlan {
  let totalGallons = 0
  let totalCost = 0
  let detourMi = 0
  let detourGal = 0
  let detourCostEstimate = 0
  for (const s of stops) {
    totalGallons += s.buyGal
    totalCost += s.cost
    detourMi += s.detourMi
    detourGal += s.detourMi * r
    detourCostEstimate += s.detourMi * r * s.price
  }
  return {
    kind,
    label,
    feasible: true,
    stops,
    stopCount: stops.length,
    totalCost,
    totalGallons,
    finalFuelGal: Math.max(0, finalFuelGal),
    detourMi,
    detourGal,
    detourCostEstimate,
  }
}

/**
 * Fuel-stop DP on a 0.01 gal grid.
 *
 * State: arrival at node (start, station, destination) with k stops used and a
 * discrete usable-fuel level. At each station you either skip or buy to a
 * higher level (one stop) and pay for the difference. The buy transition is
 * optimized with a running minimum, giving O(n * K * M) time.
 */
function solveGridPlan(
  candidatesIn: PricedStation[],
  distanceMi: number,
  vehicle: VehicleProfile,
  maxStops: number,
  kind: FuelPlan['kind'],
  label: string,
): FuelPlan {
  const prepared = prepareBase(candidatesIn, distanceMi, vehicle, kind, label)
  if (prepared.failure) return prepared.failure
  const base = prepared.base!
  const { effMpg, r, U, startU, endReq } = base
  const candidates = base.candidates
  const n = candidates.length

  if (distanceMi <= 0) return emptyPlan(kind, label, true)

  const pos: number[] = [0]
  const det: number[] = [0]
  for (const c of candidates) {
    pos.push(c.alongMi)
    det.push(Math.max(0, c.detourMi))
  }
  pos.push(distanceMi)

  const gap = findGap(pos, effMpg * U)
  if (gap) return emptyPlan(kind, label, false, gap.message + ' Add stops or widen the corridor.')

  const K = Math.max(0, Math.min(Math.floor(maxStops), n))
  const needed = distanceMi * r + endReq
  const maxAvailable = startU + K * U
  if (needed > maxAvailable + 1e-6) {
    const requiredStops = Math.max(
      0,
      Math.ceil((needed - startU) / U - 1e-9),
    )
    return emptyPlan(
      kind,
      label,
      false,
      `This trip needs at least ${requiredStops} stop${requiredStops === 1 ? '' : 's'} of fuel; the stop limit for this solve is ${K}.`,
    )
  }

  const M = Math.floor(U / GRID_GAL + 1e-9)
  if (M < 1) {
    return emptyPlan(kind, label, false, 'Usable tank capacity is too small for the optimizer grid.')
  }
  const E = Math.min(M, Math.ceil(endReq / GRID_GAL - 1e-9))
  const l0 = Math.min(M, Math.floor(startU / GRID_GAL + 1e-9))
  const L = M + 1
  const size = (K + 1) * L
  if (size > MAX_PROBLEM_STATES) {
    return emptyPlan(
      kind,
      label,
      false,
      'Too many stations/stops for the optimizer. Narrow the corridor or reduce stations.',
    )
  }

  let cur = new Float64Array(size).fill(Infinity)
  cur[l0] = 0

  const prevParents: Uint16Array[] = []
  const auxParents: Uint16Array[] = []

  for (let i = 0; i <= n; i++) {
    const next = new Float64Array(size).fill(Infinity)
    const nextPrev = new Uint16Array(size).fill(0xffff)
    const nextAux = new Uint16Array(size)

    const legBaseGal = (pos[i + 1] - pos[i]) * r
    const consSkip = Math.max(0, Math.round(legBaseGal / GRID_GAL))
    const detourGal = i >= 1 ? (det[i] ?? 0) * r : 0
    const consStop = Math.max(0, Math.round((legBaseGal + detourGal) / GRID_GAL))

    for (let k = 0; k <= K; k++) {
      const off = k * L
      for (let l = consSkip; l <= M; l++) {
        const cost = cur[off + l]
        if (cost === Infinity) continue
        const idxNext = off + (l - consSkip)
        if (cost < next[idxNext]) {
          next[idxNext] = cost
          nextPrev[idxNext] = l
        }
      }
    }

    if (i >= 1 && K >= 1) {
      const price = candidates[i - 1].price
      for (let k = 0; k < K; k++) {
        const offCur = k * L
        const offNext = (k + 1) * L
        let bestVal = Infinity
        let bestL = -1
        for (let d = 1; d <= M; d++) {
          const l = d - 1
          const cPrev = cur[offCur + l]
          if (cPrev !== Infinity) {
            const val = cPrev - l * GRID_GAL * price
            if (val < bestVal) {
              bestVal = val
              bestL = l
            }
          }
          if (bestL < 0) continue
          const arr = d - consStop
          if (arr < 0) continue
          const total = bestVal + d * GRID_GAL * price
          const idxNext = offNext + arr
          if (total < next[idxNext]) {
            next[idxNext] = total
            nextPrev[idxNext] = bestL | 0x8000
            nextAux[idxNext] = d
          }
        }
      }
    }

    prevParents.push(nextPrev)
    auxParents.push(nextAux)
    cur = next
  }

  let bestCost = Infinity
  let bestK = -1
  let bestLevel = -1
  for (let k = 0; k <= K; k++) {
    const off = k * L
    for (let l = E; l <= M; l++) {
      const c = cur[off + l]
      if (c < bestCost - 1e-9) {
        bestCost = c
        bestK = k
        bestLevel = l
      }
    }
  }
  if (bestK < 0) {
    return emptyPlan(
      kind,
      label,
      false,
      `No feasible fueling plan exists within the stop limit (${K}).`,
    )
  }

  const stops: PlannedStop[] = []
  let node = n + 1
  let k = bestK
  let lvl = bestLevel
  while (node > 0) {
    const idx = k * L + lvl
    const code = prevParents[node - 1][idx]
    if (code === 0xffff) break
    const bought = (code & 0x8000) !== 0
    const prevLvl = code & 0x7fff
    if (bought) {
      const dep = auxParents[node - 1][idx]
      const station = candidates[node - 2]
      const buyGal = (dep - prevLvl) * GRID_GAL
      stops.push({
        stationId: station.id,
        stationName: station.name,
        alongMi: station.alongMi,
        detourMi: station.detourMi,
        price: station.price,
        priceSource: station.priceSource,
        pricePostedAt: station.pricePostedAt,
        buyGal,
        arriveFuelGal: prevLvl * GRID_GAL,
        departFuelGal: dep * GRID_GAL,
        cost: buyGal * station.price,
      })
      node -= 1
      k -= 1
      lvl = prevLvl
    } else {
      node -= 1
      lvl = prevLvl
    }
  }
  stops.reverse()

  return finishTotals(stops, r, bestLevel * GRID_GAL, kind, label)
}

/**
 * Simple full-tank strategy: whenever the destination is not reachable, drive
 * to the farthest reachable station and fill the tank. Used as the comparison
 * baseline.
 */
function solveNaive(
  candidatesIn: PricedStation[],
  distanceMi: number,
  vehicle: VehicleProfile,
): FuelPlan {
  const kind: FuelPlan['kind'] = 'naive'
  const label = 'Full-tank plan'
  const prepared = prepareBase(candidatesIn, distanceMi, vehicle, kind, label)
  if (prepared.failure) return prepared.failure
  const base = prepared.base!
  const { effMpg, r, U, startU, endReq } = base
  const candidates = base.candidates
  const n = candidates.length

  if (distanceMi <= 0) return emptyPlan(kind, label, true)

  const pos = [0, ...candidates.map((c) => c.alongMi), distanceMi]
  const gap = findGap(pos, effMpg * U)
  if (gap) return emptyPlan(kind, label, false, gap.message)

  if (distanceMi * r + endReq > startU + n * U + 1e-6) {
    return emptyPlan(kind, label, false, 'Not enough fuel capacity with the available stations.')
  }

  const stops: PlannedStop[] = []
  let posMi = 0
  let fuel = startU
  let idx = 0

  for (let guard = 0; guard <= n + 1; guard++) {
    const remaining = distanceMi - posMi
    if (fuel + 1e-9 >= remaining * r + endReq) {
      const finalFuel = fuel - remaining * r
      return finishTotals(stops, r, Math.max(0, finalFuel), kind, label)
    }

    while (idx < n && candidates[idx].alongMi <= posMi + 1e-6) idx++

    let chosen = -1
    for (let j = idx; j < n; j++) {
      const need = (candidates[j].alongMi - posMi) * r
      if (need <= fuel + 1e-9) chosen = j
      else break
    }
    if (chosen < 0) {
      return emptyPlan(
        kind,
        label,
        false,
        `Could not reach another station from mile ${posMi.toFixed(0)} with the remaining fuel.`,
      )
    }

    const st = candidates[chosen]
    const travel = (st.alongMi - posMi) * r
    const arrive = Math.max(0, fuel - travel)
    const buy = Math.max(0, U - arrive)
    stops.push({
      stationId: st.id,
      stationName: st.name,
      alongMi: st.alongMi,
      detourMi: st.detourMi,
      price: st.price,
      priceSource: st.priceSource,
      pricePostedAt: st.pricePostedAt,
      buyGal: buy,
      arriveFuelGal: arrive,
      departFuelGal: U,
      cost: buy * st.price,
    })
    fuel = Math.max(0, U - Math.max(0, st.detourMi) * r)
    posMi = st.alongMi
    idx = chosen + 1
  }

  return emptyPlan(kind, label, false, 'Fueling simulation did not converge.')
}

export function optimizeTrip(input: OptimizeInput): PlanResult {
  const { distanceMi, vehicle, settings } = input
  const mpg = effectiveMpg(vehicle)
  const U = usableCapacity(vehicle)
  const startU = startUsableFuel(vehicle)
  const valid = validCandidates(input.stations, distanceMi)
  const minStops = computeMinStops(vehicle, distanceMi)
  const maxStops = computeMaxStops(minStops, settings)

  const warnings: string[] = []
  const priced = input.stations.filter((s) => Number.isFinite(s.price) && s.price > 0)
  const sourceCounts = { demo: 0, manual: 0, reported: 0, estimated: 0 }
  for (const s of priced) sourceCounts[s.priceSource]++
  if (sourceCounts.demo > 0) {
    warnings.push(
      `${sourceCounts.demo} station price${sourceCounts.demo === 1 ? ' is' : 's are'} simulated demo data — set manual prices or add a live price source for real results.`,
    )
  }
  if (sourceCounts.estimated > 0) {
    warnings.push(
      `${sourceCounts.estimated} station price${sourceCounts.estimated === 1 ? ' is' : 's are'} estimated from regional averages.`,
    )
  }
  if (priced.length === 0) {
    warnings.push('No priced stations along the route yet — load the demo trip or find stations first.')
  }

  let constrained: FuelPlan
  let cheapest: FuelPlan | null = null
  let naive: FuelPlan | null = null

  if (!Number.isFinite(minStops) || minStops === Infinity) {
    constrained = emptyPlan(
      'constrained',
      'Optimized (within stop limit)',
      false,
      'Vehicle settings leave no usable fuel capacity or range.',
    )
  } else {
    constrained = solveGridPlan(
      input.stations,
      distanceMi,
      vehicle,
      maxStops,
      'constrained',
      'Optimized (within stop limit)',
    )

    const candidateCount = valid.length
    const cheapestCap = Math.min(
      candidateCount,
      Math.max(maxStops + 8, minStops * 2 + 4, 4),
    )
    if (cheapestCap <= maxStops) {
      cheapest = constrained
    } else {
      cheapest = solveGridPlan(
        input.stations,
        distanceMi,
        vehicle,
        cheapestCap,
        'cheapest',
        'Cheapest (extra stops allowed)',
      )
      if (
        cheapest.feasible &&
        cheapest.stopCount >= cheapestCap &&
        cheapestCap < candidateCount
      ) {
        warnings.push(
          `The unlimited-stop reference was capped at ${cheapestCap} stops; a plan with even more stops might cost slightly less.`,
        )
      }
    }

    naive = solveNaive(input.stations, distanceMi, vehicle)

    if (
      constrained.feasible &&
      constrained.stopCount >= maxStops &&
      maxStops > 0 &&
      minStops > 0
    ) {
      warnings.push(`The optimizer used the full stop budget (${maxStops}).`)
    }
    if (!constrained.feasible && constrained.reason) {
      warnings.push(constrained.reason)
    }
  }

  return {
    minStops,
    maxStops,
    effectiveMpg: mpg,
    usableCapacityGal: U,
    startFuelUsableGal: startU,
    routeDistanceMi: distanceMi,
    constrained,
    cheapest,
    naive,
    warnings,
  }
}
