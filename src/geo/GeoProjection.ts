/**
 * Exact local metric projection (1 Babylon.js unit = 1.0 real-world meter).
 * X = East (+m), Z = North (+m), Y = Elevation (+m).
 * Anchored to Steyn City, Johannesburg by default and dynamically recentered on address search.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

export const STEYN_CITY_ORIGIN: LatLon = {
  lat: -25.9735,
  lon: 27.9975,
};

const EARTH_RADIUS_M = 6378137.0;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export class GeoProjection {
  public origin: LatLon;
  private cosOriginLat: number;

  constructor(origin: LatLon = STEYN_CITY_ORIGIN) {
    this.origin = { ...origin };
    this.cosOriginLat = Math.cos(origin.lat * DEG2RAD);
  }

  public setOrigin(origin: LatLon): void {
    this.origin = { ...origin };
    this.cosOriginLat = Math.cos(origin.lat * DEG2RAD);
  }

  /** Convert WGS84 lat/lon to local Babylon.js meters (X=East, Z=North). */
  public latLonToMeters(lat: number, lon: number): { x: number; z: number } {
    const dLat = (lat - this.origin.lat) * DEG2RAD;
    const dLon = (lon - this.origin.lon) * DEG2RAD;
    const x = dLon * EARTH_RADIUS_M * this.cosOriginLat;
    const z = dLat * EARTH_RADIUS_M;
    return { x, z };
  }

  /** Convert local Babylon.js meters back to WGS84 lat/lon. */
  public metersToLatLon(x: number, z: number): LatLon {
    const lat = this.origin.lat + (z / EARTH_RADIUS_M) * RAD2DEG;
    const lon = this.origin.lon + (x / (EARTH_RADIUS_M * this.cosOriginLat)) * RAD2DEG;
    return { lat, lon };
  }

  /** Convert lat/lon to slippy-map tile coordinates (fractional) at zoom z. */
  public static latLonToTileFrac(lat: number, lon: number, zoom: number): { tx: number; ty: number } {
    const n = Math.pow(2, zoom);
    const tx = ((lon + 180) / 360) * n;
    const latRad = lat * DEG2RAD;
    const ty =
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    return { tx, ty };
  }

  /** Convert integer/fractional tile coords back to lat/lon. */
  public static tileToLatLon(tx: number, ty: number, zoom: number): LatLon {
    const n = Math.pow(2, zoom);
    const lon = (tx / n) * 360 - 180;
    const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n)));
    return { lat: latRad * RAD2DEG, lon };
  }

  /** Real-world width in meters of a single 256px Web Mercator tile at given latitude & zoom. */
  public static tileWidthMeters(lat: number, zoom: number): number {
    const circumference = 2 * Math.PI * EARTH_RADIUS_M;
    return (circumference * Math.cos(lat * DEG2RAD)) / Math.pow(2, zoom);
  }
}
