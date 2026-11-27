import {
  Scene,
  GroundMesh,
  MeshBuilder,
  PBRMaterial,
  Texture,
  Color3,
  VertexBuffer,
  VertexData,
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
 * Supports real-time civil pad grading so constructed properties align 100% flush with the terrain.
 */
export class MapNGTerrainSystem {
  private scene: Scene;
  public terrainMesh: GroundMesh | null = null;
  private terrainMat: PBRMaterial;
  private ready = false;
  private layerMode: MapLayerMode = 'satellite';
  private basePositions: Float32Array | null = null;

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
          updatable: true,
          onReady: (mesh) => {
            mesh.material = this.terrainMat;
            mesh.receiveShadows = true;
            mesh.isPickable = true;
            const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
            if (pos) {
              this.basePositions = new Float32Array(pos);
            }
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

  /**
   * Smoothly grades/levels the real 3D terrain vertices beneath a placed property footprint
   * (with a smooth embankment blend around the perimeter) so the house foundation & lawn pad
   * align 100% flush with the real terrain surface with zero floating or hill clipping.
   * Returns the exact graded elevation Y (in local meters).
   */
  public gradeTerrainPad(
    cx: number,
    cz: number,
    widthM: number,
    depthM: number,
    rotationRad: number,
    blendMarginM = 14
  ): number {
    if (!this.terrainMesh || !this.basePositions || !this.ready) {
      return this.getElevationAt(cx, cz);
    }

    const pos = new Float32Array(this.basePositions);
    const cosR = Math.cos(-rotationRad);
    const sinR = Math.sin(-rotationRad);
    const halfW = widthM * 0.5 + 4.5;
    const halfD = depthM * 0.5 + 5.5;

    // 1. Sample average terrain height across the building footprint from original terrain
    let sumY = 0;
    let count = 0;
    const maxRadiusSq = (Math.max(halfW, halfD) + blendMarginM + 16) ** 2;

    for (let i = 0; i < pos.length; i += 3) {
      const dx = pos[i] - cx;
      const dz = pos[i + 2] - cz;
      if (dx * dx + dz * dz > maxRadiusSq) continue;

      const lx = dx * cosR - dz * sinR;
      const lz = dx * sinR + dz * cosR;
      if (Math.abs(lx) <= halfW && Math.abs(lz) <= halfD) {
        sumY += pos[i + 1];
        count++;
      }
    }

    const padY = count > 0 ? sumY / count : this.getElevationAt(cx, cz);

    // 2. Smoothly grade vertices inside footprint to padY and feather embankment outside
    for (let i = 0; i < pos.length; i += 3) {
      const dx = pos[i] - cx;
      const dz = pos[i + 2] - cz;
      if (dx * dx + dz * dz > maxRadiusSq) continue;

      const lx = dx * cosR - dz * sinR;
      const lz = dx * sinR + dz * cosR;

      const ox = Math.max(0, Math.abs(lx) - halfW);
      const oz = Math.max(0, Math.abs(lz) - halfD);
      const distOut = Math.hypot(ox, oz);

      if (distOut <= 0) {
        pos[i + 1] = padY;
      } else if (distOut < blendMarginM) {
        const t = distOut / blendMarginM;
        const smooth = t * t * (3 - 2 * t);
        pos[i + 1] = padY + (pos[i + 1] - padY) * smooth;
      }
    }

    // 3. Push graded positions and recompute smooth normals
    this.terrainMesh.updateVerticesData(VertexBuffer.PositionKind, pos);
    const indices = this.terrainMesh.getIndices();
    if (indices) {
      const normals: number[] = [];
      VertexData.ComputeNormals(pos, indices, normals);
      this.terrainMesh.updateVerticesData(VertexBuffer.NormalKind, normals);
    }
    this.terrainMesh.refreshBoundingInfo();
    this.terrainMesh.updateCoordinateHeights();

    return padY;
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
