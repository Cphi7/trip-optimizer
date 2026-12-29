<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useTripStore } from '@/stores/trip'
import { searchPlaces, type PlaceResult } from '@/services/geocoding'
import type { Waypoint } from '@/core/types'
import { formatDuration, formatMiles } from '@/core/format'

interface DraftRow {
  key: string
  place: Waypoint | null
  text: string
}

interface SuggestionState {
  rowKey: string
  items: PlaceResult[]
  loading: boolean
  error: string
  activeIndex: number
}

const store = useTripStore()
const { route, routeStatus, routeError, stationStatus, stationError, stationProgress } =
  storeToRefs(store)

let keySeq = 0
const nextKey = () => `row-${++keySeq}`

const drafts = ref<DraftRow[]>([])
const suggestions = ref<SuggestionState | null>(null)
const inputEls = new Map<string, HTMLInputElement>()

function newPlaceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `wp-${crypto.randomUUID()}`
  }
  return `wp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function signature(wps: Array<Pick<Waypoint, 'id' | 'label' | 'lat' | 'lng'>>): string {
  return JSON.stringify(wps.map((w) => [w.id, w.label, w.lat, w.lng]))
}

let committedSignature = ''
let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchAbort: AbortController | null = null

function resetDraftsFromStore() {
  drafts.value = store.waypoints.map((w) => ({
    key: nextKey(),
    place: { ...w },
    text: w.label,
  }))
  committedSignature = signature(store.waypoints)
  closeSuggestions()
}

watch(
  () => store.waypoints,
  (wps) => {
    if (signature(wps) !== committedSignature) resetDraftsFromStore()
  },
  { immediate: true, deep: true },
)

const hasIncomplete = computed(() => drafts.value.some((d) => d.place === null))

const isDirty = computed(() => {
  if (hasIncomplete.value) return true
  if (drafts.value.length !== store.waypoints.length) return true
  return drafts.value.some((d, i) => {
    const w = store.waypoints[i]
    if (!w || !d.place) return true
    return (
      d.place.id !== w.id ||
      d.place.lat !== w.lat ||
      d.place.lng !== w.lng ||
      d.place.label !== w.label
    )
  })
})

function commitIfComplete() {
  if (hasIncomplete.value || drafts.value.length < 2) return
  const wps: Waypoint[] = drafts.value.map((d) => ({ ...(d.place as Waypoint) }))
  committedSignature = signature(wps)
  store.setWaypoints(wps)
}

function cancelSearch() {
  if (searchTimer !== undefined) clearTimeout(searchTimer)
  searchTimer = undefined
  searchAbort?.abort()
  searchAbort = null
}

function closeSuggestions() {
  cancelSearch()
  suggestions.value = null
}

async function runSearch(rowKey: string, text: string) {
  const q = text.trim()
  if (q.length < 2) {
    suggestions.value = null
    return
  }
  searchAbort?.abort()
  const controller = new AbortController()
  searchAbort = controller
  suggestions.value = { rowKey, items: [], loading: true, error: '', activeIndex: 0 }
  try {
    const items = await searchPlaces(q, controller.signal)
    if (controller !== searchAbort || controller.signal.aborted) return
    suggestions.value = {
      rowKey,
      items,
      loading: false,
      error: items.length
        ? ''
        : 'No US places matched. Try a city and state, e.g. "Amarillo, TX".',
      activeIndex: 0,
    }
  } catch (err) {
    if (controller.signal.aborted) return
    suggestions.value = {
      rowKey,
      items: [],
      loading: false,
      error: err instanceof Error ? err.message : 'Place search failed.',
      activeIndex: 0,
    }
  }
}

function scheduleSearch(row: DraftRow) {
  cancelSearch()
  const q = row.text.trim()
  if (q.length < 2) {
    suggestions.value = null
    return
  }
  const key = row.key
  suggestions.value = { rowKey: key, items: [], loading: true, error: '', activeIndex: 0 }
  searchTimer = setTimeout(() => {
    searchTimer = undefined
    void runSearch(key, q)
  }, 450)
}

function onInput(row: DraftRow) {
  if (row.place && row.text !== row.place.label) row.place = null
  scheduleSearch(row)
}

function onFocus(row: DraftRow) {
  if (row.place) return
  if (row.text.trim().length >= 2 && !suggestions.value) scheduleSearch(row)
}

function onBlur(rowKey: string) {
  window.setTimeout(() => {
    if (suggestions.value?.rowKey !== rowKey) return
    const active = document.activeElement
    if (!active || !active.closest(`[data-wp-row="${rowKey}"]`)) {
      cancelSearch()
      suggestions.value = null
    }
  }, 180)
}

function selectSuggestion(row: DraftRow, place: PlaceResult) {
  row.place = {
    id: row.place?.id ?? newPlaceId(),
    label: place.label,
    lat: place.lat,
    lng: place.lng,
  }
  row.text = place.label
  closeSuggestions()
  commitIfComplete()
}

function onKeydown(row: DraftRow, event: KeyboardEvent) {
  const s = suggestions.value
  if (event.key === 'ArrowDown' && s && s.rowKey === row.key && s.items.length) {
    event.preventDefault()
    s.activeIndex = Math.min(s.items.length - 1, s.activeIndex + 1)
  } else if (event.key === 'ArrowUp' && s && s.rowKey === row.key && s.items.length) {
    event.preventDefault()
    s.activeIndex = Math.max(0, s.activeIndex - 1)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    if (s && s.rowKey === row.key && s.items.length) {
      const pick = s.items[s.activeIndex] ?? s.items[0]
      if (pick) selectSuggestion(row, pick)
    } else if (row.place) {
      closeSuggestions()
    } else if (row.text.trim().length >= 2) {
      scheduleSearch(row)
    }
  } else if (event.key === 'Escape') {
    closeSuggestions()
  }
}

async function addStop() {
  const insertAt = Math.max(1, drafts.value.length - 1)
  const row: DraftRow = { key: nextKey(), place: null, text: '' }
  drafts.value.splice(insertAt, 0, row)
  closeSuggestions()
  await nextTick()
  inputEls.get(row.key)?.focus()
}

function removeRow(index: number) {
  if (drafts.value.length <= 2) return
  const removed = drafts.value[index]
  drafts.value.splice(index, 1)
  if (removed) {
    inputEls.delete(removed.key)
    if (suggestions.value?.rowKey === removed.key) closeSuggestions()
  }
  commitIfComplete()
}

function moveRow(index: number, dir: -1 | 1) {
  const target = index + dir
  if (target < 0 || target >= drafts.value.length) return
  const arr = drafts.value
  const tmp = arr[index]
  arr[index] = arr[target] as DraftRow
  arr[target] = tmp as DraftRow
  closeSuggestions()
  commitIfComplete()
}

function rowLabel(index: number): string {
  if (index === 0) return 'Start'
  if (index === drafts.value.length - 1) return 'Destination'
  return `Stop ${index}`
}

function setInputEl(key: string, el: unknown) {
  if (el instanceof HTMLInputElement) inputEls.set(key, el)
  else inputEls.delete(key)
}

onBeforeUnmount(() => {
  cancelSearch()
})
</script>

<template>
  <div class="waypoint-editor">
    <ol class="wp-list">
      <li
        v-for="(row, index) in drafts"
        :key="row.key"
        class="wp-row"
        :data-wp-row="row.key"
      >
        <div
          class="wp-index"
          :class="{ 'wp-index-end': index === 0 || index === drafts.length - 1 }"
          aria-hidden="true"
        >
          {{ index === 0 ? 'A' : index === drafts.length - 1 ? 'B' : index }}
        </div>
        <div class="wp-body">
          <label class="field-label" :for="`wp-input-${row.key}`">{{ rowLabel(index) }}</label>
          <div class="wp-input-wrap">
            <input
              :id="`wp-input-${row.key}`"
              :ref="(el) => setInputEl(row.key, el)"
              v-model="row.text"
              type="text"
              class="wp-input"
              :class="{ 'is-valid': row.place, 'is-incomplete': !row.place && row.text.length > 0 }"
              placeholder="Search a US city or place…"
              autocomplete="off"
              spellcheck="false"
              role="combobox"
              aria-autocomplete="list"
              :aria-expanded="suggestions?.rowKey === row.key"
              @input="onInput(row)"
              @focus="onFocus(row)"
              @blur="onBlur(row.key)"
              @keydown="onKeydown(row, $event)"
            />
            <span v-if="row.place" class="wp-ok">Set</span>
          </div>
          <div
            v-if="suggestions && suggestions.rowKey === row.key"
            class="wp-suggest"
            role="listbox"
          >
            <div v-if="suggestions.loading" class="wp-suggest-note">Searching…</div>
            <div v-else-if="suggestions.error" class="wp-suggest-note wp-suggest-error">
              {{ suggestions.error }}
            </div>
            <template v-else>
              <button
                v-for="(item, i) in suggestions.items"
                :key="`${item.lat},${item.lng},${i}`"
                type="button"
                class="wp-suggest-item"
                :class="{ 'is-active': i === suggestions.activeIndex }"
                role="option"
                :aria-selected="i === suggestions.activeIndex"
                @mousedown.prevent="selectSuggestion(row, item)"
                @mouseenter="suggestions.activeIndex = i"
              >
                <span class="wp-suggest-label">{{ item.label }}</span>
                <span class="wp-suggest-detail">{{ item.detail }}</span>
              </button>
            </template>
          </div>
        </div>
        <div class="wp-actions">
          <button
            type="button"
            class="btn-icon"
            title="Move stop up"
            aria-label="Move stop up"
            :disabled="index === 0"
            @click="moveRow(index, -1)"
          >
            ↑
          </button>
          <button
            type="button"
            class="btn-icon"
            title="Move stop down"
            aria-label="Move stop down"
            :disabled="index === drafts.length - 1"
            @click="moveRow(index, 1)"
          >
            ↓
          </button>
          <button
            type="button"
            class="btn-icon"
            title="Remove stop"
            aria-label="Remove stop"
            :disabled="drafts.length <= 2"
            @click="removeRow(index)"
          >
            ×
          </button>
        </div>
      </li>
    </ol>

    <button type="button" class="btn btn-secondary btn-sm wp-add" @click="addStop">
      + Add stop
    </button>

    <div v-if="hasIncomplete" class="alert alert-warn draft-warning">
      <span>
        Pick each place from the search suggestions to update the route. The map and plan keep the
        previous trip until every stop is set.
      </span>
      <button v-if="isDirty" type="button" class="btn btn-ghost btn-sm" @click="resetDraftsFromStore">
        Discard edits
      </button>
    </div>

    <div class="route-panel">
      <div v-if="routeStatus === 'loading'" class="status-line">
        <span class="pulse-dot" aria-hidden="true"></span>
        <span>Computing driving route…</span>
      </div>

      <template v-else-if="routeStatus === 'ready' && route">
        <div class="route-chips">
          <span class="chip">
            <span class="chip-label">Distance</span>
            <strong>{{ formatMiles(route.distanceMi, 0) }}</strong>
          </span>
          <span class="chip">
            <span class="chip-label">Drive time</span>
            <strong>{{ formatDuration(route.durationMin) }}</strong>
          </span>
          <span class="chip">
            <span class="chip-label">Route data</span>
            <strong>{{ route.source === 'demo' ? 'Bundled demo' : 'OSRM live' }}</strong>
          </span>
        </div>

        <div v-if="stationStatus === 'loading'" class="status-line station-status">
          <span class="pulse-dot" aria-hidden="true"></span>
          <span>{{ stationProgress || 'Searching fuel stations…' }}</span>
        </div>
        <div v-else-if="stationStatus === 'error'" class="alert alert-error station-error">
          <div>{{ stationError || 'Station search failed.' }}</div>
          <button
            type="button"
            class="btn btn-secondary btn-sm retry-btn"
            @click="store.findStations()"
          >
            Retry station search
          </button>
        </div>
      </template>

      <div v-if="routeStatus === 'error'" class="alert alert-error">{{ routeError }}</div>

      <div class="route-actions">
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          :disabled="routeStatus !== 'ready' || stationStatus === 'loading'"
          @click="store.findStations()"
        >
          Refresh stations
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="routeStatus === 'loading' || stationStatus === 'loading'"
          @click="store.loadDemoTrip()"
        >
          Load demo trip
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wp-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.wp-row {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) auto;
  gap: 8px;
  align-items: start;
}

.wp-index {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent-strong);
  border: 1px solid #b9dfd5;
  display: grid;
  place-items: center;
  font-size: 0.78rem;
  font-weight: 700;
  margin-top: 19px;
}

.wp-index-end {
  background: #e9eef3;
  color: #334155;
  border-color: var(--border-strong);
  font-size: 0.7rem;
}

.wp-body {
  position: relative;
  min-width: 0;
}

.wp-input-wrap {
  position: relative;
}

.wp-input {
  width: 100%;
  padding: 8px 48px 8px 10px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: #fff;
  font-size: 0.9rem;
}

.wp-input:focus {
  outline: 2px solid rgba(14, 106, 91, 0.3);
  outline-offset: 1px;
  border-color: var(--accent);
}

.wp-input.is-valid {
  border-color: #8ec8b8;
  background: #fbfefd;
}

.wp-input.is-incomplete {
  border-color: var(--amber-border);
  background: #fffdf7;
}

.wp-ok {
  position: absolute;
  right: 7px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 0.68rem;
  font-weight: 700;
  color: var(--accent-strong);
  background: var(--accent-soft);
  border: 1px solid #bfe0d8;
  padding: 1px 6px;
  border-radius: 999px;
  pointer-events: none;
}

.wp-suggest {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 40;
  background: #fff;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.16);
  max-height: 290px;
  overflow-y: auto;
  padding: 4px;
}

.wp-suggest-note {
  padding: 8px 9px;
  font-size: 0.8rem;
  color: var(--muted);
}

.wp-suggest-error {
  color: var(--danger);
}

.wp-suggest-item {
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: 100%;
  text-align: left;
  border: none;
  background: transparent;
  padding: 7px 8px;
  border-radius: 7px;
  cursor: pointer;
}

.wp-suggest-item.is-active {
  background: var(--accent-soft);
}

.wp-suggest-label {
  font-size: 0.86rem;
  font-weight: 650;
}

.wp-suggest-detail {
  font-size: 0.73rem;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.wp-actions {
  display: flex;
  gap: 4px;
  margin-top: 19px;
}

.wp-add {
  margin-top: 10px;
}

.draft-warning {
  margin-top: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.route-panel {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed var(--border);
}

.route-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chip {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 6px 10px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 9px;
}

.chip-label {
  font-size: 0.66rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--muted);
}

.chip strong {
  font-size: 0.86rem;
}

.station-status {
  margin-top: 10px;
}

.station-error {
  margin-top: 10px;
}

.retry-btn {
  margin-top: 8px;
}

.route-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 10px;
}

.route-panel > .alert {
  margin-top: 10px;
}
</style>
