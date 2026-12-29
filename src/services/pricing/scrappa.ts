import { haversineMiles } from '@/core/corridor'
import type { FuelGrade, PriceBasis, Station } from '@/core/types'

const ENDPOINT = 'https://scrappa.co/api/gasbuddy/stations'

const FUEL_IDS: Record<FuelGrade, number> = {
  regular: 1,
  midgrade: 2,
  premium: 3,
  diesel: 4,
}

const PRODUCT_ALIASES: Record<FuelGrade, string[]> = {
  regular: ['regular', 'regulargas', 'unleaded', '87'],
  midgrade: ['midgrade', 'mid', 'plus', '88'],
  premium: ['premium', 'premiumgas', 'super', '93'],
  diesel: ['diesel', 'dieselgas'],
}

export interface ScrappaResult {
  id?: string
  name?: string
  brand?: string
  address?: string
  lat?: number
  lng?: number
  price: number
  postedAt?: string
}

export interface ScrappaParseOptions {
  grade: FuelGrade
  basis: PriceBasis
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function num(...values: unknown[]): number | undefined {
  for (const v of values) {
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v)
      if (Number.isFinite(n)) return n
    }
  }
  return undefined
}

function str(...values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === 'string' && v.trim() !== '') return v.trim()
  }
  return undefined
}

function normalizeProduct(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function formatAddress(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  if (!isRecord(value)) return undefined
  const parts = [
    str(value.line1, value.street, value.line),
    str(value.locality, value.city),
    str(value.region, value.state),
    str(value.postalCode, value.postcode, value.zip),
  ].filter((p): p is string => Boolean(p))
  return parts.length ? parts.join(', ') : undefined
}

/**
 * Tolerant parser for Scrappa's GasBuddy stations response. The API is an
 * unofficial wrapper, so field shapes may drift; anything unusable is skipped
 * rather than throwing.
 */
export function parseScrappaStations(
  json: unknown,
  options: ScrappaParseOptions,
): ScrappaResult[] {
  if (!isRecord(json)) return []
  if (json.success === false) return []
  const data = isRecord(json.data) ? json.data : undefined
  const stations = data && isRecord(data.stations) ? data.stations : undefined
  const results = stations && Array.isArray(stations.results) ? stations.results : []
  const aliases = PRODUCT_ALIASES[options.grade]
  const out: ScrappaResult[] = []

  for (const raw of results) {
    if (!isRecord(raw)) continue
    const currency = str(raw.currency)
    if (currency && currency.toUpperCase() !== 'USD') continue
    const unit = str(raw.priceUnit, raw.price_unit)?.toLowerCase()
    if (unit && !/gallon|gal/.test(unit)) continue
    if (unit && /litre|liter/.test(unit)) continue

    const pricesRaw = Array.isArray(raw.prices) ? raw.prices : []
    const priceEntries = pricesRaw.filter(isRecord)
    if (priceEntries.length === 0) continue

    const matching = priceEntries.filter((entry) => {
      const product = normalizeProduct(str(entry.fuelProduct, entry.fuel_product, entry.product) ?? '')
      if (!product) return false
      return aliases.some((alias) => product === alias || product.startsWith(alias))
    })
    let entry: Record<string, unknown> | undefined = matching[0]
    if (!entry && priceEntries.length === 1) {
      const only = priceEntries[0]
      const onlyProduct = normalizeProduct(
        str(only.fuelProduct, only.fuel_product, only.product) ?? '',
      )
      if (!onlyProduct) entry = only
    }
    if (!entry) continue

    const cash = isRecord(entry.cash) ? entry.cash : undefined
    const credit = isRecord(entry.credit) ? entry.credit : undefined
    const price =
      options.basis === 'cash'
        ? num(cash?.price, entry.price, credit?.price)
        : num(entry.price, credit?.price, cash?.price)
    if (price === undefined || price <= 0 || price > 20) continue

    const postedAt = str(
      options.basis === 'cash' ? cash?.postedTime : entry.postedTime,
      entry.postedTime,
      cash?.postedTime,
      credit?.postedTime,
    )
    const location = isRecord(raw.location) ? raw.location : undefined
    const coords = isRecord(raw.coordinates) ? raw.coordinates : undefined
    const geo = isRecord(raw.geo) ? raw.geo : undefined
    const lat = num(
      raw.lat,
      raw.latitude,
      location?.lat,
      location?.latitude,
      coords?.lat,
      coords?.latitude,
      geo?.lat,
      geo?.latitude,
    )
    const lng = num(
      raw.lng,
      raw.lon,
      raw.longitude,
      location?.lng,
      location?.lon,
      location?.longitude,
      coords?.lng,
      coords?.lon,
      coords?.longitude,
      geo?.lng,
      geo?.lon,
      geo?.longitude,
    )
    const brands = Array.isArray(raw.brands) ? raw.brands : []
    const firstBrand = brands.find(isRecord)
    const brand = str(firstBrand?.name, raw.brand, raw.brandName)
    const idNum = raw.id
    const id =
      typeof idNum === 'number' && Number.isFinite(idNum)
        ? String(idNum)
        : str(idNum)

    out.push({
      id,
      name: str(raw.name),
      brand,
      address: formatAddress(raw.address),
      lat,
      lng,
      price,
      postedAt,
    })
  }
  return out
}

export interface ScrappaFetchOptions extends ScrappaParseOptions {
  maxAgeHours?: number
  signal?: AbortSignal
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const text = await res.text()
    if (!text) return ''
    try {
      const json = JSON.parse(text) as unknown
      if (isRecord(json)) {
        return str(json.error, json.message) ?? text.slice(0, 160)
      }
    } catch {
      return text.slice(0, 160)
    }
    return text.slice(0, 160)
  } catch {
    return ''
  }
}

export async function fetchScrappaStationsNear(
  apiKey: string,
  lat: number,
  lng: number,
  options: ScrappaFetchOptions,
): Promise<ScrappaResult[]> {
  const key = apiKey.trim()
  if (!key) throw new Error('Add a Scrappa API key in Settings to load live prices.')
  const params = new URLSearchParams({
    lat: lat.toFixed(5),
    lng: lng.toFixed(5),
    fuel: String(FUEL_IDS[options.grade]),
  })
  if (options.maxAgeHours && options.maxAgeHours > 0) {
    params.set('maxAge', String(Math.round(options.maxAgeHours)))
  }
  const hasExternalSignal = Boolean(options.signal)
  const init: RequestInit = {
    headers: { 'X-API-KEY': key, Accept: 'application/json' },
  }
  if (hasExternalSignal) init.signal = options.signal
  else init.signal = AbortSignal.timeout(20000)

  const res = await fetch(`${ENDPOINT}?${params.toString()}`, init)
  if (!res.ok) {
    const detail = await errorMessage(res)
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Scrappa rejected the API key (HTTP ${res.status}). Check the key in Settings.`,
      )
    }
    if (res.status === 402) {
      throw new Error(
        'Scrappa says this account has no credits left. Top up or use simulated/manual prices.',
      )
    }
    if (res.status === 429) {
      throw new Error('Scrappa rate limit reached. Wait a minute and try again.')
    }
    throw new Error(
      `Scrappa request failed (HTTP ${res.status}${detail ? `: ${detail}` : ''}).`,
    )
  }
  const json: unknown = await res.json()
  return parseScrappaStations(json, options)
}

export interface LivePriceMatch {
  price: number
  postedAt?: string
}

/**
 * Greedy 1:1 matching of Scrappa results to Overpass stations by proximity.
 * Results without coordinates are ignored (name-only matching is too risky).
 */
export function matchScrappaToStations(
  results: ScrappaResult[],
  stations: Station[],
  maxDistanceMi = 0.35,
): Record<string, LivePriceMatch> {
  const candidates: Array<{ stationId: string; resultIndex: number; dist: number }> = []
  results.forEach((r, resultIndex) => {
    if (r.lat === undefined || r.lng === undefined) return
    for (const s of stations) {
      const dist = haversineMiles({ lat: r.lat, lng: r.lng }, { lat: s.lat, lng: s.lng })
      if (dist <= maxDistanceMi) {
        candidates.push({ stationId: s.id, resultIndex, dist })
      }
    }
  })
  candidates.sort((a, b) => a.dist - b.dist)
  const usedStations = new Set<string>()
  const usedResults = new Set<number>()
  const matches: Record<string, LivePriceMatch> = {}
  for (const c of candidates) {
    if (usedStations.has(c.stationId) || usedResults.has(c.resultIndex)) continue
    const r = results[c.resultIndex]
    usedStations.add(c.stationId)
    usedResults.add(c.resultIndex)
    matches[c.stationId] = { price: r.price, postedAt: r.postedAt }
  }
  return matches
}
