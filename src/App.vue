<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useTripStore } from '@/stores/trip'

const store = useTripStore()
const { tripMode } = storeToRefs(store)
</script>

<template>
  <header class="topbar">
    <div class="topbar-inner">
      <RouterLink to="/" class="brand" aria-label="Trip Optimizer home">
        <span class="brand-mark" aria-hidden="true">TO</span>
        <span class="brand-text">
          <span class="brand-name">Trip Optimizer</span>
          <span class="brand-sub">fuel stops, optimized for cost</span>
        </span>
      </RouterLink>
      <nav class="topnav" aria-label="Main navigation">
        <RouterLink to="/" class="nav-link">Plan</RouterLink>
        <RouterLink to="/settings" class="nav-link">Settings</RouterLink>
        <span
          class="mode-pill"
          :class="tripMode === 'demo' ? 'mode-demo' : 'mode-custom'"
          :title="
            tripMode === 'demo'
              ? 'You are viewing the bundled demo trip with simulated prices'
              : 'Your own route'
          "
        >
          {{ tripMode === 'demo' ? 'Demo' : 'My trip' }}
        </span>
      </nav>
    </div>
  </header>

  <main class="app-main">
    <RouterView />
  </main>

  <footer class="app-footer">
    <p>
      Road routing from OSRM / OpenStreetMap. Stations from OpenStreetMap via Overpass. Optional
      live prices from Scrappa. Simulated prices are clearly labelled. Everything stays in this
      browser — no account, no server.
    </p>
  </footer>
</template>
