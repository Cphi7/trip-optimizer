import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  computeMaxStops,
  computeMinStops,
  effectiveMpg,
  startUsableFuel,
  usableCapacity,
} from '@/core/fuel'
import { optimizeTrip } from '@/core/optimizer'
import type {
  FuelGrade,
  OptimizerSettings,
  PlanResult,
  PriceBasis,
  PricedStation,
  RouteData,
  Station,
  VehicleProfile,
  Waypoint,
} from '@/core/types'
import { createDemoTrip } from '@/services/demo'
import { fetchRoute } from '@/services/routing'
import { fetchStationsAlongRoute } from '@/services/stations'
import { simulatePrice } from '@/services/pricing/demo'
import { fetchLivePrices } from '@/services/pricing/live'
import type { LivePriceMatch } from '@/services/pricing/scrappa'

export const STORAGE_KEY = 'trip-optimizer:v1'
const DEFAULT_CORRIDOR_FETCH_MI = 0.5

export const DEFAULT_VEHICLE: VehicleProfile = {
  name: '2025 Toyota RAV4 Hybrid AWD (loaded)',
  tankGal: 14.5,
  reserveGal: 1,
  baseMpg: 38,
  loadAdjustPct: -10,
  fuelGrade: 'regular',
  priceBasis: 'credit',
  startFuelGal: 14.5,
  endAboveReserveGal: 0,
}

export const DEFAULT_SETTINGS: OptimizerSettings = {
  corridorMi: 0.5,
  stopTolerancePct: 25,
  minExtraStops: 1,
}

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'

interface PersistedState {
  version: number
  tripMode: 'demo' | 'custom'
  waypoints: Waypoint[]
  vehicle: VehicleProfile
  settings: OptimizerSettings
  manualPrices: Record<string, number>
  apiKey: string
  useLivePrices: boolean
}

export interface TripExport {
  app: 'trip-optimizer'
  version: 1
  exportedAt: string
  waypoints: Waypoint[]
  vehicle: VehicleProfile
  settings: OptimizerSettings
  manualPrices: Record<string, number>
}

export interface ImportedTrip {
  waypoints: Waypoint[]
  vehicle: VehicleProfile
  settings: OptimizerSettings
  manualPrices: Record<string, number>
}

const FUEL_GRADES: FuelGrade[] = ['regular', 'midgrade', 'premium', 'diesel']
const PRICE_BASES: PriceBasis[] = ['credit', 'cash']

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

let idCounter = 0
function nextId(prefix: string): string {
  idCounter++
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`
}

function clampNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!isFiniteNumber(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export function sanitizeVehicle(input: unknown): VehicleProfile {
  const src = isRecord(input) ? input : {}
  const tankGal = clampNumber(src.tankGal, DEFAULT_VEHICLE.tankGal, 1, 200)
  const name =
    typeof src.name === 'string' && src.name.trim()
      ? src.name.trim().slice(0, 80)
      : DEFAULT_VEHICLE.name
  const fuelGrade = FUEL_GRADES.includes(src.fuelGrade as FuelGrade)
    ? (src.fuelGrade as FuelGrade)
    : DEFAULT_VEHICLE.fuelGrade
  const priceBasis = PRICE_BASES.includes(src.priceBasis as PriceBasis)
    ? (src.priceBasis as PriceBasis)
    : DEFAULT_VEHICLE.priceBasis
  return {
    name,
    tankGal,
    reserveGal: clampNumber(
      src.reserveGal,
      Math.min(DEFAULT_VEHICLE.reserveGal, tankGal),
      0,
      tankGal,
    ),
    baseMpg: clampNumber(src.baseMpg, DEFAULT_VEHICLE.baseMpg, 1, 150),
    loadAdjustPct: clampNumber(
      src.loadAdjustPct,
      DEFAULT_VEHICLE.loadAdjustPct,
      -60,
      40,
    ),
    fuelGrade,
    priceBasis,
    startFuelGal: clampNumber(
      src.startFuelGal,
      Math.min(DEFAULT_VEHICLE.startFuelGal, tankGal),
      0,
      tankGal,
    ),
    endAboveReserveGal: clampNumber(
      src.endAboveReserveGal,
      DEFAULT_VEHICLE.endAboveReserveGal,
      0,
      tankGal,
    ),
  }
}

export function sanitizeSettings(input: unknown): OptimizerSettings {
  const src = isRecord(input) ? input : {}
  return {
    corridorMi: Math.round(clampNumber(src.corridorMi, DEFAULT_SETTINGS.corridorMi, 0.1, 5) * 100) / 100,
    stopTolerancePct: Math.round(
      clampNumber(src.stopTolerancePct, DEFAULT_SETTINGS.stopTolerancePct, 0, 100),
    ),
    minExtraStops: Math.round(
      clampNumber(src.minExtraStops, DEFAULT_SETTINGS.minExtraStops, 0, 10),
    ),
  }
}

export function sanitizeManualPrices(input: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!isRecord(input)) return out
  let count = 0
  for (const [key, value] of Object.entries(input)) {
    if (count >= 5000) break
    if (!key || !isFiniteNumber(value) || value <= 0) continue
    out[key] = Math.round(Math.min(20, Math.max(0.5, value)) * 1000) / 1000
    count++
  }
  return out
}

function sanitizeWaypoint(raw: unknown, index: number): Waypoint | null {
  if (!isRecord(raw)) return null
  if (!isFiniteNumber(raw.lat) || !isFiniteNumber(raw.lng)) return null
  if (raw.lat < -90 || raw.lat > 90 || raw.lng < -180 || raw.lng > 180) return null
  const label =
    typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : `Stop ${index + 1}`
  const id =
    typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : nextId('wp')
  return { id, label, lat: raw.lat, lng: raw.lng }
}

export function sanitizeWaypoints(input: unknown): Waypoint[] | null {
  if (!Array.isArray(input)) return null
  const out: Waypoint[] = []
  for (let i = 0; i < input.length; i++) {
    const wp = sanitizeWaypoint(input[i], i)
    if (!wp) return null
    out.push(wp)
  }
  if (out.length < 2) return null
  return out
}

export function parseImportedPayload(text: string): ImportedTrip {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('That file is not valid JSON.')
  }
  if (!isRecord(raw)) throw new Error('That file does not contain a trip export.')
  if (typeof raw.app === 'string' && raw.app !== 'trip-optimizer') {
    throw new Error('That file was not exported by Trip Optimizer.')
  }
  const waypoints = sanitizeWaypoints(raw.waypoints)
  if (!waypoints) {
    throw new Error(
      'The import needs a "waypoints" list with at least two places that have valid coordinates.',
    )
  }
  return {
    waypoints,
    vehicle: sanitizeVehicle(raw.vehicle),
    settings: sanitizeSettings(raw.settings),
    manualPrices: sanitizeManualPrices(raw.manualPrices),
  }
}

export function parsePersistedState(text: string): Partial<PersistedState> | null {
  try {
    const raw: unknown = JSON.parse(text)
    if (!isRecord(raw)) return null
    return raw as Partial<PersistedState>
  } catch {
    return null
  }
}

function getStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch {
    return null
  }
}

export const useTripStore = defineStore('trip', () => {
  const tripMode = ref<'demo' | 'custom'>('demo')
  const waypoints = ref<Waypoint[]>([])
  const route = ref<RouteData | null>(null)
  const stations = ref<Station[]>([])
  const fetchedCorridorMi = ref(0)
  const vehicle = ref<VehicleProfile>({ ...DEFAULT_VEHICLE })
  const settings = ref<OptimizerSettings>({ ...DEFAULT_SETTINGS })
  const manualPrices = ref<Record<string, number>>({})
  const apiKey = ref('')
  const useLivePrices = ref(false)
  const livePrices = ref<Record<string, LivePriceMatch>>({})

  const routeStatus = ref<LoadStatus>('idle')
  const routeError = ref('')
  const stationStatus = ref<LoadStatus>('idle')
  const stationError = ref('')
  const stationProgress = ref('')
  const liveStatus = ref<LoadStatus>('idle')
  const liveMessage = ref('')

  let routeAbort: AbortController | null = null
  let stationAbort: AbortController | null = null
  let liveAbort: AbortController | null = null
  let rebuildTimer: ReturnType<typeof setTimeout> | undefined
  let stationTimer: ReturnType<typeof setTimeout> | undefined

  function clearTimers() {
    if (rebuildTimer !== undefined) clearTimeout(rebuildTimer)
    if (stationTimer !== undefined) clearTimeout(stationTimer)
    rebuildTimer = undefined
    stationTimer = undefined
  }

  function applyDemo() {
    clearTimers()
    routeAbort?.abort()
    stationAbort?.abort()
    liveAbort?.abort()
    const demo = createDemoTrip()
    tripMode.value = 'demo'
    waypoints.value = demo.waypoints
    route.value = demo.route
    stations.value = demo.stations
    fetchedCorridorMi.value = DEFAULT_CORRIDOR_FETCH_MI
    routeStatus.value = 'ready'
    routeError.value = ''
    stationStatus.value = 'ready'
    stationError.value = ''
    stationProgress.value = ''
    livePrices.value = {}
    liveStatus.value = 'idle'
    liveMessage.value = ''
  }

  async function findStations() {
    const currentRoute = route.value
    if (!currentRoute || currentRoute.distanceMi <= 0) return
    stationAbort?.abort()
    const controller = new AbortController()
    stationAbort = controller
    stationStatus.value = 'loading'
    stationError.value = ''
    stationProgress.value = 'Looking for fuel stations along the route…'
    const fetchCorridor = Math.max(settings.value.corridorMi, DEFAULT_CORRIDOR_FETCH_MI)
    try {
      const result = await fetchStationsAlongRoute(currentRoute, {
        corridorMi: fetchCorridor,
        signal: controller.signal,
        onStatus: (message) => {
          if (controller === stationAbort) stationProgress.value = message
        },
        onProgress: (p) => {
          if (controller !== stationAbort) return
          stationProgress.value =
            p.phase === 'projecting'
              ? 'Mapping stations onto the route…'
              : `Searching fuel stations (batch ${p.batch} of ${p.batches})…`
        },
      })
      if (controller !== stationAbort || controller.signal.aborted) return
      stations.value = result
      fetchedCorridorMi.value = fetchCorridor
      stationStatus.value = 'ready'
      stationProgress.value = ''
      stationError.value = ''
    } catch (err) {
      if (controller.signal.aborted) return
      stationStatus.value = 'error'
      stationProgress.value = ''
      stationError.value = err instanceof Error ? err.message : String(err)
    }
  }

  async function rebuildRoute() {
    clearTimers()
    routeAbort?.abort()
    stationAbort?.abort()
    liveAbort?.abort()
    const wps = waypoints.value
    if (
      wps.length < 2 ||
      wps.some((w) => !Number.isFinite(w.lat) || !Number.isFinite(w.lng))
    ) {
      route.value = null
      stations.value = []
      routeStatus.value = 'error'
      routeError.value = 'Add a start and destination, and pick each stop from the search results.'
      return
    }
    const controller = new AbortController()
    routeAbort = controller
    routeStatus.value = 'loading'
    routeError.value = ''
    stationStatus.value = 'idle'
    stationError.value = ''
    stationProgress.value = ''
    stations.value = []
    fetchedCorridorMi.value = 0
    liveAbort?.abort()
    livePrices.value = {}
    liveStatus.value = 'idle'
    liveMessage.value = ''
    try {
      const result = await fetchRoute(wps.map((w) => ({ lat: w.lat, lng: w.lng })))
      if (controller !== routeAbort || controller.signal.aborted) return
      route.value = result
      routeStatus.value = 'ready'
      await findStations()
    } catch (err) {
      if (controller.signal.aborted) return
      route.value = null
      routeStatus.value = 'error'
      routeError.value = err instanceof Error ? err.message : String(err)
    }
  }

  function scheduleRouteRebuild() {
    clearTimers()
    tripMode.value = 'custom'
    routeStatus.value = 'loading'
    routeError.value = ''
    if (rebuildTimer !== undefined) clearTimeout(rebuildTimer)
    rebuildTimer = setTimeout(() => {
      rebuildTimer = undefined
      void rebuildRoute()
    }, 550)
  }

  async function refreshLivePrices() {
    if (!apiKey.value.trim()) {
      liveStatus.value = 'error'
      liveMessage.value = 'Add a Scrappa API key in Settings to fetch live prices.'
      return
    }
    if (!route.value || stations.value.length === 0) {
      liveStatus.value = 'error'
      liveMessage.value = 'Compute a route and find stations before fetching live prices.'
      return
    }
    liveAbort?.abort()
    const controller = new AbortController()
    liveAbort = controller
    liveStatus.value = 'loading'
    liveMessage.value = 'Fetching live prices from Scrappa…'
    try {
      const pool = corridorStations.value.length > 0 ? corridorStations.value : stations.value
      const result = await fetchLivePrices({
        stations: pool,
        apiKey: apiKey.value,
        grade: vehicle.value.fuelGrade,
        basis: vehicle.value.priceBasis,
        signal: controller.signal,
        onProgress: ({ done, total, matched }) => {
          if (controller !== liveAbort) return
          liveMessage.value = `Fetching live prices: ${done}/${total} areas checked, ${matched} station${matched === 1 ? '' : 's'} matched…`
        },
      })
      if (controller !== liveAbort || controller.signal.aborted) return
      livePrices.value = result.prices
      const matched = Object.keys(result.prices).length
      const queryWord = `Scrappa quer${result.queries === 1 ? 'y' : 'ies'}`
      const base =
        matched > 0
          ? `Matched live prices for ${matched} of ${result.totalStations} stations (${result.queries} ${queryWord}).`
          : `No stations matched live prices (${result.queries} ${queryWord}). Simulated and manual prices remain in use.`
      liveMessage.value = [base, ...result.messages].join(' ')
      liveStatus.value = 'ready'
    } catch (err) {
      if (controller.signal.aborted) return
      liveStatus.value = 'error'
      liveMessage.value = err instanceof Error ? err.message : String(err)
    }
  }

  async function init() {
    const storage = getStorage()
    let saved: Partial<PersistedState> | null = null
    if (storage) {
      try {
        const raw = storage.getItem(STORAGE_KEY)
        if (raw) saved = parsePersistedState(raw)
      } catch {
        saved = null
      }
    }
    applyDemo()
    if (!saved) return
    vehicle.value = sanitizeVehicle(saved.vehicle)
    settings.value = sanitizeSettings(saved.settings)
    manualPrices.value = sanitizeManualPrices(saved.manualPrices)
    apiKey.value = typeof saved.apiKey === 'string' ? saved.apiKey : ''
    useLivePrices.value = saved.useLivePrices === true
    if (saved.tripMode === 'custom') {
      const restored = sanitizeWaypoints(saved.waypoints)
      if (restored) {
        tripMode.value = 'custom'
        waypoints.value = restored
        await rebuildRoute()
      }
    }
  }

  function persist() {
    const storage = getStorage()
    if (!storage) return
    const payload: PersistedState = {
      version: 1,
      tripMode: tripMode.value,
      waypoints: waypoints.value,
      vehicle: vehicle.value,
      settings: settings.value,
      manualPrices: manualPrices.value,
      apiKey: apiKey.value,
      useLivePrices: useLivePrices.value,
    }
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(payload))
    } catch {
      /* storage full or unavailable; app keeps working in memory */
    }
  }

  watch(
    [tripMode, waypoints, vehicle, settings, manualPrices, apiKey, useLivePrices],
    persist,
    { deep: true },
  )

  watch(
    () => settings.value.corridorMi,
    (newCorridor, oldCorridor) => {
      if (newCorridor === oldCorridor) return
      if (!route.value || routeStatus.value !== 'ready') return
      if (newCorridor > fetchedCorridorMi.value + 1e-9) {
        if (stationTimer !== undefined) clearTimeout(stationTimer)
        stationTimer = setTimeout(() => {
          stationTimer = undefined
          void findStations()
        }, 400)
      }
    },
  )

  const effectiveMpgValue = computed(() => effectiveMpg(vehicle.value))
  const usableCapacityGal = computed(() => usableCapacity(vehicle.value))
  const startFuelUsableGal = computed(() => startUsableFuel(vehicle.value))

  const tripTitle = computed(() => {
    const wps = waypoints.value
    if (wps.length === 0) return 'No trip yet'
    const short = (label: string) => label.split(',')[0]?.trim() || label
    if (wps.length === 2) return `${short(wps[0].label)} → ${short(wps[1].label)}`
    return `${short(wps[0].label)} → ${short(wps[wps.length - 1].label)} (${wps.length - 2} stop${wps.length - 2 === 1 ? '' : 's'} in between)`
  })

  const corridorStations = computed<Station[]>(() => {
    const total = route.value?.distanceMi ?? 0
    const limit = settings.value.corridorMi + 0.03
    return stations.value.filter(
      (s) => s.offsetMi <= limit && s.alongMi > 0 && s.alongMi < total,
    )
  })

  function resolveStation(station: Station): PricedStation {
    const manual = manualPrices.value[station.id]
    if (isFiniteNumber(manual) && manual > 0) {
      return { ...station, price: manual, priceSource: 'manual' }
    }
    const live = livePrices.value[station.id]
    if (live && isFiniteNumber(live.price) && live.price > 0) {
      return {
        ...station,
        price: live.price,
        priceSource: 'reported',
        pricePostedAt: live.postedAt,
      }
    }
    if (
      isFiniteNumber(station.price) &&
      station.price > 0 &&
      station.priceSource
    ) {
      return { ...station, price: station.price, priceSource: station.priceSource }
    }
    return {
      ...station,
      price: simulatePrice(station, vehicle.value.fuelGrade, vehicle.value.priceBasis),
      priceSource: 'demo',
    }
  }

  const pricedStations = computed<PricedStation[]>(() =>
    corridorStations.value.map(resolveStation),
  )

  const priceCounts = computed(() => {
    const counts = { manual: 0, live: 0, demo: 0, other: 0 }
    for (const s of pricedStations.value) {
      if (s.priceSource === 'manual') counts.manual++
      else if (s.priceSource === 'reported') counts.live++
      else if (s.priceSource === 'demo') counts.demo++
      else counts.other++
    }
    return counts
  })

  const planResult = computed<PlanResult | null>(() => {
    const r = route.value
    if (!r || r.distanceMi <= 0) return null
    return optimizeTrip({
      distanceMi: r.distanceMi,
      vehicle: vehicle.value,
      settings: settings.value,
      stations: pricedStations.value,
    })
  })

  const minStops = computed(() => {
    const r = route.value
    if (!r || r.distanceMi <= 0) return 0
    return computeMinStops(vehicle.value, r.distanceMi)
  })

  const stopLimit = computed(() => {
    if (planResult.value) return planResult.value.maxStops
    return computeMaxStops(minStops.value, settings.value)
  })

  function loadDemoTrip() {
    manualPrices.value = {}
    applyDemo()
  }

  function setWaypoints(wps: Waypoint[]) {
    if (wps.length < 2) return
    tripMode.value = 'custom'
    waypoints.value = wps.map((w) => ({
      id: w.id || nextId('wp'),
      label: w.label,
      lat: w.lat,
      lng: w.lng,
    }))
    scheduleRouteRebuild()
  }

  function setVehicle(patch: Partial<VehicleProfile>) {
    const prevGrade = vehicle.value.fuelGrade
    const prevBasis = vehicle.value.priceBasis
    vehicle.value = sanitizeVehicle({ ...vehicle.value, ...patch })
    if (
      vehicle.value.fuelGrade !== prevGrade ||
      vehicle.value.priceBasis !== prevBasis
    ) {
      liveAbort?.abort()
      livePrices.value = {}
      liveStatus.value = 'idle'
      liveMessage.value = ''
      if (
        useLivePrices.value &&
        apiKey.value.trim() &&
        route.value &&
        corridorStations.value.length > 0
      ) {
        void refreshLivePrices()
      }
    }
  }

  function resetVehicleDefaults() {
    const prevGrade = vehicle.value.fuelGrade
    const prevBasis = vehicle.value.priceBasis
    vehicle.value = { ...DEFAULT_VEHICLE }
    if (vehicle.value.fuelGrade !== prevGrade || vehicle.value.priceBasis !== prevBasis) {
      livePrices.value = {}
      liveStatus.value = 'idle'
      liveMessage.value = ''
    }
  }

  function setSettings(patch: Partial<OptimizerSettings>) {
    settings.value = sanitizeSettings({ ...settings.value, ...patch })
  }

  function resetSettings() {
    settings.value = { ...DEFAULT_SETTINGS }
  }

  function setManualPrice(stationId: string, price: number | null) {
    if (price === null || !Number.isFinite(price) || price <= 0) {
      if (!(stationId in manualPrices.value)) return
      const next = { ...manualPrices.value }
      delete next[stationId]
      manualPrices.value = next
      return
    }
    const clamped = Math.min(20, Math.max(0.5, Math.round(price * 1000) / 1000))
    manualPrices.value = { ...manualPrices.value, [stationId]: clamped }
  }

  function clearManualPrices() {
    manualPrices.value = {}
  }

  function setApiKey(value: string) {
    apiKey.value = value
    if (!value.trim()) {
      liveAbort?.abort()
      livePrices.value = {}
      liveStatus.value = 'idle'
      liveMessage.value = ''
    }
  }

  function setUseLivePrices(enabled: boolean) {
    useLivePrices.value = enabled
    if (enabled) {
      if (apiKey.value.trim()) {
        void refreshLivePrices()
      } else {
        liveStatus.value = 'error'
        liveMessage.value = 'Add a Scrappa API key in Settings to fetch live prices.'
      }
    } else {
      liveAbort?.abort()
      livePrices.value = {}
      liveStatus.value = 'idle'
      liveMessage.value = ''
    }
  }

  function clearLivePrices() {
    liveAbort?.abort()
    livePrices.value = {}
    liveStatus.value = 'idle'
    liveMessage.value = ''
  }

  function buildExport(): TripExport {
    return {
      app: 'trip-optimizer',
      version: 1,
      exportedAt: new Date().toISOString(),
      waypoints: waypoints.value.map((w) => ({ ...w })),
      vehicle: { ...vehicle.value },
      settings: { ...settings.value },
      manualPrices: { ...manualPrices.value },
    }
  }

  function exportData(): string {
    return JSON.stringify(buildExport(), null, 2)
  }

  async function importData(text: string): Promise<void> {
    const data = parseImportedPayload(text)
    vehicle.value = data.vehicle
    settings.value = data.settings
    manualPrices.value = data.manualPrices
    liveAbort?.abort()
    livePrices.value = {}
    liveStatus.value = 'idle'
    liveMessage.value = ''
    tripMode.value = 'custom'
    waypoints.value = data.waypoints
    await rebuildRoute()
  }

  return {
    // state
    tripMode,
    waypoints,
    route,
    stations,
    fetchedCorridorMi,
    vehicle,
    settings,
    manualPrices,
    apiKey,
    useLivePrices,
    livePrices,
    routeStatus,
    routeError,
    stationStatus,
    stationError,
    stationProgress,
    liveStatus,
    liveMessage,
    // computed
    effectiveMpgValue,
    usableCapacityGal,
    startFuelUsableGal,
    tripTitle,
    corridorStations,
    pricedStations,
    priceCounts,
    planResult,
    minStops,
    stopLimit,
    // actions
    init,
    applyDemo,
    loadDemoTrip,
    setWaypoints,
    rebuildRoute,
    findStations,
    refreshLivePrices,
    setVehicle,
    resetVehicleDefaults,
    setSettings,
    resetSettings,
    setManualPrice,
    clearManualPrices,
    setApiKey,
    setUseLivePrices,
    clearLivePrices,
    buildExport,
    exportData,
    importData,
  }
})
