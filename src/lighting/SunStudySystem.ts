import {
  Scene,
  DirectionalLight,
  HemisphericLight,
  ShadowGenerator,
  Vector3,
  Color3,
  Color4,
  MeshBuilder,
  StandardMaterial,
  DynamicTexture,
  Mesh,
} from '@babylonjs/core';

/**
 * Physically oriented Johannesburg (-25.97° S) Sun & Shadow Study system.
 * In the Southern Hemisphere, the midday sun arcs through the NORTH sky.
 */
export class SunStudySystem {
  public sunLight: DirectionalLight;
  public hemiLight: HemisphericLight;
  public shadowGen: ShadowGenerator;
  private skyDome: Mesh;
  private skyMat: StandardMaterial;
  private skyTex: DynamicTexture;
  private scene: Scene;

  constructor(scene: Scene) {
    this.scene = scene;
    scene.clearColor = new Color4(0.11, 0.14, 0.19, 1);

    this.sunLight = new DirectionalLight('sunLight', new Vector3(-0.4, -0.75, -0.5), scene);
    this.sunLight.position = new Vector3(120, 260, 120);
    this.sunLight.intensity = 2.6;
    this.sunLight.shadowMinZ = 10;
    this.sunLight.shadowMaxZ = 1200;

    this.hemiLight = new HemisphericLight('hemiLight', new Vector3(0, 1, 0), scene);
    this.hemiLight.intensity = 0.72;
    this.hemiLight.diffuse = new Color3(0.88, 0.92, 1.0);
    this.hemiLight.groundColor = new Color3(0.24, 0.27, 0.22);

    this.shadowGen = new ShadowGenerator(2048, this.sunLight);
    this.shadowGen.usePercentageCloserFiltering = true;
    this.shadowGen.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
    this.shadowGen.bias = 0.0005;
    this.shadowGen.normalBias = 0.015;

    // Lightweight procedural atmospheric sky dome
    this.skyTex = new DynamicTexture('skyGradTex', { width: 64, height: 256 }, scene, false);
    this.skyMat = new StandardMaterial('skyDomeMat', scene);
    this.skyMat.emissiveTexture = this.skyTex;
    this.skyMat.disableLighting = true;
    this.skyMat.backFaceCulling = false;

    this.skyDome = MeshBuilder.CreateSphere('skyDome', { diameter: 9000, segments: 24 }, scene);
    this.skyDome.material = this.skyMat;
    this.skyDome.isPickable = false;
    this.skyDome.infiniteDistance = true;

    this.setTimeOfDay(14.5); // 14:30 SAST default matching mockup
  }

  /**
   * Updates sun position, color temperature, and sky gradient for Johannesburg SAST hour (6.0 - 18.5).
   * Returns a formatted label e.g. "14:30 SAST • Autumn Equinox".
   */
  public setTimeOfDay(hour: number): string {
    const clamped = Math.max(6.0, Math.min(18.5, hour));
    // Solar elevation peaks around 12:15 SAST in Johannesburg (~64° at equinox)
    const solarProgress = (clamped - 6.0) / 12.5; // 0 at sunrise, 0.5 at noon, 1 at sunset
    const elevRad = Math.max(0.08, Math.sin(solarProgress * Math.PI) * ((64 * Math.PI) / 180));

    // Southern Hemisphere azimuth: East (+X) -> North (+Z) -> West (-X)
    const azimRad = (1 - solarProgress) * Math.PI; // PI (East) -> PI/2 (North) -> 0 (West)
    const sunDirFromOrigin = new Vector3(
      Math.cos(elevRad) * Math.sin(azimRad - Math.PI / 2) * -1,
      Math.sin(elevRad),
      Math.cos(elevRad) * Math.sin(azimRad)
    ).normalize();

    this.sunLight.position = sunDirFromOrigin.scale(200);
    this.sunLight.direction = sunDirFromOrigin.scale(-1);

    // Golden hour warmth near sunrise/sunset
    const lowSun = 1 - Math.min(1, elevRad / 0.55);
    this.sunLight.diffuse = Color3.Lerp(
      new Color3(1.0, 0.97, 0.92),
      new Color3(1.0, 0.68, 0.42),
      lowSun
    );
    this.sunLight.intensity = 1.6 + Math.sin(solarProgress * Math.PI) * 1.45;
    this.hemiLight.intensity = 0.48 + Math.sin(solarProgress * Math.PI) * 0.35;

    this.updateSkyGradient(lowSun, solarProgress);

    const h = Math.floor(clamped);
    const m = Math.round((clamped - h) * 60);
    const hh = String(h).padStart(2, '0');
    const mm = String(m === 60 ? 0 : m).padStart(2, '0');
    return `${hh}:${mm} SAST • Autumn Equinox`;
  }

  private updateSkyGradient(lowSun: number, progress: number): void {
    const ctx = this.skyTex.getContext();
    const g = ctx.createLinearGradient(0, 0, 0, 256);

    if (lowSun > 0.45) {
      g.addColorStop(0, '#182848');
      g.addColorStop(0.45, '#4b6584');
      g.addColorStop(0.76, '#d99a6c');
      g.addColorStop(1, '#262b30');
    } else {
      const dusk = Math.abs(progress - 0.5) * 0.4;
      g.addColorStop(0, dusk > 0.14 ? '#23426b' : '#2d5d95');
      g.addColorStop(0.52, '#7ba7cf');
      g.addColorStop(0.8, '#d4e2ec');
      g.addColorStop(1, '#313a34');
    }

    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 256);
    this.skyTex.update(false);
    this.scene.clearColor = new Color4(0.14, 0.18, 0.23, 1);
  }
}
