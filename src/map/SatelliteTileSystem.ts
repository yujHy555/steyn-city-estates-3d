import {
  Scene,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  DynamicTexture,
  Color3,
  Texture,
} from '@babylonjs/core';
import { GeoProjection, LatLon } from '../geo/GeoProjection';

export type MapLayerMode = 'satellite' | 'mesh3d' | 'cadastral' | 'openplots';

/**
 * Streams real high-resolution Esri World Imagery satellite tiles onto a metric-accurate
 * ground mesh centered on the active lat/lon.
 * Easily swappable to Mapbox / MapTiler / MapNG custom tile URL templates via `tileUrlTemplate`.
 */
export class SatelliteTileSystem {
  private scene: Scene;
  private projection: GeoProjection;
  public groundMesh: Mesh;
  private groundMat: PBRMaterial;
  private mapTexture: DynamicTexture;
  private currentZoom = 17;
  private gridRadius = 3; // 7x7 tiles = 1792x1792 px covering ~1,900m x 1,900m at zoom 17
  private layerMode: MapLayerMode = 'satellite';
  private loadSeq = 0;

  /**
   * Default tile provider: Esri World Imagery (no API key required, CORS-enabled).
   * Can be switched to Mapbox, MapTiler, or MapNG tile URLs cleanly.
   */
  public tileUrlTemplate =
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

  constructor(scene: Scene, projection: GeoProjection) {
    this.scene = scene;
    this.projection = projection;

    const tileCount = this.gridRadius * 2 + 1;
    const texSize = tileCount * 256;

    this.mapTexture = new DynamicTexture(
      'steynCitySatelliteTex',
      { width: texSize, height: texSize },
      scene,
      true,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    this.mapTexture.anisotropicFilteringLevel = 8;
    this.mapTexture.wrapU = Texture.CLAMP_ADDRESSMODE;
    this.mapTexture.wrapV = Texture.CLAMP_ADDRESSMODE;

    this.groundMat = new PBRMaterial('steynCityGroundMat', scene);
    this.groundMat.albedoTexture = this.mapTexture;
    this.groundMat.metallic = 0.0;
    this.groundMat.roughness = 0.92;
    this.groundMat.environmentIntensity = 0.55;

    const initialTileW = GeoProjection.tileWidthMeters(projection.origin.lat, this.currentZoom);
    const totalSizeM = initialTileW * tileCount;

    this.groundMesh = MeshBuilder.CreateGround(
      'satelliteGround',
      { width: totalSizeM, height: totalSizeM, subdivisions: 64 },
      scene
    );
    this.groundMesh.material = this.groundMat;
    this.groundMesh.receiveShadows = true;
    this.groundMesh.position.y = 0;

    this.paintFallbackGrid();
  }

  private paintFallbackGrid(): void {
    const ctx = this.mapTexture.getContext();
    const w = this.mapTexture.getSize().width;
    const h = this.mapTexture.getSize().height;
    ctx.fillStyle = '#2d3b28';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(201, 169, 110, 0.14)';
    ctx.lineWidth = 1;
    const step = 64;
    for (let x = 0; x <= w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    this.mapTexture.update(true);
  }

  /**
   * Loads real satellite tiles centered on `center` and aligns the ground mesh
   * to exact metric coordinates so (0, 0) in Babylon.js is precisely `center`.
   */
  public async loadAt(center: LatLon, onStatus?: (msg: string) => void): Promise<void> {
    const seq = ++this.loadSeq;
    const zoom = this.currentZoom;
    const tileCount = this.gridRadius * 2 + 1;
    const { tx, ty } = GeoProjection.latLonToTileFrac(center.lat, center.lon, zoom);
    const centerTileX = Math.floor(tx);
    const centerTileY = Math.floor(ty);

    // Exact metric width of a single tile at this latitude
    const tileMeters = GeoProjection.tileWidthMeters(center.lat, zoom);
    const totalMeters = tileMeters * tileCount;

    // Rescale ground mesh to exact real-world metric span
    const baseSize = this.groundMesh.getBoundingInfo().boundingBox.extendSize.x * 2;
    if (baseSize > 0) {
      const ratio = totalMeters / baseSize;
      this.groundMesh.scaling.x *= ratio;
      this.groundMesh.scaling.z *= ratio;
    }

    // Sub-tile alignment offset so (0, 0) matches the exact lat/lon within the center tile
    const fracX = tx - centerTileX; // 0..1 from left of center tile
    const fracY = ty - centerTileY; // 0..1 from top of center tile
    this.groundMesh.position.x = (0.5 - fracX) * tileMeters;
    this.groundMesh.position.z = (fracY - 0.5) * tileMeters;

    const ctx = this.mapTexture.getContext();
    onStatus?.(`Streaming real satellite tiles (Zoom ${zoom})...`);

    const promises: Promise<void>[] = [];
    let loaded = 0;
    const total = tileCount * tileCount;

    for (let dy = -this.gridRadius; dy <= this.gridRadius; dy++) {
      for (let dx = -this.gridRadius; dx <= this.gridRadius; dx++) {
        const tileX = centerTileX + dx;
        const tileY = centerTileY + dy;
        const px = (dx + this.gridRadius) * 256;
        const py = (dy + this.gridRadius) * 256;

        const url = this.tileUrlTemplate
          .replace('{z}', String(zoom))
          .replace('{x}', String(tileX))
          .replace('{y}', String(tileY));

        promises.push(
          this.fetchTileImage(url).then((img) => {
            if (seq !== this.loadSeq || !img) return;
            ctx.drawImage(img, px, py, 256, 256);
            loaded++;
            if (loaded % 7 === 0 || loaded === total) {
              this.mapTexture.update(true);
            }
          })
        );
      }
    }

    await Promise.all(promises);
    if (seq === this.loadSeq) {
      this.mapTexture.update(true);
      this.applyLayerTint();
      onStatus?.(`Satellite imagery synced (${Math.round(totalMeters)} m × ${Math.round(totalMeters)} m • 1:1 Metric)`);
    }
  }

  private fetchTileImage(url: string): Promise<HTMLImageElement | null> {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  public setLayerMode(mode: MapLayerMode): void {
    this.layerMode = mode;
    this.applyLayerTint();
  }

  private applyLayerTint(): void {
    switch (this.layerMode) {
      case 'satellite':
        this.groundMat.albedoColor = Color3.White();
        this.groundMat.roughness = 0.92;
        break;
      case 'mesh3d':
        this.groundMat.albedoColor = new Color3(0.84, 0.87, 0.85);
        this.groundMat.roughness = 0.82;
        break;
      case 'cadastral':
        this.groundMat.albedoColor = new Color3(0.55, 0.62, 0.66);
        this.groundMat.roughness = 0.95;
        break;
      case 'openplots':
        this.groundMat.albedoColor = new Color3(0.75, 0.8, 0.76);
        this.groundMat.roughness = 0.9;
        break;
    }
  }
}
