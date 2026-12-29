<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useTripStore } from '@/stores/trip'
import VehicleForm from '@/components/VehicleForm.vue'

const store = useTripStore()
const {
  settings,
  liveStatus,
  liveMessage,
  priceCounts,
  livePrices,
  useLivePrices,
  apiKey,
  routeStatus,
  stationStatus,
} = storeToRefs(store)

const corridorOptions = [0.25, 0.5, 1.0, 2.0]
const corridorIsPreset = computed(() => corridorOptions.includes(settings.value.corridorMi))

const rulePreview = computed(() => {
  const p = store.planResult
  if (!p) return ''
  if (p.minStops === 0) {
    return 'Current route: the starting tank covers it, so the stop limit is 0.'
  }
  const base = p.minStops
  const tol = settings.value.stopTolerancePct
  const extra = Math.max(
    settings.value.minExtraStops,
    Math.floor((tol / 100) * base),
  )
  const limit = base + extra
  return `Current route: N_min = ${base} → limit ${base} + max(${settings.value.minExtraStops}, floor(${tol}% × ${base})) = ${limit} stop${limit === 1 ? '' : 's'}.`
})

function onCorridor(event: Event) {
  store.setSettings({ corridorMi: Number((event.target as HTMLSelectElement).value) })
}

function onTolerance(event: Event) {
  const input = event.target as HTMLInputElement
  if (input.value.trim() !== '' && Number.isFinite(input.valueAsNumber)) {
    store.setSettings({ stopTolerancePct: input.valueAsNumber })
  }
  input.value = String(store.settings.stopTolerancePct)
}

function onMinExtra(event: Event) {
  const input = event.target as HTMLInputElement
  if (input.value.trim() !== '' && Number.isFinite(input.valueAsNumber)) {
    store.setSettings({ minExtraStops: input.valueAsNumber })
  }
  input.value = String(store.settings.minExtraStops)
}

const showKey = ref(false)

function onApiKeyInput(event: Event) {
  store.setApiKey((event.target as HTMLInputElement).value)
}

function onToggleLive(event: Event) {
  store.setUseLivePrices((event.target as HTMLInputElement).checked)
}

async function onRefreshLive() {
  store.useLivePrices = true
  await store.refreshLivePrices()
}

const liveCount = computed(() => Object.keys(livePrices.value).length)

const dataMessage = ref<{ kind: 'success' | 'error'; text: string } | null>(null)
const importing = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

function downloadExport() {
  const blob = new Blob([store.exportData()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `trip-optimizer-${new Date().toISOString().slice(0, 10)}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  dataMessage.value = {
    kind: 'success',
    text: 'Exported trip JSON. Your API key and live price snapshots are not included.',
  }
}

function chooseImport() {
  fileInput.value?.click()
}

async function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  importing.value = true
  dataMessage.value = null
  try {
    const text = await file.text()
    await store.importData(text)
    if (store.routeStatus === 'error') {
      dataMessage.value = {
        kind: 'error',
        text: `Trip imported, but the route could not be recalculated: ${store.routeError}`,
      }
    } else if (store.stationStatus === 'error') {
      dataMessage.value = {
        kind: 'error',
        text: `Trip imported and route calculated, but the station search failed: ${store.stationError}`,
      }
    } else {
      const overrides = Object.keys(store.manualPrices).length
      dataMessage.value = {
        kind: 'success',
        text: `Imported ${store.waypoints.length} places, vehicle, optimizer rules, and ${overrides} manual price override${overrides === 1 ? '' : 's'}. The route and stations were refreshed.`,
      }
    }
  } catch (err) {
    dataMessage.value = {
      kind: 'error',
      text: err instanceof Error ? err.message : 'Import failed.',
    }
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <div class="settings-wrap stack">
    <header class="page-head">
      <h1>Settings</h1>
      <p class="muted">
        Tune your vehicle, how many stops the optimizer may use, optional live prices, and backups.
        Everything is saved in this browser only.
      </p>
    </header>

    <section class="card">
      <div class="card-head">
        <h2>Vehicle</h2>
        <span class="head-sub">Defaults match a loaded 2025 Toyota RAV4 Hybrid AWD</span>
      </div>
      <VehicleForm />
    </section>

    <section class="card">
      <div class="card-head">
        <h2>Optimizer rules</h2>
      </div>
      <div class="settings-grid">
        <div class="field">
          <label for="st-corridor">Station corridor (mi from route)</label>
          <select id="st-corridor" :value="String(settings.corridorMi)" @change="onCorridor">
            <option v-for="v in corridorOptions" :key="v" :value="String(v)">
              {{
                v === 0.5
                  ? '0.5 mi (default)'
                  : v === 0.25
                    ? '0.25 mi (tight)'
                    : `${v} mi`
              }}
            </option>
            <option v-if="!corridorIsPreset" :value="String(settings.corridorMi)">
              {{ settings.corridorMi }} mi (custom)
            </option>
          </select>
          <span class="field-hint">
            Stations farther than this perpendicular distance are ignored. Detours are estimated as
            2× the offset and included in fuel burn.
          </span>
        </div>
        <div class="field">
          <label for="st-tol">Stop tolerance (% of minimum stops)</label>
          <input
            id="st-tol"
            type="number"
            step="5"
            min="0"
            max="100"
            inputmode="numeric"
            :value="settings.stopTolerancePct"
            @change="onTolerance"
          />
          <span class="field-hint">
            Extra stops allowed as a percentage of the minimum needed. Default 25%.
          </span>
        </div>
        <div class="field">
          <label for="st-extra">Minimum extra stops</label>
          <input
            id="st-extra"
            type="number"
            step="1"
            min="0"
            max="10"
            inputmode="numeric"
            :value="settings.minExtraStops"
            @change="onMinExtra"
          />
          <span class="field-hint">
            Always allow at least this many additional stops (the max() part of the cap). Default 1.
          </span>
        </div>
      </div>

      <div class="rule-box">
        <p class="small">
          <strong>Stop cap:</strong> N_min + max(min extra stops, floor(tolerance × N_min)), where
          N_min is the fewest fill-ups the tank allows. With the default 25% tolerance, 2 minimum
          stops → 3 allowed; 8 minimum stops → 10 allowed.
        </p>
        <p v-if="rulePreview" class="small rule-current">{{ rulePreview }}</p>
      </div>

      <div class="card-actions">
        <button type="button" class="btn btn-secondary btn-sm" @click="store.resetSettings()">
          Reset optimizer rules
        </button>
      </div>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>Live prices (optional)</h2>
        <span class="head-sub">Scrappa GasBuddy API</span>
      </div>
      <p class="muted small section-intro">
        Without a key the app uses clearly labelled simulated prices plus your manual overrides.
        Add a Scrappa API key to fetch real prices: 1 credit per area query, 500 free credits per
        month, and one refresh uses at most 60 queries (station clusters about every 25 mi).
      </p>

      <div class="field">
        <label for="st-api">Scrappa API key</label>
        <div class="key-row">
          <input
            id="st-api"
            :type="showKey ? 'text' : 'password'"
            :value="apiKey"
            placeholder="Paste your Scrappa API key"
            autocomplete="off"
            spellcheck="false"
            @input="onApiKeyInput"
          />
          <button type="button" class="btn btn-secondary btn-sm" @click="showKey = !showKey">
            {{ showKey ? 'Hide' : 'Show' }}
          </button>
        </div>
        <span class="field-hint">
          Stored in this browser's local storage only and never included in exported trip files.
          Keys come from scrappa.co.
        </span>
      </div>

      <label class="checkbox-row live-toggle">
        <input type="checkbox" :checked="useLivePrices" @change="onToggleLive" />
        <span>
          Use live prices: matched stations replace simulated prices; unmatched stations keep
          simulated or manual prices.
        </span>
      </label>

      <div class="live-actions">
        <button
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="
            liveStatus === 'loading' || stationStatus === 'loading' || routeStatus !== 'ready'
          "
          @click="onRefreshLive"
        >
          {{ liveStatus === 'loading' ? 'Fetching live prices…' : 'Refresh live prices' }}
        </button>
        <button
          v-if="liveCount > 0 || liveStatus === 'ready' || liveStatus === 'error'"
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="liveStatus === 'loading'"
          @click="store.clearLivePrices()"
        >
          Clear live prices
        </button>
      </div>

      <div v-if="liveStatus === 'loading'" class="alert alert-info live-msg">
        <span class="status-line">
          <span class="pulse-dot" aria-hidden="true"></span>
          <span>{{ liveMessage }}</span>
        </span>
      </div>
      <div v-else-if="liveStatus === 'error'" class="alert alert-error live-msg">
        {{ liveMessage }}
      </div>
      <div v-else-if="liveStatus === 'ready'" class="alert alert-info live-msg">
        {{ liveMessage }}
      </div>

      <p class="muted small live-stats">
        Current prices in the corridor: {{ priceCounts.manual }} manual, {{ priceCounts.live }} live,
        {{ priceCounts.demo + priceCounts.other }} simulated.
      </p>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>Backup &amp; transfer</h2>
      </div>
      <p class="muted small section-intro">
        Export a JSON file with your waypoints, vehicle, optimizer rules, and manual price
        overrides. API keys and live price snapshots are never exported. Importing replaces the
        current trip and settings; your API key stays as it is.
      </p>
      <div class="data-actions">
        <button type="button" class="btn btn-secondary" @click="downloadExport">
          Export trip JSON
        </button>
        <button type="button" class="btn btn-secondary" :disabled="importing" @click="chooseImport">
          {{ importing ? 'Importing…' : 'Import trip JSON' }}
        </button>
        <input
          ref="fileInput"
          type="file"
          accept=".json,application/json"
          class="sr-only"
          tabindex="-1"
          @change="onFileChange"
        />
      </div>
      <div
        v-if="dataMessage"
        class="alert data-msg"
        :class="dataMessage.kind === 'success' ? 'alert-success' : 'alert-error'"
      >
        {{ dataMessage.text }}
      </div>
    </section>
  </div>
</template>

<style scoped>
.settings-wrap {
  max-width: 960px;
  margin: 0 auto;
}

.page-head h1 {
  font-size: 1.5rem;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.page-head p {
  margin-top: 4px;
  max-width: 720px;
  line-height: 1.45;
}

.settings-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 820px) {
  .settings-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.rule-box {
  margin-top: 12px;
  padding: 10px 12px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 10px;
  line-height: 1.45;
}

.rule-current {
  margin-top: 4px;
  color: var(--accent-strong);
  font-weight: 650;
}

.card-actions {
  margin-top: 12px;
}

.section-intro {
  margin: -4px 0 12px;
  line-height: 1.5;
}

.key-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.key-row input {
  flex: 1;
  min-width: 0;
}

.live-toggle {
  margin-top: 12px;
}

.live-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.live-msg {
  margin-top: 10px;
}

.live-stats {
  margin-top: 10px;
}

.data-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.data-msg {
  margin-top: 10px;
}
</style>
