import { LatLon, STEYN_CITY_ORIGIN } from '../geo/GeoProjection';

export interface SearchResult {
  label: string;
  subtitle: string;
  lat: number;
  lon: number;
  plotId?: string;
}

export interface SteynCityPlot {
  id: string;
  title: string;
  precinct: string;
  areaSqm: number;
  widthM: number;
  depthM: number;
  slope: string;
  priceZar: string;
  status: 'available' | 'reserved' | 'sold';
  /** Offset in local meters from Steyn City origin */
  localX: number;
  localZ: number;
  rotationDeg: number;
}

export const CURATED_PLOTS: SteynCityPlot[] = [
  {
    id: 'plot-412',
    title: 'PLOT 412 • THE RESERVE',
    precinct: 'The Reserve • Parkland Precinct',
    areaSqm: 1850,
    widthM: 46,
    depthM: 40,
    slope: 'Gentle North-Facing Slope',
    priceZar: 'ZAR 6,850,000',
    status: 'available',
    localX: 0,
    localZ: 0,
    rotationDeg: -18,
  },
  {
    id: 'plot-413',
    title: 'PLOT 413 • THE RESERVE',
    precinct: 'The Reserve • Parkland Precinct',
    areaSqm: 1620,
    widthM: 42,
    depthM: 38.5,
    slope: 'Level Fairway Edge',
    priceZar: 'ZAR 6,150,000',
    status: 'available',
    localX: -48,
    localZ: 15,
    rotationDeg: -18,
  },
  {
    id: 'plot-415',
    title: 'PLOT 415 • THE RESERVE',
    precinct: 'The Reserve • Boulevard View',
    areaSqm: 1740,
    widthM: 44,
    depthM: 39.5,
    slope: 'Elevated Ridge Stand',
    priceZar: 'ZAR 6,490,000',
    status: 'reserved',
    localX: -62,
    localZ: -38,
    rotationDeg: -18,
  },
  {
    id: 'plot-411',
    title: 'PLOT 411 • THE RESERVE',
    precinct: 'The Reserve • Golf Course Border',
    areaSqm: 1980,
    widthM: 48,
    depthM: 41.2,
    slope: 'North-East Golf Vista',
    priceZar: 'ZAR 7,400,000',
    status: 'sold',
    localX: 48,
    localZ: -16,
    rotationDeg: -18,
  },
  {
    id: 'plot-418',
    title: 'PLOT 418 • CITY CENTRE EDGE',
    precinct: 'Lagoon & Parkland Vista',
    areaSqm: 1450,
    widthM: 38,
    depthM: 38,
    slope: 'Prime Corner Stand',
    priceZar: 'ZAR 5,950,000',
    status: 'available',
    localX: 64,
    localZ: 42,
    rotationDeg: 12,
  },
];

/**
 * Searches curated Steyn City stands first, then queries OpenStreetMap Nominatim
 * biased to Steyn City / Fourways / Johannesburg so users can type any real street address.
 */
export async function searchAddressOrPlot(query: string): Promise<SearchResult[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const results: SearchResult[] = [];

  // 1. Curated Steyn City stands
  for (const p of CURATED_PLOTS) {
    if (
      p.title.toLowerCase().includes(q) ||
      p.precinct.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      'steyn city'.includes(q)
    ) {
      results.push({
        label: p.title,
        subtitle: `${p.areaSqm.toLocaleString()} m² • ${p.status.toUpperCase()} • ${p.priceZar}`,
        lat: STEYN_CITY_ORIGIN.lat + p.localZ / 111320,
        lon: STEYN_CITY_ORIGIN.lon + p.localX / (111320 * Math.cos((STEYN_CITY_ORIGIN.lat * Math.PI) / 180)),
        plotId: p.id,
      });
    }
  }

  // 2. Live Nominatim geocoder (South Africa / Johannesburg)
  try {
    const searchQuery = q.includes('south africa') || q.includes('johannesburg')
      ? query.trim()
      : `${query.trim()}, Johannesburg, South Africa`;
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=za&q=${encodeURIComponent(
      searchQuery
    )}`;
    const resp = await fetch(url, {
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const data = (await resp.json()) as Array<{
        display_name: string;
        lat: string;
        lon: string;
        type?: string;
      }>;
      for (const item of data) {
        const parts = item.display_name.split(',');
        results.push({
          label: parts.slice(0, 2).join(',').trim(),
          subtitle: parts.slice(2, 5).join(',').trim() || 'Johannesburg, South Africa',
          lat: parseFloat(item.lat),
          lon: parseFloat(item.lon),
        });
      }
    }
  } catch (err) {
    console.warn('[Geocoder] Nominatim lookup unavailable:', err);
  }

  return results;
}

export function getSteynCityDefault(): LatLon {
  return { ...STEYN_CITY_ORIGIN };
}
