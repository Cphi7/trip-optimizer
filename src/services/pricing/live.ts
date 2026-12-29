import type { FuelGrade, PriceBasis, Station } from '@/core/types'
import {
  fetchScrappaStationsNear,
  matchScrappaToStations,
  type LivePriceMatch,
} from './scrappa'

export interface LiveFetchOptions {
  stations: Station[]
  apiKey: string
  grade: FuelGrade
  basis: PriceBasis
  clusterMi?: number
  maxQueries?: number
  onProgress?: (info: { done: number; total: number; matched: number }) => void
  signal?: AbortSignal
}

export interface LiveFetchResult {
  prices: Record<string, LivePriceMatch>
  queries: number
  messages: string[]
  coveredStations: number
  totalStations: number
}

function abortError(): Error {
  return new DOMException('Aborted', 'AbortError')
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

interface Cluster {
  lat: number
  lng: number
  alongMi: number
  stations: Station[]
}

function buildClusters(stations: Station[], clusterMi: number): Cluster[] {
  const sorted = stations
    .filter(
      (s) =>
        Number.isFinite(s.lat) &&
        Number.isFinite(s.lng) &&
        Number.isFinite(s.alongMi),
    )
    .sort((a, b) => a.alongMi - b.alongMi)
  const clusters: Cluster[] = []
  let i = 0
  while (i < sorted.length) {
    const startAlong = sorted[i].alongMi
    const members: Station[] = []
    let j = i
    while (j < sorted.length && sorted[j].alongMi - startAlong <= clusterMi) {
      members.push(sorted[j])
      j++
    }
    const anchor = members[Math.floor(members.length / 2)]
    clusters.push({
      lat: anchor.lat,
      lng: anchor.lng,
      alongMi: startAlong,
      stations: members,
    })
    i = j
  }
  return clusters
}

/**
 * Fetches live regular/midgrade/premium/diesel prices from Scrappa's GasBuddy
 * stations endpoint in route clusters. Each cluster query costs one Scrappa
 * credit; the number of queries is capped to protect the free monthly quota.
 */
export async function fetchLivePrices(
  options: LiveFetchOptions,
): Promise<LiveFetchResult> {
  const {
    stations,
    apiKey,
    grade,
    basis,
    clusterMi = 25,
    maxQueries = 60,
    onProgress,
    signal,
  } = options
  const allClusters = buildClusters(stations, clusterMi)
  const clusters = allClusters.slice(0, maxQueries)
  const messages: string[] = []
  if (allClusters.length > clusters.length) {
    messages.push(
      `Live price refresh was capped at ${clusters.length} queries; stations beyond mile ${Math.round(clusters[clusters.length - 1]?.alongMi ?? 0)} keep simulated/manual prices.`,
    )
  }
  const prices: Record<string, LivePriceMatch> = {}
  let queries = 0
  let consecutiveErrors = 0
  let matchedTotal = 0
  let covered = 0

  for (let c = 0; c < clusters.length; c++) {
    if (signal?.aborted) throw abortError()
    const cluster = clusters[c]
    onProgress?.({ done: c, total: clusters.length, matched: matchedTotal })
    try {
      const results = await fetchScrappaStationsNear(apiKey, cluster.lat, cluster.lng, {
        grade,
        basis,
        maxAgeHours: 72,
        signal,
      })
      queries++
      consecutiveErrors = 0
      const matches = matchScrappaToStations(results, cluster.stations)
      for (const [id, match] of Object.entries(matches)) {
        prices[id] = match
        matchedTotal++
      }
      covered += cluster.stations.length
    } catch (err) {
      if (signal?.aborted) throw abortError()
      const message = err instanceof Error ? err.message : String(err)
      const fatal =
        /API key|credits|401|403|402|rate limit|429/i.test(message) ||
        (err instanceof DOMException && err.name === 'AbortError')
      if (fatal) throw err instanceof Error ? err : new Error(message)
      messages.push(`Near mile ${Math.round(cluster.alongMi)}: ${message}`)
      consecutiveErrors++
      if (consecutiveErrors >= 3) {
        messages.push('Stopped live price refresh after repeated errors.')
        break
      }
    }
    if (c < clusters.length - 1) await delay(350, signal)
  }

  onProgress?.({ done: clusters.length, total: clusters.length, matched: matchedTotal })
  return {
    prices,
    queries,
    messages,
    coveredStations: covered,
    totalStations: stations.length,
  }
}
