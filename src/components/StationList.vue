<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useTripStore } from '@/stores/trip'
import { formatMiles, formatPricePerGal, priceSourceLabel } from '@/core/format'
import type { PricedStation } from '@/core/types'

const PAGE = 50

const store = useTripStore()
const {
  pricedStations,
  planResult,
  stationStatus,
  stationError,
  settings,
  manualPrices,
  priceCounts,
  routeStatus,
} = storeToRefs(store)

const filterText = ref('')
const sortBy = ref<'along' | 'price'>('along')
const visibleCount = ref(PAGE)
const editError = ref('')

const stopNumbers = computed(() => {
  const map = new Map<string, number>()
  const plan = planResult.value?.constrained
  if (plan?.feasible) {
    plan.stops.forEach((stop, i) => map.set(stop.stationId, i + 1))
  }
  return map
})

const filtered = computed<PricedStation[]>(() => {
  const q = filterText.value.trim().toLowerCase()
  let list = pricedStations.value
  if (q) {
    list = list.filter((s) =>
      [s.name, s.brand, s.address].some((v) => v && v.toLowerCase().includes(q)),
    )
  }
  const sorted = [...list]
  if (sortBy.value === 'price') {
    sorted.sort((a, b) => a.price - b.price || a.alongMi - b.alongMi)
  } else {
    sorted.sort((a, b) => a.alongMi - b.alongMi || a.id.localeCompare(b.id))
  }
  return sorted
})

const visible = computed(() => filtered.value.slice(0, visibleCount.value))
const remaining = computed(() => Math.max(0, filtered.value.length - visible.value.length))

watch([filterText, sortBy], () => {
  visibleCount.value = PAGE
})

function manualValue(station: PricedStation): string {
  const value = manualPrices.value[station.id]
  return value === undefined ? '' : String(value)
}

function commitManual(station: PricedStation, event: Event) {
  const input = event.target as HTMLInputElement
  const raw = input.value.trim()
  if (raw === '') {
    editError.value = ''
    store.setManualPrice(station.id, null)
    return
  }
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0.5 || value > 20) {
    editError.value = `Price for ${station.name} must be between $0.50 and $20.00 per gallon.`
    input.value = manualValue(station)
    return
  }
  editError.value = ''
  store.setManualPrice(station.id, value)
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter') {
    event.preventDefault()
    ;(event.target as HTMLInputElement).blur()
  }
}

function clearEditError() {
  editError.value = ''
  store.clearManualPrices()
}
</script>

<template>
  <section class="card station-card">
    <div class="card-head">
      <h2>
        Fuel stations
        <span class="count muted">
          ({{ filtered.length }} of {{ pricedStations.length }} within {{ settings.corridorMi }} mi)
        </span>
      </h2>
      <button
        v-if="priceCounts.manual > 0"
        type="button"
        class="btn btn-ghost btn-sm"
        @click="clearEditError"
      >
        Clear {{ priceCounts.manual }} manual override{{ priceCounts.manual === 1 ? '' : 's' }}
      </button>
    </div>

    <p class="muted small intro">
      Prices are simulated unless marked live or manual. Type your own price per gallon to override
      any station — the plan recalculates immediately. Leave the field blank to clear an override.
    </p>

    <div class="controls">
      <div class="field grow">
        <label for="station-filter" class="sr-only">Filter stations</label>
        <input
          id="station-filter"
          v-model="filterText"
          type="text"
          placeholder="Filter by name, brand, or address…"
          autocomplete="off"
          spellcheck="false"
        />
      </div>
      <div class="field">
        <label for="station-sort" class="sr-only">Sort stations</label>
        <select id="station-sort" v-model="sortBy">
          <option value="along">Along the route</option>
          <option value="price">Lowest price first</option>
        </select>
      </div>
    </div>

    <div v-if="editError" class="alert alert-error edit-error">{{ editError }}</div>

    <div v-if="stationStatus === 'loading' && pricedStations.length === 0" class="status-line list-status">
      <span class="pulse-dot" aria-hidden="true"></span>
      <span>Searching fuel stations along the route…</span>
    </div>

    <div
      v-else-if="stationStatus === 'error' && pricedStations.length === 0"
      class="alert alert-error"
    >
      {{ stationError || 'Station search failed.' }}
      <div class="retry-row">
        <button type="button" class="btn btn-secondary btn-sm" @click="store.findStations()">
          Retry station search
        </button>
      </div>
    </div>

    <div v-else-if="filtered.length === 0" class="empty-state">
      <template v-if="filterText.trim()">
        No stations match “{{ filterText.trim() }}”.
        <div class="retry-row">
          <button type="button" class="btn btn-secondary btn-sm" @click="filterText = ''">
            Clear filter
          </button>
        </div>
      </template>
      <template v-else-if="routeStatus === 'loading'">
        Route is being recalculated — stations will refresh automatically.
      </template>
      <template v-else>
        No fuel stations found within {{ settings.corridorMi }} mi of this route. Try widening the
        corridor in Settings or adjusting the route.
      </template>
    </div>

    <template v-else>
      <div class="station-list">
        <div
          v-for="s in visible"
          :key="s.id"
          class="station-row"
          :class="{ 'is-stop': stopNumbers.has(s.id) }"
        >
          <div class="station-info">
            <div class="station-title">
              <span v-if="stopNumbers.has(s.id)" class="stop-badge">
                Stop {{ stopNumbers.get(s.id) }}
              </span>
              <span class="station-name">{{ s.name }}</span>
              <span class="badge" :class="'src-' + s.priceSource">
                {{ priceSourceLabel(s.priceSource) }}
              </span>
            </div>
            <div class="station-sub muted small">
              Mile {{ Math.round(s.alongMi) }}<template v-if="s.detourMi > 0.05">
                · {{ formatMiles(s.detourMi, 1) }} detour</template
              ><template v-else> · on route</template
              ><template v-if="s.address"> · {{ s.address }}</template>
            </div>
          </div>
          <div class="station-price">
            <span class="price num">{{ formatPricePerGal(s.price) }}</span>
            <span class="per-gal muted tiny">/gal</span>
          </div>
          <div class="station-edit">
            <input
              type="number"
              class="manual-input"
              :value="manualValue(s)"
              placeholder="Set $/gal"
              step="0.001"
              min="0.5"
              max="20"
              inputmode="decimal"
              :aria-label="`Manual price per gallon for ${s.name}`"
              title="Optional manual price per gallon (0.50–20.00). Leave blank to clear."
              @change="commitManual(s, $event)"
              @keydown="onKeydown"
            />
            <button
              v-if="manualPrices[s.id] !== undefined"
              type="button"
              class="btn-icon clear-btn"
              :title="`Clear manual price for ${s.name}`"
              :aria-label="`Clear manual price for ${s.name}`"
              @click="store.setManualPrice(s.id, null)"
            >
              ×
            </button>
          </div>
        </div>
      </div>

      <div v-if="remaining > 0" class="more-row">
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          @click="visibleCount += PAGE"
        >
          Show {{ Math.min(remaining, PAGE) }} more ({{ remaining }} remaining)
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.count {
  font-weight: 500;
  font-size: 0.82rem;
}

.intro {
  margin: -4px 0 10px;
  line-height: 1.4;
}

.controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: flex-end;
}

.controls .grow {
  flex: 1 1 200px;
}

.controls .field:not(.grow) {
  flex: 0 0 auto;
  width: 190px;
}

@media (max-width: 520px) {
  .controls .field:not(.grow) {
    width: 100%;
  }
}

.edit-error {
  margin-top: 8px;
}

.list-status {
  margin-top: 12px;
}

.retry-row {
  margin-top: 8px;
}

.station-list {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.station-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 6px 12px;
  padding: 9px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: #fff;
}

.station-row.is-stop {
  background: #f1faf7;
  border-color: #b9dfd5;
}

.station-info {
  min-width: 0;
}

.station-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.station-name {
  font-weight: 650;
  font-size: 0.9rem;
}

.stop-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--accent);
  color: #fff;
  font-size: 0.68rem;
  font-weight: 700;
  white-space: nowrap;
}

.station-sub {
  margin-top: 2px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.station-price {
  display: flex;
  align-items: baseline;
  gap: 2px;
  white-space: nowrap;
}

.price {
  font-weight: 700;
  font-size: 0.95rem;
}

.station-edit {
  display: flex;
  align-items: center;
  gap: 4px;
}

.manual-input {
  width: 98px;
  padding: 6px 8px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  font-size: 0.84rem;
  background: #fff;
  font-variant-numeric: tabular-nums;
}

.manual-input:focus {
  outline: 2px solid rgba(14, 106, 91, 0.3);
  outline-offset: 1px;
  border-color: var(--accent);
}

.manual-input::placeholder {
  color: #8b98a6;
}

.manual-input::-webkit-outer-spin-button,
.manual-input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.manual-input {
  -moz-appearance: textfield;
  appearance: textfield;
}

.clear-btn {
  flex: none;
}

.more-row {
  margin-top: 12px;
  text-align: center;
}

@media (max-width: 620px) {
  .station-row {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .station-info {
    grid-column: 1 / -1;
  }

  .station-edit {
    justify-self: end;
  }
}
</style>
