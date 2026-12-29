<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useTripStore } from '@/stores/trip'
import FuelChart from './FuelChart.vue'
import {
  formatGal,
  formatMiles,
  formatMoney,
  formatPricePerGal,
  priceSourceLabel,
} from '@/core/format'
import type { FuelPlan, PlannedStop } from '@/core/types'

const store = useTripStore()
const { planResult, priceCounts } = storeToRefs(store)

const result = computed(() => planResult.value)
const constrained = computed(() => result.value?.constrained ?? null)
const cheapest = computed(() => result.value?.cheapest ?? null)
const naive = computed(() => result.value?.naive ?? null)

const simulatedCount = computed(() => priceCounts.value.demo + priceCounts.value.other)

interface Note {
  tone: 'same' | 'more' | 'muted' | 'save'
  text: string
}

const cheapestNote = computed<Note | null>(() => {
  const c = constrained.value
  const ch = cheapest.value
  if (!c || !ch) return null
  if (!ch.feasible) {
    return {
      tone: 'muted',
      text: ch.reason
        ? `Unconstrained cheapest plan unavailable: ${ch.reason}`
        : 'Unconstrained cheapest plan unavailable.',
    }
  }
  const stopsWord = `${ch.stopCount} stop${ch.stopCount === 1 ? '' : 's'}`
  if (!c.feasible) {
    return {
      tone: 'muted',
      text: `Absolute cheapest with extra stops allowed: ${formatMoney(ch.totalCost)} with ${stopsWord}.`,
    }
  }
  const diff = c.totalCost - ch.totalCost
  if (ch === c || Math.abs(diff) < 0.005) {
    return {
      tone: 'same',
      text: `Matches the unconstrained cheapest plan (${formatMoney(ch.totalCost)} with ${stopsWord}) — the stop limit costs you nothing here.`,
    }
  }
  if (diff > 0) {
    return {
      tone: 'more',
      text: `Unconstrained cheapest (extra stops allowed): ${formatMoney(ch.totalCost)} with ${stopsWord} — ${formatMoney(diff)} less than this stop-limited plan.`,
    }
  }
  return {
    tone: 'same',
    text: `Even cheaper than the unconstrained reference: ${formatMoney(ch.totalCost)} with ${stopsWord}.`,
  }
})

const naiveNote = computed<Note | null>(() => {
  const c = constrained.value
  const n = naive.value
  if (!c || !n) return null
  const stopsWord = `${n.stopCount} stop${n.stopCount === 1 ? '' : 's'}`
  if (!n.feasible) {
    return {
      tone: 'muted',
      text: n.reason
        ? `Fill-up-every-time comparison unavailable: ${n.reason}`
        : 'Fill-up-every-time comparison unavailable.',
    }
  }
  if (!c.feasible) {
    return {
      tone: 'muted',
      text: `Fill-up-every-time baseline: ${formatMoney(n.totalCost)} with ${stopsWord}.`,
    }
  }
  const savings = n.totalCost - c.totalCost
  if (savings > 0.005) {
    const pct = n.totalCost > 0 ? (savings / n.totalCost) * 100 : 0
    return {
      tone: 'save',
      text: `Saves ${formatMoney(savings)} (${pct.toFixed(0)}%) vs a fill-up-every-time plan (${formatMoney(n.totalCost)}, ${stopsWord}, arrives with ${formatGal(n.finalFuelGal, 1)} left in the usable tank).`,
    }
  }
  if (savings < -0.005) {
    return {
      tone: 'muted',
      text: `The fill-up-every-time plan costs ${formatMoney(-savings)} less (${formatMoney(n.totalCost)}, ${stopsWord}) because it can use more stops.`,
    }
  }
  return {
    tone: 'same',
    text: `About the same cost as a fill-up-every-time plan (${formatMoney(n.totalCost)}, ${stopsWord}).`,
  }
})

const altPlans = computed<Array<{ key: string; title: string; plan: FuelPlan }>>(() => {
  const list: Array<{ key: string; title: string; plan: FuelPlan }> = []
  const ch = cheapest.value
  const c = constrained.value
  if (ch && ch !== c && ch.feasible) {
    list.push({
      key: 'cheapest',
      title: 'Cheapest reference (extra stops allowed)',
      plan: ch,
    })
  }
  const n = naive.value
  if (n && n.feasible) {
    list.push({ key: 'naive', title: 'Fill-up-every-time starting from the same tank', plan: n })
  }
  return list
})

function stopAddress(stop: PlannedStop): string {
  return store.pricedStations.find((s) => s.id === stop.stationId)?.address ?? ''
}
</script>

<template>
  <section class="card results-card">
    <div class="card-head">
      <h2>Fueling plan</h2>
      <div v-if="result" class="result-badges">
        <span v-if="priceCounts.manual > 0" class="badge badge-manual">
          {{ priceCounts.manual }} manual price{{ priceCounts.manual === 1 ? '' : 's' }}
        </span>
        <span v-if="priceCounts.live > 0" class="badge badge-live">
          {{ priceCounts.live }} live price{{ priceCounts.live === 1 ? '' : 's' }}
        </span>
        <span v-if="simulatedCount > 0" class="badge badge-demo">
          {{ simulatedCount }} simulated price{{ simulatedCount === 1 ? '' : 's' }}
        </span>
      </div>
    </div>

    <div v-if="!result || !constrained" class="empty-state">
      No route yet. Pick a start and destination to see a fueling plan.
    </div>

    <template v-else>
      <div v-if="!constrained.feasible" class="alert alert-error">
        <strong>No feasible plan within the stop limit ({{ result.maxStops }} stop{{ result.maxStops === 1 ? '' : 's' }}).</strong>
        <p v-if="constrained.reason" class="reason">{{ constrained.reason }}</p>
        <ul class="tips">
          <li>
            Widen the station corridor in Settings (currently
            {{ store.settings.corridorMi }} mi) so more stations qualify.
          </li>
          <li>Allow more stops by raising the stop tolerance or minimum extra stops.</li>
          <li>Check the vehicle's tank, reserve, and starting fuel in Settings.</li>
          <li>Add a waypoint along a long empty stretch so the router finds stations near it.</li>
        </ul>
      </div>

      <template v-else>
        <div class="headline">
          <div>
            <div class="headline-label">Estimated fuel cost at stops</div>
            <div class="headline-cost num">{{ formatMoney(constrained.totalCost) }}</div>
            <div class="muted small">
              <template v-if="constrained.stopCount === 0">
                No fill-up needed — the starting tank covers this trip within your reserve.
              </template>
              <template v-else>
                {{ formatGal(constrained.totalGallons, 2) }} bought across
                {{ constrained.stopCount }} stop{{ constrained.stopCount === 1 ? '' : 's' }}
                (limit {{ result.maxStops }}). Starting tank is not counted.
              </template>
            </div>
          </div>
          <div class="headline-facts">
            <div class="fact">
              <span class="fact-label">Trip</span>
              <strong>{{ formatMiles(result.routeDistanceMi, 0) }}</strong>
            </div>
            <div class="fact">
              <span class="fact-label">Effective MPG</span>
              <strong>{{ result.effectiveMpg.toFixed(1) }}</strong>
            </div>
            <div class="fact">
              <span class="fact-label">Arrive with</span>
              <strong>{{ formatGal(constrained.finalFuelGal, 1) }}</strong>
            </div>
          </div>
        </div>

        <div v-if="constrained.detourMi > 0.05" class="detour-note muted small">
          Includes {{ formatMiles(constrained.detourMi, 1) }} of station detours
          (about {{ formatGal(constrained.detourGal, 1) }} of fuel and
          {{ formatMoney(constrained.detourCostEstimate) }}).
        </div>

        <FuelChart
          :plan="constrained"
          :route-distance-mi="result.routeDistanceMi"
          :start-fuel-gal="result.startFuelUsableGal"
          :usable-capacity-gal="result.usableCapacityGal"
        />

        <div v-if="constrained.stops.length" class="stop-list">
          <h3 class="section-label">Stops in order</h3>
          <ol class="stops">
            <li
              v-for="(stop, i) in constrained.stops"
              :key="stop.stationId"
              class="stop-card"
            >
              <div class="stop-num" aria-hidden="true">{{ i + 1 }}</div>
              <div class="stop-main">
                <div class="stop-top">
                  <span class="stop-name">{{ stop.stationName }}</span>
                  <span class="badge" :class="'src-' + (stop.priceSource ?? 'demo')">
                    {{ priceSourceLabel(stop.priceSource) }}
                  </span>
                </div>
                <div class="stop-sub muted small">
                  Mile {{ Math.round(stop.alongMi) }}<template v-if="stop.detourMi > 0.05">
                    · {{ formatMiles(stop.detourMi, 1) }} detour included</template
                  ><template v-if="stopAddress(stop)"> · {{ stopAddress(stop) }}</template>
                </div>
                <div class="stop-figures small">
                  <span>
                    Buy <strong>{{ formatGal(stop.buyGal, 2) }}</strong> at
                    <strong>{{ formatPricePerGal(stop.price) }}</strong>
                  </span>
                  <span class="dot-sep">
                    Usable fuel {{ formatGal(stop.arriveFuelGal, 1) }} →
                    {{ formatGal(stop.departFuelGal, 1) }}
                  </span>
                </div>
              </div>
              <div class="stop-cost num">{{ formatMoney(stop.cost) }}</div>
            </li>
          </ol>
        </div>
        <div v-else class="alert alert-info zero-stops">
          No fuel stops needed: you start with enough fuel to reach the destination with the
          required reserve.
        </div>

        <div class="compare">
          <h3 class="section-label">How it compares</h3>
          <p v-if="cheapestNote" class="compare-row" :class="'tone-' + cheapestNote.tone">
            {{ cheapestNote.text }}
          </p>
          <p v-if="naiveNote" class="compare-row" :class="'tone-' + naiveNote.tone">
            {{ naiveNote.text }}
          </p>
        </div>

        <details v-if="altPlans.length" class="alts">
          <summary>Show alternative plans</summary>
          <div v-for="alt in altPlans" :key="alt.key" class="alt-block">
            <div class="alt-head">
              <strong>{{ alt.title }}</strong>
              <span class="num">
                {{ formatMoney(alt.plan.totalCost) }} · {{ alt.plan.stopCount }} stop{{
                  alt.plan.stopCount === 1 ? '' : 's'
                }}
              </span>
            </div>
            <ul v-if="alt.plan.stops.length" class="alt-stops">
              <li v-for="stop in alt.plan.stops" :key="stop.stationId">
                <span>
                  {{ stop.stationName }}
                  <span class="muted">(mile {{ Math.round(stop.alongMi) }})</span>
                </span>
                <span class="num">
                  {{ formatGal(stop.buyGal, 2) }} @ {{ formatPricePerGal(stop.price) }} =
                  {{ formatMoney(stop.cost) }}
                </span>
              </li>
            </ul>
            <p v-else class="muted small">No stops needed.</p>
          </div>
        </details>

        <div v-if="result.warnings.length" class="alert alert-warn warnings">
          <strong>Notes</strong>
          <ul>
            <li v-for="(warning, i) in result.warnings" :key="i">{{ warning }}</li>
          </ul>
        </div>
      </template>

      <p class="model-note muted tiny">
        Model: detours are estimated as 2× each station's offset from the route; purchase amounts
        are rounded to 0.01 gal; the starting tank is treated as free. Hover the map pins and
        chart dots for details.
      </p>
    </template>
  </section>
</template>

<style scoped>
.result-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.headline {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
}

.headline-label {
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--muted);
}

.headline-cost {
  font-size: 2.1rem;
  font-weight: 750;
  letter-spacing: -0.02em;
  line-height: 1.15;
  color: var(--accent-strong);
  margin: 2px 0 4px;
}

.headline-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.fact {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 6px 12px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 10px;
}

.fact-label {
  font-size: 0.64rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--muted);
}

.fact strong {
  font-size: 0.92rem;
  font-variant-numeric: tabular-nums;
}

.detour-note {
  margin-top: 8px;
}

.section-label {
  margin: 16px 0 8px;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--muted);
}

.stops {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.stop-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: #fff;
}

.stop-num {
  flex: none;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 0.78rem;
  font-weight: 700;
  margin-top: 1px;
}

.stop-main {
  flex: 1;
  min-width: 0;
}

.stop-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.stop-name {
  font-weight: 650;
  font-size: 0.92rem;
}

.stop-sub {
  margin-top: 2px;
  line-height: 1.35;
}

.stop-figures {
  margin-top: 4px;
  display: flex;
  flex-wrap: wrap;
  gap: 2px 0;
  color: var(--text);
}

.stop-cost {
  margin-left: auto;
  font-weight: 750;
  font-size: 0.95rem;
  color: var(--accent-strong);
  white-space: nowrap;
  padding-top: 2px;
}

.zero-stops {
  margin-top: 14px;
}

.compare {
  margin-top: 2px;
}

.compare-row {
  margin: 0;
  padding: 8px 10px;
  border-radius: 9px;
  font-size: 0.85rem;
  line-height: 1.4;
  border: 1px solid transparent;
}

.compare-row + .compare-row {
  margin-top: 6px;
}

.tone-save {
  background: #e8f6ec;
  border-color: #b6dfc1;
  color: #14532d;
}

.tone-more {
  background: var(--amber-soft);
  border-color: var(--amber-border);
  color: #5f3a00;
}

.tone-same,
.tone-muted {
  background: var(--surface-2);
  border-color: var(--border);
  color: var(--text);
}

.alts {
  margin-top: 12px;
}

.alts summary {
  cursor: pointer;
  font-weight: 650;
  font-size: 0.85rem;
  color: var(--accent-strong);
  padding: 2px 0;
}

.alt-block {
  margin-top: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-2);
}

.alt-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 10px;
  font-size: 0.85rem;
}

.alt-stops {
  list-style: none;
  margin: 6px 0 0;
  padding: 0;
  font-size: 0.8rem;
}

.alt-stops li {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 2px 10px;
  padding: 4px 0;
  border-top: 1px dashed var(--border);
}

.warnings {
  margin-top: 12px;
}

.model-note {
  margin-top: 12px;
  line-height: 1.45;
}

.reason {
  margin-top: 4px;
  font-weight: 600;
}

.tips {
  margin: 6px 0 0;
  padding-left: 18px;
}

.tips li + li {
  margin-top: 2px;
}

@media (max-width: 560px) {
  .headline-cost {
    font-size: 1.8rem;
  }

  .stop-cost {
    font-size: 0.88rem;
  }
}
</style>
