<script setup lang="ts">
import { computed } from 'vue'
import type { FuelPlan } from '@/core/types'
import { formatGal } from '@/core/format'

const props = defineProps<{
  plan: FuelPlan
  routeDistanceMi: number
  startFuelGal: number
  usableCapacityGal: number
}>()

const width = 720
const height = 250
const margin = { top: 18, right: 18, bottom: 38, left: 46 }

const plotBottom = computed(() => height - margin.bottom)
const yMax = computed(() => Math.max(1, props.usableCapacityGal, props.startFuelGal))
const totalMi = computed(() => Math.max(props.routeDistanceMi, 1e-6))

function xAt(d: number): number {
  const t = Math.min(1, Math.max(0, d / totalMi.value))
  return margin.left + t * (width - margin.left - margin.right)
}

function yAt(v: number): number {
  const t = Math.min(1, Math.max(0, v / yMax.value))
  return margin.top + (1 - t) * (plotBottom.value - margin.top)
}

const yTicks = computed(() => {
  const max = yMax.value
  const digits = max >= 10 ? 0 : 1
  return [
    { value: 0, label: '0' },
    { value: max / 2, label: (max / 2).toFixed(digits) },
    { value: max, label: max.toFixed(digits) },
  ]
})

const xTicks = computed(() => {
  const total = totalMi.value
  return [0, 0.25, 0.5, 0.75, 1].map((f) => ({
    value: total * f,
    label: `${Math.round(total * f)}`,
  }))
})

const points = computed(() => {
  const pts: Array<{ x: number; y: number }> = []
  pts.push({ x: xAt(0), y: yAt(props.startFuelGal) })
  for (const stop of props.plan.stops) {
    pts.push({ x: xAt(stop.alongMi), y: yAt(stop.arriveFuelGal) })
    pts.push({ x: xAt(stop.alongMi), y: yAt(stop.departFuelGal) })
  }
  pts.push({ x: xAt(props.routeDistanceMi), y: yAt(props.plan.finalFuelGal) })
  return pts
})

const linePath = computed(() =>
  points.value
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    .join(' '),
)

const areaPath = computed(() => {
  const pts = points.value
  if (pts.length === 0) return ''
  const first = pts[0] as { x: number; y: number }
  const last = pts[pts.length - 1] as { x: number; y: number }
  const base = plotBottom.value.toFixed(2)
  return `${linePath.value} L${last.x.toFixed(2)},${base} L${first.x.toFixed(2)},${base} Z`
})

const stopPoints = computed(() =>
  props.plan.stops.map((stop, i) => ({
    x: xAt(stop.alongMi),
    y: yAt(stop.departFuelGal),
    title: `Stop ${i + 1} at mile ${Math.round(stop.alongMi)}: buy ${formatGal(stop.buyGal, 2)}, depart with ${formatGal(stop.departFuelGal, 1)}`,
  })),
)
</script>

<template>
  <figure class="fuel-chart">
    <figcaption class="chart-head">
      <span class="chart-title">Fuel above reserve over the trip</span>
      <span class="muted small">Driving drains the line; each vertical jump is a fill-up.</span>
    </figcaption>
    <svg
      :viewBox="`0 0 ${width} ${height}`"
      role="img"
      aria-label="Fuel level above reserve along the trip, dropping while driving and jumping at each planned fill-up"
      preserveAspectRatio="xMidYMid meet"
    >
      <g>
        <line
          v-for="tick in yTicks"
          :key="`grid-${tick.value}`"
          :x1="margin.left"
          :x2="width - margin.right"
          :y1="yAt(tick.value)"
          :y2="yAt(tick.value)"
          class="grid-line"
          :class="{ 'grid-zero': tick.value === 0 }"
        />
        <text
          v-for="tick in yTicks"
          :key="`ylab-${tick.value}`"
          :x="margin.left - 8"
          :y="yAt(tick.value) + 3.5"
          text-anchor="end"
          class="axis-label"
        >
          {{ tick.label }}
        </text>
      </g>

      <line
        :x1="margin.left"
        :x2="width - margin.right"
        :y1="plotBottom"
        :y2="plotBottom"
        class="axis-line"
      />
      <text
        v-for="tick in xTicks"
        :key="`xlab-${tick.value}`"
        :x="xAt(tick.value)"
        :y="plotBottom + 15"
        text-anchor="middle"
        class="axis-label"
      >
        {{ tick.label }}
      </text>
      <text
        :x="(margin.left + width - margin.right) / 2"
        :y="height - 4"
        text-anchor="middle"
        class="axis-caption"
      >
        Miles from start
      </text>

      <path :d="areaPath" class="fuel-area" />
      <path :d="linePath" class="fuel-line" />

      <g v-for="(stop, i) in stopPoints" :key="i">
        <circle :cx="stop.x" :cy="stop.y" r="4.5" class="stop-dot" />
        <title>{{ stop.title }}</title>
      </g>
    </svg>
    <div class="chart-foot muted small">
      Starts with {{ formatGal(startFuelGal, 1) }} usable (above reserve) and arrives with
      {{ formatGal(plan.finalFuelGal, 1) }} above reserve. Chart omits the small detour burn so
      the main line stays readable.
    </div>
  </figure>
</template>

<style scoped>
.fuel-chart {
  margin: 12px 0 0;
  padding: 12px 12px 10px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 12px;
}

.chart-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 12px;
  margin-bottom: 4px;
}

.chart-title {
  font-size: 0.88rem;
  font-weight: 650;
}

.fuel-chart svg {
  display: block;
  width: 100%;
  height: auto;
  margin-top: 4px;
}

.grid-line {
  stroke: #e2e9ee;
  stroke-width: 1;
}

.grid-zero {
  stroke: #e7b3ad;
  stroke-dasharray: 4 3;
}

.axis-line {
  stroke: #c7d2dc;
  stroke-width: 1;
}

.axis-label {
  font-size: 10.5px;
  fill: var(--muted);
}

.axis-caption {
  font-size: 10px;
  fill: var(--muted);
}

.fuel-area {
  fill: rgba(14, 106, 91, 0.1);
}

.fuel-line {
  fill: none;
  stroke: var(--accent);
  stroke-width: 2.2;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.stop-dot {
  fill: var(--accent);
  stroke: #ffffff;
  stroke-width: 1.8;
}

.chart-foot {
  margin-top: 6px;
}
</style>
