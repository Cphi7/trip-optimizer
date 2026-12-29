import type { FuelGrade, PriceBasis } from '@/core/types'

const BASE_CREDIT_REGULAR = 3.129

const BRAND_OFFSETS: Array<[RegExp, number]> = [
  [/costco/i, -0.32],
  [/sam'?s club/i, -0.28],
  [/walmart|murphy/i, -0.2],
  [/buc-?ee'?s/i, -0.12],
  [/quiktrip|\bqt\b/i, -0.08],
  [/race ?trac|racetrac/i, -0.07],
  [/kroger|fry'?s|king soopers|smith'?s/i, -0.1],
  [/valero/i, -0.03],
  [/circle k/i, 0.06],
  [/pilot|flying j/i, 0.05],
  [/love'?s/i, 0.02],
  [/speedway|7-eleven|7 eleven/i, 0.1],
  [/exxon|mobil/i, 0.14],
  [/texaco|chevron/i, 0.18],
  [/shell/i, 0.16],
  [/phillips 66|conoco|76/i, 0.1],
  [/sunoco|citgo|marathon/i, 0.06],
]

const GRADE_OFFSETS: Record<FuelGrade, number> = {
  regular: 0,
  midgrade: 0.4,
  premium: 0.85,
  diesel: 0.3,
}

/** FNV-1a 32-bit hash → [0, 1). */
export function hashUnit(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) / 4294967296
}

export interface DemoPriceInput {
  id: string
  name?: string
  brand?: string
  alongMi: number
}

/**
 * Deterministic simulated price so the app is fully usable without a live
 * price key. Prices are clearly labelled as simulated in the UI.
 */
export function simulatePrice(
  station: DemoPriceInput,
  grade: FuelGrade,
  basis: PriceBasis,
): number {
  const brandText = `${station.brand ?? ''} ${station.name ?? ''}`
  let brandOffset = 0
  for (const [pattern, offset] of BRAND_OFFSETS) {
    if (pattern.test(brandText)) {
      brandOffset = offset
      break
    }
  }
  const regionalWave =
    0.16 * Math.sin(station.alongMi / 130) + 0.07 * Math.sin(station.alongMi / 31 + 0.7)
  const noise = (hashUnit(`${station.id}|${station.name ?? ''}|${brandOffset}`) - 0.5) * 0.28
  const cashDiscount = basis === 'cash' ? -0.1 : 0
  const raw =
    BASE_CREDIT_REGULAR +
    brandOffset +
    regionalWave +
    noise +
    GRADE_OFFSETS[grade] +
    cashDiscount
  const clamped = Math.min(5.999, Math.max(2.499, raw))
  return Math.round(clamped * 1000) / 1000
}
