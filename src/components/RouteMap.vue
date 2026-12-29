<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import L from 'leaflet'
import { storeToRefs } from 'pinia'
import { useTripStore } from '@/stores/trip'
import type { FuelPlan, RouteData } from '@/core/types'
import {
  formatGal,
  formatMiles,
  formatMoney,
  formatPricePerGal,
  priceSourceLabel,
} from '@/core/format'

const store = useTripStore()
const { route, pricedStations, planResult, waypoints } = storeToRefs(store)

const mapEl = ref<HTMLDivElement | null>(null)
let map: L.Map | null = null
let layerGroup: L.LayerGroup | null = null
let lastRoute: RouteData | null = null
let resizeObserver: ResizeObserver | null = null

const US_CENTER: L.LatLngExpression = [39.5, -98.35]

function makePopup(title: string, lines: string[]): HTMLElement {
  const root = document.createElement('div')
  root.className = 'map-popup'
  const strong = document.createElement('strong')
  strong.textContent = title
  root.appendChild(strong)
  for (const line of lines) {
    const row = document.createElement('div')
    row.className = 'popup-row'
    row.textContent = line
    root.appendChild(row)
  }
  return root
}

function stopNumbers(plan: FuelPlan | null): Map<string, number> {
  const map = new Map<string, number>()
  if (!plan || !plan.feasible) return map
  plan.stops.forEach((stop, i) => map.set(stop.stationId, i + 1))
  return map
}

function render() {
  if (!map || !layerGroup) return
  const group = layerGroup
  group.clearLayers()

  const r = route.value
  if (!r || r.points.length < 2) {
    if (lastRoute !== null) {
      lastRoute = null
      map.setView(US_CENTER, 4)
    }
    return
  }

  const latlngs: L.LatLngTuple[] = r.points.map((p) => [p.lat, p.lng])
  L.polyline(latlngs, {
    color: '#0e6a5b',
    weight: 4,
    opacity: 0.8,
    lineJoin: 'round',
  }).addTo(group)

  const constrained = planResult.value?.constrained ?? null
  const stops = stopNumbers(constrained)

  for (const s of pricedStations.value) {
    if (stops.has(s.id)) continue
    const dot = L.circleMarker([s.lat, s.lng], {
      radius: 3,
      color: '#0f766e',
      weight: 1,
      opacity: 0.7,
      fillColor: '#2fa894',
      fillOpacity: 0.45,
    })
    dot.bindPopup(
      makePopup(s.name, [
        `${formatPricePerGal(s.price)} / gal · ${priceSourceLabel(s.priceSource)}`,
        `Mile ${Math.round(s.alongMi)}${s.detourMi > 0.05 ? ` · ${formatMiles(s.detourMi, 1)} detour` : ' · on route'}`,
        s.address ?? '',
      ].filter(Boolean)),
    )
    dot.addTo(group)
  }

  const wps = waypoints.value
  wps.forEach((wp, index) => {
    const isStart = index === 0
    const isEnd = index === wps.length - 1
    if (isStart || isEnd) {
      const icon = L.divIcon({
        className: 'waypoint-marker',
        html: `<div class="waypoint-pin ${isStart ? 'waypoint-start' : 'waypoint-end'}">${isStart ? 'A' : 'B'}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
        popupAnchor: [0, -12],
      })
      L.marker([wp.lat, wp.lng], { icon, zIndexOffset: 400 })
        .bindPopup(makePopup(`${isStart ? 'Start' : 'Destination'}: ${wp.label}`, []))
        .addTo(group)
    } else {
      L.circleMarker([wp.lat, wp.lng], {
        radius: 6,
        color: '#334155',
        weight: 2,
        fillColor: '#ffffff',
        fillOpacity: 1,
      })
        .bindPopup(makePopup(`Stop ${index}: ${wp.label}`, []))
        .addTo(group)
    }
  })

  if (constrained?.feasible) {
    constrained.stops.forEach((stop, idx) => {
      const station = pricedStations.value.find((s) => s.id === stop.stationId)
      if (!station) return
      const icon = L.divIcon({
        className: 'stop-marker',
        html: `<div class="stop-pin">${idx + 1}</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
        popupAnchor: [0, -14],
      })
      const marker = L.marker([station.lat, station.lng], { icon, zIndexOffset: 800 })
      marker.bindPopup(
        makePopup(`Stop ${idx + 1}: ${station.name}`, [
          `Buy ${formatGal(stop.buyGal, 2)} at ${formatPricePerGal(stop.price)} = ${formatMoney(stop.cost)}`,
          `Mile ${Math.round(stop.alongMi)} · arrive ${formatGal(stop.arriveFuelGal, 1)} → depart ${formatGal(stop.departFuelGal, 1)}`,
          `${priceSourceLabel(stop.priceSource)} price${stop.detourMi > 0.05 ? ` · ${formatMiles(stop.detourMi, 1)} detour` : ''}`,
        ]),
      )
      marker.addTo(group)
    })
  }

  if (r !== lastRoute) {
    lastRoute = r
    map.fitBounds(L.latLngBounds(latlngs), { padding: [26, 26] })
  }
}

onMounted(() => {
  if (!mapEl.value) return
  map = L.map(mapEl.value, {
    center: US_CENTER,
    zoom: 4,
    zoomControl: true,
    scrollWheelZoom: false,
  })
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  }).addTo(map)
  layerGroup = L.layerGroup().addTo(map)
  render()
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      map?.invalidateSize()
    })
    resizeObserver.observe(mapEl.value)
  }
})

watch([route, pricedStations, planResult, waypoints], render)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  map?.remove()
  map = null
  layerGroup = null
})
</script>

<template>
  <div class="route-map">
    <div
      ref="mapEl"
      class="map-canvas"
      role="application"
      aria-label="Map showing the driving route, fuel stations in the corridor, and the optimized stops"
    ></div>
    <div class="map-legend">
      <span class="legend-item"><span class="lg-line"></span>Route</span>
      <span class="legend-item"><span class="lg-stop">1</span>Optimized stop</span>
      <span class="legend-item"><span class="lg-dot"></span>Fuel station</span>
      <span class="legend-item"><span class="lg-endpoint lg-a">A</span>Start</span>
      <span class="legend-item"><span class="lg-endpoint lg-b">B</span>Destination</span>
      <span class="legend-note">Click any marker for details.</span>
    </div>
  </div>
</template>

<style scoped>
.map-canvas {
  width: 100%;
  height: 420px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: #e6edf0;
  z-index: 0;
}

@media (max-width: 700px) {
  .map-canvas {
    height: 320px;
  }
}

.map-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  margin-top: 10px;
  font-size: 0.78rem;
  color: var(--muted);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.lg-line {
  display: inline-block;
  width: 18px;
  height: 4px;
  border-radius: 2px;
  background: #0e6a5b;
}

.lg-stop {
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  font-size: 0.66rem;
  font-weight: 700;
}

.lg-dot {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #2fa894;
  opacity: 0.85;
}

.lg-endpoint {
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  color: #fff;
  font-size: 0.62rem;
  font-weight: 700;
  border: 1.5px solid #fff;
  box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.15);
}

.lg-a {
  background: #0f172a;
}

.lg-b {
  background: #b45309;
}

.legend-note {
  margin-left: auto;
  font-size: 0.72rem;
  color: #7b8794;
}
</style>
