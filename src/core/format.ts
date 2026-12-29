export function formatMoney(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '—'
  return `$${value.toFixed(digits)}`
}

export function formatPricePerGal(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—'
  return `$${value.toFixed(3)}`
}

export function formatMiles(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return '—'
  return `${value.toFixed(digits)} mi`
}

export function formatGal(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '—'
  return `${value.toFixed(digits)} gal`
}

export function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 0) return '—'
  const total = Math.round(minutes)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m} min`
  return `${h} h ${m.toString().padStart(2, '0')} min`
}

export function priceSourceLabel(source: string | undefined): string {
  switch (source) {
    case 'demo':
      return 'simulated'
    case 'manual':
      return 'manual'
    case 'reported':
      return 'live'
    case 'estimated':
      return 'estimated'
    default:
      return 'unknown'
  }
}
