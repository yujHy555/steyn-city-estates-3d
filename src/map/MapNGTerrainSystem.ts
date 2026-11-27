import {
  Scene,
  GroundMesh,
  MeshBuilder,
  PBRMaterial,
  Texture,
  Color3,
} from '@babylonjs/core';
import { GeoProjection, MAPNG_BOUNDS, STEYN_CITY_ORIGIN } from '../geo/GeoProjection';
import { MapLayerMode } from './SatelliteTileSystem';

export interface MapNGMetadata {
  levelName: string;
  sizeMeters: number;
  metersPerPixel: number;
  resolution: number;
  minElevationM: number;
  maxElevationM: number;
  heightSpanM: number;
  center: { lat: number; lng: number };
  bounds: { north: number; south: number; east: number; west: number };
}

/**
 * Loads the real MapNG Johannesburg Ward 96 / Steyn City 4096m × 4096m
 * 3D heightmap terrain (113.00m elevation range: 1307.64m - 1420.64m ASL)
 * draped with the 4096×4096 MapNG satellite orthophoto at exact 1:1 metric scale.
 */
export class MapNGTerrainSystem {
  private scene: Scene;
  public terrainMesh: GroundMesh | null = null;
  private terrainMat: PBRMaterial;
  private ready = false;
  private layerMode: MapLayerMode = 'satellite';

  public meta: MapNGMetadata = {
    levelName: 'Johannesburg Ward 96 (Steyn City)',
    sizeMeters: 4096,
    metersPerPixel: 2,
    resolution: 2048,
    minElevationM: 1307.64,
    maxElevationM: 1420.64,
    heightSpanM: 113.0,
    center: { lat: STEYN_CITY_ORIGIN.lat, lng: STEYN_CITY_ORIGIN.lon },
    bounds: { ...MAPNG_BOUNDS },
  };

  constructor(scene: Scene) {
    this.scene = scene;
    this.terrainMat = new PBRMaterial('mapngTerrainMat', scene);
    this.terrainMat.metallic = 0.0;
    this.terrainMat.roughness = 0.94;
    this.terrainMat.environmentIntensity = 0.5;
  }

  public async load(onStatus?: (msg: string) => void): Promise<boolean> {
    onStatus?.('Loading MapNG 4km × 4km 3D Terrain & 4K Satellite Orthophoto...');

    try {
      const metaResp = await fetch('/mapng/mapng.json');
      if (metaResp.ok) {
        const raw = await metaResp.json();
        if (raw.sizeMeters) this.meta.sizeMeters = raw.sizeMeters;
        if (raw.center) this.meta.center = raw.center;
        if (raw.bounds) this.meta.bounds = raw.bounds;
      }
    } catch {
      // Use baked defaults matching mapng.json
    }

    const satTex = new Texture(
      '/mapng/terrain_satellite.jpg',
      this.scene,
      false,
      true,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    satTex.anisotropicFilteringLevel = 8;
    satTex.wrapU = Texture.CLAMP_ADDRESSMODE;
    satTex.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.terrainMat.albedoTexture = satTex;

    return new Promise((resolve) => {
      this.terrainMesh = MeshBuilder.CreateGroundFromHeightMap(
        'mapngSteynCityTerrain',
        '/mapng/terrain_heightmap.png',
        {
          width: this.meta.sizeMeters,
          height: this.meta.sizeMeters,
          subdivisions: 256,
          minHeight: 0,
          maxHeight: this.meta.heightSpanM,
          updatable: false,
          onReady: (mesh) => {
            mesh.material = this.terrainMat;
            mesh.receiveShadows = true;
            mesh.isPickable = true;
            this.ready = true;
            this.applyLayerStyle();
            onStatus?.(
              `MapNG 3D Terrain Active: ${this.meta.sizeMeters} m × ${this.meta.sizeMeters} m • Elevation ${this.meta.minElevationM.toFixed(
                0
              )}–${this.meta.maxElevationM.toFixed(0)} m ASL`
            );
            resolve(true);
          },
        },
        this.scene
      );
      this.terrainMesh.material = this.terrainMat;
      this.terrainMesh.receiveShadows = true;
    });
  }

  public isReady(): boolean {
    return this.ready && this.terrainMesh !== null;
  }

  /** Returns exact local Babylon Y elevation (in meters) at world (x, z). */
  public getElevationAt(x: number, z: number): number {
    if (!this.terrainMesh || !this.ready) return 0;
    const h = this.terrainMesh.getHeightAtCoordinates(x, z);
    return Number.isFinite(h) ? h : 0;
  }

  /** Returns true real-world elevation above sea level (meters ASL) at world (x, z). */
  public getAslElevationAt(x: number, z: number): number {
    return this.meta.minElevationM + this.getElevationAt(x, z);
  }

  public isPointInBounds(lat: number, lon: number): boolean {
    return GeoProjection.isInsideBounds(lat, lon, this.meta.bounds);
  }

  public setLayerMode(mode: MapLayerMode): void {
    this.layerMode = mode;
    this.applyLayerStyle();
  }

  private applyLayerStyle(): void {
    this.terrainMat.wireframe = false;
    switch (this.layerMode) {
      case 'satellite':
        this.terrainMat.albedoColor = Color3.White();
        this.terrainMat.roughness = 0.94;
        break;
      case 'mesh3d':
        this.terrainMat.albedoColor = new Color3(0.86, 0.88, 0.85);
        this.terrainMat.roughness = 0.82;
        break;
      case 'cadastral':
        this.terrainMat.albedoColor = new Color3(0.58, 0.65, 0.7);
        this.terrainMat.roughness = 0.96;
        break;
      case 'openplots':
        this.terrainMat.albedoColor = new Color3(0.76, 0.82, 0.77);
        this.terrainMat.roughness = 0.92;
        break;
    }
  }
}
