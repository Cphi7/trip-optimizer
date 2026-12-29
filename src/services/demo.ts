import type { RouteData, Station, Waypoint } from '@/core/types'
import raw from './demoData.json'

interface RawDemoData {
  waypoints: Waypoint[]
  route: {
    points: Array<[number, number]>
    distanceMi: number
    durationMin: number
  }
  stations: Station[]
}

const data = raw as unknown as RawDemoData

export interface DemoTrip {
  waypoints: Waypoint[]
  route: RouteData
  stations: Station[]
}

/**
 * Bundled demo trip (Dallas → Amarillo → Albuquerque → Flagstaff → Las Vegas)
 * built from real OSM routing + Overpass station data, so the app is instantly
 * usable without any network calls. Prices are simulated at runtime.
 */
export function createDemoTrip(): DemoTrip {
  return {
    waypoints: data.waypoints.map((w) => ({ ...w })),
    route: {
      points: data.route.points.map(([lat, lng]) => ({ lat, lng })),
      distanceMi: data.route.distanceMi,
      durationMin: data.route.durationMin,
      source: 'demo',
    },
    stations: data.stations.map((s) => ({ ...s })),
  }
}
