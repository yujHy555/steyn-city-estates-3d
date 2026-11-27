import {
  Scene,
  TransformNode,
  MeshBuilder,
  StandardMaterial,
  Color3,
  Vector3,
  LinesMesh,
  Mesh,
} from '@babylonjs/core';
import { CURATED_PLOTS, SteynCityPlot } from '../map/Geocoder';

export interface BlueBoxState {
  active: boolean;
  placed: boolean;
  position: Vector3;
  widthM: number;
  depthM: number;
  rotationRad: number;
}

/**
 * Renders Steyn City cadastral plot outlines AND the interactive metric Blue Build Box
 * that users click onto any vacant stand on the satellite map before launching a blueprint build.
 */
export class PlotManager {
  private scene: Scene;
  private plotsRoot: TransformNode;
  private plotBorders = new Map<string, LinesMesh>();
  private plotPads = new Map<string, Mesh>();
  private selectedPlotId = 'plot-412';

  // Interactive Blue Build Box
  public blueBoxRoot: TransformNode;
  private blueBoxVolume: Mesh;
  private blueBoxWire: LinesMesh;
  private blueBoxState: BlueBoxState = {
    active: false,
    placed: true,
    position: new Vector3(0, 0, 0),
    widthM: 28,
    depthM: 22,
    rotationRad: (-18 * Math.PI) / 180,
  };
  private pulseTime = 0;
  private blueBoxMat: StandardMaterial;
  private getElevation: (x: number, z: number) => number = () => 0;
  private plotHolders = new Map<string, TransformNode>();

  constructor(scene: Scene) {
    this.scene = scene;
    this.plotsRoot = new TransformNode('cadastralPlotsRoot', scene);
    this.blueBoxRoot = new TransformNode('blueBuildBoxRoot', scene);

    this.buildCuratedPlots();

    // Build translucent glowing Blue Build Box (city-builder placement zone)
    this.blueBoxMat = new StandardMaterial('blueBuildBoxMat', scene);
    this.blueBoxMat.diffuseColor = new Color3(0.08, 0.56, 0.98);
    this.blueBoxMat.emissiveColor = new Color3(0.06, 0.42, 0.85);
    this.blueBoxMat.alpha = 0.28;
    this.blueBoxMat.backFaceCulling = false;

    this.blueBoxVolume = MeshBuilder.CreateBox(
      'blueBuildBoxVolume',
      { width: 1, height: 2.2, depth: 1 },
      scene
    );
    this.blueBoxVolume.material = this.blueBoxMat;
    this.blueBoxVolume.position.y = 1.1;
    this.blueBoxVolume.parent = this.blueBoxRoot;
    this.blueBoxVolume.isPickable = false;

    this.blueBoxWire = this.createUnitWireBox();
    this.blueBoxWire.parent = this.blueBoxRoot;
    this.blueBoxWire.isPickable = false;

    this.syncBlueBoxTransform();

    // Subtle breathing glow on the blue placement box
    scene.onBeforeRenderObservable.add(() => {
      if (!this.blueBoxRoot.isEnabled()) return;
      this.pulseTime += scene.getEngine().getDeltaTime() * 0.003;
      this.blueBoxMat.alpha = 0.22 + Math.sin(this.pulseTime) * 0.08;
    });
  }

  private createUnitWireBox(): LinesMesh {
    const h = 2.25;
    const hw = 0.5;
    const hd = 0.5;
    const pts = [
      // bottom loop
      new Vector3(-hw, 0.12, -hd),
      new Vector3(hw, 0.12, -hd),
      new Vector3(hw, 0.12, hd),
      new Vector3(-hw, 0.12, hd),
      new Vector3(-hw, 0.12, -hd),
      // vertical + top loop
      new Vector3(-hw, h, -hd),
      new Vector3(hw, h, -hd),
      new Vector3(hw, h, hd),
      new Vector3(-hw, h, hd),
      new Vector3(-hw, h, -hd),
    ];
    const line = MeshBuilder.CreateLines('blueBuildBoxWire', { points: pts }, this.scene);
    line.color = new Color3(0.28, 0.82, 1.0);
    return line;
  }

  private buildCuratedPlots(): void {
    for (const plot of CURATED_PLOTS) {
      const hw = plot.widthM * 0.5;
      const hd = plot.depthM * 0.5;
      const y = 0.14;

      const pts = [
        new Vector3(-hw, y, -hd),
        new Vector3(hw, y, -hd),
        new Vector3(hw, y, hd),
        new Vector3(-hw, y, hd),
        new Vector3(-hw, y, -hd),
      ];

      const holder = new TransformNode(`plotHolder_${plot.id}`, this.scene);
      holder.position.set(plot.localX, this.getElevation(plot.localX, plot.localZ), plot.localZ);
      holder.rotation.y = (plot.rotationDeg * Math.PI) / 180;
      holder.parent = this.plotsRoot;
      this.plotHolders.set(plot.id, holder);

      const border = MeshBuilder.CreateLines(`plotBorder_${plot.id}`, { points: pts }, this.scene);
      border.parent = holder;
      border.color =
        plot.id === this.selectedPlotId
          ? new Color3(0.95, 0.78, 0.42)
          : plot.status === 'available'
          ? new Color3(0.72, 0.82, 0.58)
          : plot.status === 'reserved'
          ? new Color3(0.85, 0.65, 0.35)
          : new Color3(0.55, 0.58, 0.6);
      this.plotBorders.set(plot.id, border);

      const pad = MeshBuilder.CreateGround(
        `plotPad_${plot.id}`,
        { width: plot.widthM, height: plot.depthM },
        this.scene
      );
      pad.position.y = 0.09;
      pad.parent = holder;
      pad.metadata = { plotId: plot.id };

      const padMat = new StandardMaterial(`plotPadMat_${plot.id}`, this.scene);
      padMat.diffuseColor =
        plot.status === 'available'
          ? new Color3(0.82, 0.72, 0.42)
          : plot.status === 'reserved'
          ? new Color3(0.72, 0.55, 0.35)
          : new Color3(0.45, 0.48, 0.5);
      padMat.emissiveColor = padMat.diffuseColor.scale(0.35);
      padMat.alpha = plot.id === this.selectedPlotId ? 0.2 : 0.1;
      padMat.backFaceCulling = false;
      pad.material = padMat;
      this.plotPads.set(plot.id, pad);
    }
  }

  public setElevationSampler(fn: (x: number, z: number) => number): void {
    this.getElevation = fn;
    this.refreshElevations();
  }

  public refreshElevations(): void {
    for (const plot of CURATED_PLOTS) {
      const h = this.plotHolders.get(plot.id);
      if (h) {
        h.position.y = this.getElevation(plot.localX, plot.localZ) + 0.15;
      }
    }
    this.blueBoxState.position.y = this.getElevation(
      this.blueBoxState.position.x,
      this.blueBoxState.position.z
    );
    this.syncBlueBoxTransform();
  }

  public setPlotsVisible(visible: boolean): void {
    this.plotsRoot.setEnabled(visible);
  }

  public selectPlot(plotId: string): SteynCityPlot | undefined {
    const plot = CURATED_PLOTS.find((p) => p.id === plotId);
    if (!plot) return undefined;
    this.selectedPlotId = plotId;

    for (const p of CURATED_PLOTS) {
      const border = this.plotBorders.get(p.id);
      const pad = this.plotPads.get(p.id);
      const isSel = p.id === plotId;
      if (border) {
        border.color = isSel
          ? new Color3(0.98, 0.82, 0.42)
          : p.status === 'available'
          ? new Color3(0.72, 0.82, 0.58)
          : new Color3(0.55, 0.58, 0.6);
      }
      if (pad && pad.material instanceof StandardMaterial) {
        pad.material.alpha = isSel ? 0.22 : 0.1;
      }
    }

    // Center the blue build box on this plot with comfortable metric setbacks
    const elev = this.getElevation(plot.localX, plot.localZ);
    this.blueBoxState.position.set(plot.localX, elev, plot.localZ);
    this.blueBoxState.widthM = Math.round(Math.min(30, plot.widthM * 0.64));
    this.blueBoxState.depthM = Math.round(Math.min(24, plot.depthM * 0.58));
    this.blueBoxState.rotationRad = (plot.rotationDeg * Math.PI) / 180;
    this.blueBoxState.placed = true;
    this.syncBlueBoxTransform();

    return plot;
  }

  public setBlueBoxPlacementMode(active: boolean): void {
    this.blueBoxState.active = active;
    if (active) {
      this.blueBoxRoot.setEnabled(true);
    }
  }

  public setBlueBoxVisible(visible: boolean): void {
    this.blueBoxRoot.setEnabled(visible);
  }

  public moveBlueBoxTo(worldPos: Vector3): void {
    const elev = this.getElevation(worldPos.x, worldPos.z);
    this.blueBoxState.position.set(worldPos.x, elev, worldPos.z);
    this.blueBoxState.placed = true;
    this.syncBlueBoxTransform();
  }

  public rotateBlueBox(deltaDeg: number): void {
    this.blueBoxState.rotationRad += (deltaDeg * Math.PI) / 180;
    this.syncBlueBoxTransform();
  }

  public setBlueBoxSize(widthM: number, depthM: number): void {
    this.blueBoxState.widthM = Math.max(12, Math.min(44, widthM));
    this.blueBoxState.depthM = Math.max(10, Math.min(36, depthM));
    this.syncBlueBoxTransform();
  }

  public getBlueBoxState(): BlueBoxState {
    return {
      ...this.blueBoxState,
      position: this.blueBoxState.position.clone(),
    };
  }

  private syncBlueBoxTransform(): void {
    this.blueBoxRoot.position.copyFrom(this.blueBoxState.position);
    this.blueBoxRoot.rotation.y = this.blueBoxState.rotationRad;
    this.blueBoxVolume.scaling.set(this.blueBoxState.widthM, 1, this.blueBoxState.depthM);
    this.blueBoxWire.scaling.set(this.blueBoxState.widthM, 1, this.blueBoxState.depthM);
  }
}
