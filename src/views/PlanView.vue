<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { RouterLink } from 'vue-router'
import { useTripStore } from '@/stores/trip'
import WaypointEditor from '@/components/WaypointEditor.vue'
import RouteMap from '@/components/RouteMap.vue'
import ResultsPanel from '@/components/ResultsPanel.vue'
import StationList from '@/components/StationList.vue'
import { formatGal, formatMiles } from '@/core/format'
import type { FuelGrade } from '@/core/types'

const store = useTripStore()
const {
  vehicle,
  settings,
  effectiveMpgValue,
  usableCapacityGal,
  startFuelUsableGal,
  priceCounts,
  route,
} = storeToRefs(store)

const rangeMi = computed(() => effectiveMpgValue.value * usableCapacityGal.value)

const gradeLabels: Record<FuelGrade, string> = {
  regular: 'Regular',
  midgrade: 'Midgrade',
  premium: 'Premium',
  diesel: 'Diesel',
}
</script>

<template>
  <div class="plan-layout">
    <aside class="plan-side stack">
      <section class="card">
        <div class="card-head">
          <h2>Your trip</h2>
          <span class="head-sub">{{ store.waypoints.length }} places</span>
        </div>
        <WaypointEditor />
      </section>

      <section class="card">
        <div class="card-head">
          <h2>Vehicle &amp; prices</h2>
          <RouterLink to="/settings" class="btn btn-ghost btn-sm">Edit settings</RouterLink>
        </div>
        <div class="veh-name">{{ vehicle.name }}</div>
        <div class="veh-grid">
          <div class="stat">
            <span class="stat-label">Effective MPG</span>
            <strong>{{ effectiveMpgValue.toFixed(1) }}</strong>
          </div>
          <div class="stat">
            <span class="stat-label">Usable tank</span>
            <strong>{{ formatGal(usableCapacityGal, 1) }}</strong>
          </div>
          <div class="stat">
            <span class="stat-label">Full-tank range</span>
            <strong>{{ formatMiles(rangeMi, 0) }}</strong>
          </div>
          <div class="stat">
            <span class="stat-label">Start usable</span>
            <strong>{{ formatGal(startFuelUsableGal, 1) }}</strong>
          </div>
        </div>
        <div class="price-mix">
          <span v-if="priceCounts.manual > 0" class="badge badge-manual">
            {{ priceCounts.manual }} manual
          </span>
          <span v-if="priceCounts.live > 0" class="badge badge-live">
            {{ priceCounts.live }} live
          </span>
          <span v-if="priceCounts.demo + priceCounts.other > 0" class="badge badge-demo">
            {{ priceCounts.demo + priceCounts.other }} simulated
          </span>
        </div>
        <p class="muted small meta-line">
          {{ gradeLabels[vehicle.fuelGrade] }} ·
          {{ vehicle.priceBasis === 'credit' ? 'credit-card price' : 'cash price' }} · corridor
          {{ settings.corridorMi }} mi · stop cap = minimum + max({{ settings.minExtraStops }},
          floor({{ settings.stopTolerancePct }}% × minimum))
        </p>
      </section>
    </aside>

    <div class="plan-main stack">
      <section class="card map-card">
        <div class="card-head">
          <h2>Route map</h2>
          <span class="head-sub">
            {{ store.tripTitle }}<template v-if="route"> · {{ formatMiles(route.distanceMi, 0) }}</template>
          </span>
        </div>
        <RouteMap />
      </section>

      <ResultsPanel />
      <StationList />
    </div>
  </div>
</template>

<style scoped>
.veh-name {
  font-weight: 650;
  font-size: 0.95rem;
  margin-bottom: 8px;
}

.veh-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.stat {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 8px 10px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 10px;
}

.stat-label {
  font-size: 0.66rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--muted);
}

.stat strong {
  font-size: 0.94rem;
  font-variant-numeric: tabular-nums;
}

.price-mix {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.meta-line {
  margin-top: 10px;
  line-height: 1.45;
}
</style>
