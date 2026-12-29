<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useTripStore } from '@/stores/trip'
import { effectiveMpg, startUsableFuel, usableCapacity } from '@/core/fuel'
import type { FuelGrade, PriceBasis, VehicleProfile } from '@/core/types'

type NumericField =
  | 'tankGal'
  | 'reserveGal'
  | 'baseMpg'
  | 'loadAdjustPct'
  | 'startFuelGal'
  | 'endAboveReserveGal'

const store = useTripStore()
const { vehicle } = storeToRefs(store)

const effMpg = computed(() => effectiveMpg(vehicle.value))
const usable = computed(() => usableCapacity(vehicle.value))
const startUsable = computed(() => startUsableFuel(vehicle.value))
const rangeMi = computed(() => effMpg.value * usable.value)

const fuelGrades: Array<{ value: FuelGrade; label: string }> = [
  { value: 'regular', label: 'Regular (87)' },
  { value: 'midgrade', label: 'Midgrade (88–90)' },
  { value: 'premium', label: 'Premium (91–93)' },
  { value: 'diesel', label: 'Diesel' },
]

const priceBases: Array<{ value: PriceBasis; label: string }> = [
  { value: 'credit', label: 'Credit card price' },
  { value: 'cash', label: 'Cash price' },
]

function onName(event: Event) {
  const input = event.target as HTMLInputElement
  store.setVehicle({ name: input.value })
  input.value = store.vehicle.name
}

function onNumber(field: NumericField, event: Event) {
  const input = event.target as HTMLInputElement
  const raw = input.value.trim()
  if (raw !== '' && Number.isFinite(input.valueAsNumber)) {
    const patch: Partial<VehicleProfile> = {}
    patch[field] = input.valueAsNumber
    store.setVehicle(patch)
  }
  input.value = String(store.vehicle[field])
}

function onGrade(event: Event) {
  store.setVehicle({ fuelGrade: (event.target as HTMLSelectElement).value as FuelGrade })
}

function onBasis(event: Event) {
  store.setVehicle({ priceBasis: (event.target as HTMLSelectElement).value as PriceBasis })
}
</script>

<template>
  <div class="vehicle-form">
    <div class="field">
      <label for="vf-name">Vehicle name</label>
      <input
        id="vf-name"
        type="text"
        :value="vehicle.name"
        maxlength="80"
        autocomplete="off"
        @change="onName"
      />
    </div>

    <div class="field-row">
      <div class="field">
        <label for="vf-tank">Tank size (gal)</label>
        <input
          id="vf-tank"
          type="number"
          step="0.1"
          min="1"
          max="200"
          inputmode="decimal"
          :value="vehicle.tankGal"
          @change="onNumber('tankGal', $event)"
        />
      </div>
      <div class="field">
        <label for="vf-reserve">Reserve held back (gal)</label>
        <input
          id="vf-reserve"
          type="number"
          step="0.1"
          min="0"
          :max="vehicle.tankGal"
          inputmode="decimal"
          :value="vehicle.reserveGal"
          @change="onNumber('reserveGal', $event)"
        />
      </div>
    </div>

    <div class="field-row field-row-3">
      <div class="field">
        <label for="vf-mpg">Highway MPG (unloaded)</label>
        <input
          id="vf-mpg"
          type="number"
          step="0.1"
          min="1"
          max="150"
          inputmode="decimal"
          :value="vehicle.baseMpg"
          @change="onNumber('baseMpg', $event)"
        />
      </div>
      <div class="field">
        <label for="vf-load">Load adjustment (%)</label>
        <input
          id="vf-load"
          type="number"
          step="1"
          min="-60"
          max="40"
          inputmode="decimal"
          :value="vehicle.loadAdjustPct"
          @change="onNumber('loadAdjustPct', $event)"
        />
      </div>
      <div class="field">
        <label for="vf-start">Fuel in tank at start (gal)</label>
        <input
          id="vf-start"
          type="number"
          step="0.1"
          min="0"
          :max="vehicle.tankGal"
          inputmode="decimal"
          :value="vehicle.startFuelGal"
          @change="onNumber('startFuelGal', $event)"
        />
      </div>
    </div>

    <div class="field-row field-row-3">
      <div class="field">
        <label for="vf-grade">Fuel grade</label>
        <select id="vf-grade" :value="vehicle.fuelGrade" @change="onGrade">
          <option v-for="g in fuelGrades" :key="g.value" :value="g.value">{{ g.label }}</option>
        </select>
      </div>
      <div class="field">
        <label for="vf-basis">Price basis</label>
        <select id="vf-basis" :value="vehicle.priceBasis" @change="onBasis">
          <option v-for="b in priceBases" :key="b.value" :value="b.value">{{ b.label }}</option>
        </select>
      </div>
      <div class="field">
        <label for="vf-end">Need on arrival (gal above reserve)</label>
        <input
          id="vf-end"
          type="number"
          step="0.1"
          min="0"
          :max="vehicle.tankGal"
          inputmode="decimal"
          :value="vehicle.endAboveReserveGal"
          @change="onNumber('endAboveReserveGal', $event)"
        />
      </div>
    </div>

    <div class="vf-summary">
      <div class="vf-stat">
        <span class="vf-label">Effective MPG</span>
        <strong>{{ effMpg.toFixed(1) }}</strong>
      </div>
      <div class="vf-stat">
        <span class="vf-label">Usable tank</span>
        <strong>{{ usable.toFixed(1) }} gal</strong>
      </div>
      <div class="vf-stat">
        <span class="vf-label">Full-tank range</span>
        <strong>{{ Math.round(rangeMi) }} mi</strong>
      </div>
      <div class="vf-stat">
        <span class="vf-label">Usable at start</span>
        <strong>{{ startUsable.toFixed(1) }} gal</strong>
      </div>
    </div>

    <p class="muted small vf-note">
      Effective MPG = highway MPG × (1 + load adjustment). Only fuel above the reserve is used for
      planning; the reserve stays in the tank as a safety buffer. The arrival requirement is extra
      fuel you want left above the reserve at the destination.
    </p>

    <div v-if="startUsable <= 0.001" class="alert alert-warn">
      The starting fuel is at or below the reserve, so the plan treats the usable starting fuel as
      zero — the first stop will be soon.
    </div>
    <div v-if="vehicle.endAboveReserveGal > usable + 0.001" class="alert alert-warn">
      The required arrival fuel is larger than the usable tank (tank minus reserve), so no plan can
      be feasible. Lower the arrival requirement or raise the tank size / lower the reserve.
    </div>

    <div class="vf-actions">
      <button type="button" class="btn btn-secondary btn-sm" @click="store.resetVehicleDefaults()">
        Reset to 2025 RAV4 Hybrid defaults
      </button>
    </div>
  </div>
</template>

<style scoped>
.vehicle-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.vf-summary {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

@media (max-width: 640px) {
  .vf-summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.vf-stat {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 8px 10px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 10px;
}

.vf-label {
  font-size: 0.66rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--muted);
}

.vf-stat strong {
  font-size: 0.94rem;
  font-variant-numeric: tabular-nums;
}

.vf-note {
  line-height: 1.45;
}

.vf-actions {
  display: flex;
  justify-content: flex-start;
}
</style>
