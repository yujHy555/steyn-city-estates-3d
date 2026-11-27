import {
  Scene,
  TransformNode,
  MeshBuilder,
  PBRMaterial,
  StandardMaterial,
  Color3,
  Vector3,
  ShadowGenerator,
  PointLight,
  SceneLoader,
  AbstractMesh,
  Mesh,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';

export type BlueprintId = 'horizon' | 'pavilion' | 'courtyard' | 'ridge';
export type FinishPresetId = 'sandstone' | 'timber' | 'monolith';

export interface BlueprintSpec {
  id: BlueprintId;
  name: string;
  subtitle: string;
  areaSqm: number;
  beds: number;
  baths: number;
  levels: number;
  widthM: number;
  depthM: number;
  accentColor: string;
}

export const BLUEPRINT_CATALOG: BlueprintSpec[] = [
  {
    id: 'horizon',
    name: 'The Horizon Estate',
    subtitle: '1,150 m² • 5 Bed • 2 Levels',
    areaSqm: 1150,
    beds: 5,
    baths: 5.5,
    levels: 2,
    widthM: 28,
    depthM: 20,
    accentColor: '#c9a96e',
  },
  {
    id: 'pavilion',
    name: 'The Pavilion Villa',
    subtitle: '920 m² • 4 Bed • Contemporary',
    areaSqm: 920,
    beds: 4,
    baths: 4.5,
    levels: 2,
    widthM: 25,
    depthM: 18,
    accentColor: '#8fb8a6',
  },
  {
    id: 'courtyard',
    name: 'The Courtyard Residence',
    subtitle: '840 m² • 4 Bed • Single Level',
    areaSqm: 840,
    beds: 4,
    baths: 4,
    levels: 1,
    widthM: 26,
    depthM: 20,
    accentColor: '#b99d7a',
  },
  {
    id: 'ridge',
    name: 'The Ridge Mansion',
    subtitle: '1,450 m² • 6 Bed • Multi-Level',
    areaSqm: 1450,
    beds: 6,
    baths: 6.5,
    levels: 3,
    widthM: 31,
    depthM: 22,
    accentColor: '#a2b5cc',
  },
];

interface AnimatedPart {
  mesh: AbstractMesh;
  targetY: number;
  phaseStart: number; // 0..1
  phaseEnd: number;   // 0..1
  riseFromY: number;
}

/**
 * Generates luxury Steyn City residences at true 1:1 metric scale with staged
 * city-builder blueprint construction animations, interior walkthrough rooms,
 * live material presets, and custom Blender .GLB/.GLTF model loading.
 */
export class BlueprintHouseBuilder {
  private scene: Scene;
  private shadowGen: ShadowGenerator;
  public houseRoot: TransformNode;

  // Shared PBR Materials for live finish preset switching
  private wallMat: PBRMaterial;
  private accentStoneMat: PBRMaterial;
  private slabMat: PBRMaterial;
  private timberMat: PBRMaterial;
  private glassMat: PBRMaterial;
  private mullionMat: PBRMaterial;
  private poolWaterMat: PBRMaterial;
  private lawnMat: PBRMaterial;
  private furnitureMat: PBRMaterial;
  private fabricMat: PBRMaterial;
  private blueprintHoloMat: StandardMaterial;

  // Animation state
  private animatedParts: AnimatedPart[] = [];
  private holoScanMesh: Mesh | null = null;
  private interiorLights: PointLight[] = [];
  private isBuilding = false;
  private buildProgress = 1;
  private buildDurationSec = 4.6;
  private onBuildProgress?: (pct: number, stageLabel: string, done: boolean) => void;
  public currentBlueprint: BlueprintSpec = BLUEPRINT_CATALOG[0];

  constructor(scene: Scene, shadowGen: ShadowGenerator) {
    this.scene = scene;
    this.shadowGen = shadowGen;
    this.houseRoot = new TransformNode('steynCityHouseRoot', scene);

    this.wallMat = new PBRMaterial('archWallMat', scene);
    this.accentStoneMat = new PBRMaterial('archStoneMat', scene);
    this.slabMat = new PBRMaterial('archSlabMat', scene);
    this.timberMat = new PBRMaterial('archTimberMat', scene);

    this.glassMat = new PBRMaterial('archGlassMat', scene);
    this.glassMat.albedoColor = new Color3(0.55, 0.72, 0.82);
    this.glassMat.metallic = 0.15;
    this.glassMat.roughness = 0.06;
    this.glassMat.alpha = 0.34;
    this.glassMat.backFaceCulling = false;

    this.mullionMat = new PBRMaterial('archMullionMat', scene);
    this.mullionMat.albedoColor = new Color3(0.11, 0.12, 0.13);
    this.mullionMat.metallic = 0.75;
    this.mullionMat.roughness = 0.28;

    this.poolWaterMat = new PBRMaterial('archPoolWaterMat', scene);
    this.poolWaterMat.albedoColor = new Color3(0.08, 0.62, 0.72);
    this.poolWaterMat.metallic = 0.1;
    this.poolWaterMat.roughness = 0.08;
    this.poolWaterMat.alpha = 0.84;

    this.lawnMat = new PBRMaterial('archGardenMat', scene);
    this.lawnMat.albedoColor = new Color3(0.24, 0.42, 0.2);
    this.lawnMat.metallic = 0.0;
    this.lawnMat.roughness = 0.92;

    this.furnitureMat = new PBRMaterial('archFurnWoodMat', scene);
    this.furnitureMat.albedoColor = new Color3(0.32, 0.22, 0.14);
    this.furnitureMat.metallic = 0.05;
    this.furnitureMat.roughness = 0.45;

    this.fabricMat = new PBRMaterial('archFabricMat', scene);
    this.fabricMat.albedoColor = new Color3(0.86, 0.83, 0.78);
    this.fabricMat.metallic = 0.0;
    this.fabricMat.roughness = 0.88;

    this.blueprintHoloMat = new StandardMaterial('blueprintHoloMat', scene);
    this.blueprintHoloMat.emissiveColor = new Color3(0.14, 0.72, 1.0);
    this.blueprintHoloMat.diffuseColor = new Color3(0.1, 0.55, 0.95);
    this.blueprintHoloMat.alpha = 0.36;
    this.blueprintHoloMat.wireframe = true;

    this.applyFinishPreset('sandstone');

    scene.onBeforeRenderObservable.add(() => {
      this.tickBuildAnimation();
    });
  }

  public applyFinishPreset(preset: FinishPresetId): void {
    if (preset === 'sandstone') {
      this.wallMat.albedoColor = new Color3(0.91, 0.89, 0.84);
      this.wallMat.roughness = 0.72;
      this.wallMat.metallic = 0.02;

      this.accentStoneMat.albedoColor = new Color3(0.72, 0.64, 0.52);
      this.accentStoneMat.roughness = 0.85;
      this.accentStoneMat.metallic = 0.02;

      this.slabMat.albedoColor = new Color3(0.82, 0.8, 0.75);
      this.slabMat.roughness = 0.62;
      this.slabMat.metallic = 0.04;

      this.timberMat.albedoColor = new Color3(0.48, 0.31, 0.18);
      this.timberMat.roughness = 0.56;
      this.timberMat.metallic = 0.04;
    } else if (preset === 'timber') {
      this.wallMat.albedoColor = new Color3(0.87, 0.83, 0.76);
      this.wallMat.roughness = 0.76;
      this.wallMat.metallic = 0.02;

      this.accentStoneMat.albedoColor = new Color3(0.56, 0.38, 0.24);
      this.accentStoneMat.roughness = 0.64;
      this.accentStoneMat.metallic = 0.04;

      this.slabMat.albedoColor = new Color3(0.76, 0.72, 0.66);
      this.slabMat.roughness = 0.68;
      this.slabMat.metallic = 0.03;

      this.timberMat.albedoColor = new Color3(0.38, 0.23, 0.13);
      this.timberMat.roughness = 0.52;
      this.timberMat.metallic = 0.05;
    } else {
      // Monolith Charcoal & Concrete
      this.wallMat.albedoColor = new Color3(0.28, 0.29, 0.31);
      this.wallMat.roughness = 0.65;
      this.wallMat.metallic = 0.08;

      this.accentStoneMat.albedoColor = new Color3(0.18, 0.19, 0.21);
      this.accentStoneMat.roughness = 0.74;
      this.accentStoneMat.metallic = 0.1;

      this.slabMat.albedoColor = new Color3(0.62, 0.63, 0.65);
      this.slabMat.roughness = 0.58;
      this.slabMat.metallic = 0.08;

      this.timberMat.albedoColor = new Color3(0.42, 0.28, 0.18);
      this.timberMat.roughness = 0.54;
      this.timberMat.metallic = 0.05;
    }
  }

  public setVisible(visible: boolean): void {
    this.houseRoot.setEnabled(visible);
    for (const l of this.interiorLights) {
      l.setEnabled(visible);
    }
  }

  public clearHouse(): void {
    for (const m of this.houseRoot.getChildMeshes()) {
      m.dispose();
    }
    for (const l of this.interiorLights) {
      l.dispose();
    }
    this.interiorLights = [];
    this.animatedParts = [];
    this.holoScanMesh = null;
    this.isBuilding = false;
  }

  /**
   * Constructs a predefined luxury Steyn City blueprint on top of the selected Blue Build Box
   * with a smooth 4.6-second staged construction animation (or instant if animate=false).
   */
  public buildBlueprint(
    blueprintId: BlueprintId,
    position: Vector3,
    rotationRad: number,
    animate = true,
    onProgress?: (pct: number, stageLabel: string, done: boolean) => void
  ): BlueprintSpec {
    this.clearHouse();
    const spec = BLUEPRINT_CATALOG.find((b) => b.id === blueprintId) || BLUEPRINT_CATALOG[0];
    this.currentBlueprint = spec;
    this.onBuildProgress = onProgress;

    this.houseRoot.position.copyFrom(position);
    this.houseRoot.rotation.y = rotationRad;
    this.houseRoot.setEnabled(true);

    const W = spec.widthM;
    const D = spec.depthM;
    const floorH = 3.4; // True luxury 3.4m floor-to-ceiling metric height

    // 1. Holographic Blueprint Scanner Shell (visible during construction only)
    const holoH = spec.levels * floorH + 1.2;
    this.holoScanMesh = MeshBuilder.CreateBox(
      'blueprintHoloShell',
      { width: W + 1.5, height: holoH, depth: D + 2.5 },
      this.scene
    );
    this.holoScanMesh.position.y = holoH * 0.5;
    this.holoScanMesh.material = this.blueprintHoloMat;
    this.holoScanMesh.parent = this.houseRoot;
    this.holoScanMesh.isPickable = false;

    // Helper to register animated metric architectural elements
    const addBox = (
      name: string,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: PBRMaterial,
      pStart: number,
      pEnd: number,
      castShadow = true
    ): Mesh => {
      const m = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, this.scene);
      m.position.set(x, y, z);
      m.material = mat;
      m.parent = this.houseRoot;
      m.receiveShadows = true;
      if (castShadow) this.shadowGen.addShadowCaster(m, false);
      this.animatedParts.push({
        mesh: m,
        targetY: y,
        phaseStart: pStart,
        phaseEnd: pEnd,
        riseFromY: Math.max(-0.6, y - 3.5),
      });
      return m;
    };

    // === PHASE 2 (0.12 -> 0.36): Retaining Slope Plinth, Lawn Terrace & Pool Basin ===
    // Deep architectural sandstone retaining plinth keeps the residence anchored cleanly on sloping Steyn City stands
    addBox('retainingSlopePlinth', W + 6.2, 4.2, D + 8.2, 0, -2.05, 0, this.accentStoneMat, 0.08, 0.22, false);
    addBox('landscapedPlinth', W + 6, 0.26, D + 8, 0, 0.13, 0, this.lawnMat, 0.1, 0.25, false);
    addBox('mainFloorSlab', W, 0.38, D * 0.72, 0, 0.36, -D * 0.12, this.slabMat, 0.14, 0.32);
    // Entertainer pool deck (front north-facing terrace)
    addBox('poolDeck', W * 0.92, 0.32, 6.2, 0, 0.3, D * 0.36, this.timberMat, 0.18, 0.35);
    // Infinity lap pool coping & water
    addBox('poolShell', W * 0.58, 0.55, 4.2, -W * 0.12, 0.28, D * 0.44, this.slabMat, 0.2, 0.36);
    addBox(
      'poolWater',
      W * 0.54,
      0.16,
      3.7,
      -W * 0.12,
      0.52,
      D * 0.44,
      this.poolWaterMat,
      0.72,
      0.86,
      false
    );

    // === PHASE 3 (0.30 -> 0.58): Ground Floor Structural Walls, Sandstone Feature Core & Columns ===
    const gY = 0.55 + floorH * 0.5;
    // Rear solid privacy wall
    addBox('gfBackWall', W * 0.96, floorH, 0.35, 0, gY, -D * 0.46, this.wallMat, 0.3, 0.48);
    // Left wing bedroom / garage volume
    addBox('gfLeftWall', 0.35, floorH, D * 0.68, -W * 0.48, gY, -D * 0.12, this.wallMat, 0.32, 0.5);
    // Right wing kitchen / dining spine
    addBox('gfRightWall', 0.35, floorH, D * 0.68, W * 0.48, gY, -D * 0.12, this.wallMat, 0.34, 0.52);
    // Signature Steyn City sandstone feature fireplace & entrance monolith
    addBox('sandstoneFeatureCore', 3.4, floorH + 0.3, 1.2, -W * 0.18, gY + 0.15, -D * 0.1, this.accentStoneMat, 0.34, 0.54);
    addBox('entrancePortal', 4.6, floorH, 0.45, W * 0.22, gY, -D * 0.28, this.accentStoneMat, 0.36, 0.55);

    // Architectural perimeter columns (steel/bronze)
    const colXs = [-W * 0.44, -W * 0.15, W * 0.15, W * 0.44];
    colXs.forEach((cx, i) => {
      addBox(`gfCol_${i}`, 0.28, floorH, 0.28, cx, gY, D * 0.22, this.mullionMat, 0.36, 0.54);
    });

    // Ground floor ceiling / cantilevered soffit slab
    const l1SlabY = 0.55 + floorH + 0.22;
    addBox('l1CantileverSlab', W + 1.8, 0.45, D * 0.82, 0, l1SlabY, -D * 0.08, this.slabMat, 0.44, 0.62);
    addBox('l1TimberSoffit', W + 1.2, 0.1, D * 0.78, 0, l1SlabY - 0.25, -D * 0.08, this.timberMat, 0.46, 0.64, false);

    // === PHASE 4 (0.52 -> 0.78): Upper Levels (for 2- and 3-level blueprints) ===
    if (spec.levels >= 2) {
      const uY = l1SlabY + 0.22 + floorH * 0.5;
      const uW = blueprintId === 'pavilion' ? W * 0.76 : W * 0.88;
      const uD = D * 0.62;
      const uX = blueprintId === 'pavilion' ? W * 0.08 : 0;

      addBox('ufBackWall', uW, floorH, 0.35, uX, uY, -D * 0.44, this.wallMat, 0.52, 0.68);
      addBox('ufLeftWall', 0.35, floorH, uD, uX - uW * 0.5, uY, -D * 0.13, this.wallMat, 0.54, 0.7);
      addBox('ufRightWall', 0.35, floorH, uD, uX + uW * 0.5, uY, -D * 0.13, this.wallMat, 0.55, 0.71);
      addBox('ufStoneAccent', 4.0, floorH, 0.5, uX - uW * 0.22, uY, D * 0.15, this.accentStoneMat, 0.56, 0.72);

      // Upper roof cantilever & rooftop green planter band
      const roofY = l1SlabY + 0.22 + floorH + 0.24;
      addBox('ufRoofSlab', uW + 2.4, 0.48, uD + 2.6, uX, roofY, -D * 0.1, this.slabMat, 0.6, 0.76);
      addBox('ufRoofSoffit', uW + 1.8, 0.1, uD + 2.0, uX, roofY - 0.26, -D * 0.1, this.timberMat, 0.62, 0.78, false);
      addBox('ufGreenRoof', uW * 0.88, 0.22, uD * 0.76, uX, roofY + 0.34, -D * 0.12, this.lawnMat, 0.68, 0.84, false);

      // Upper panoramic glazing + balcony glass balustrade
      addBox('ufGlassFront', uW * 0.92, floorH - 0.12, 0.08, uX, uY, D * 0.16, this.glassMat, 0.68, 0.84, false);
      addBox('ufBalustrade', W * 0.94, 1.1, 0.08, 0, l1SlabY + 0.78, D * 0.31, this.glassMat, 0.72, 0.86, false);

      if (spec.levels >= 3) {
        // Penthouse sky-lounge pavilion for The Ridge Mansion
        const pY = roofY + 0.24 + floorH * 0.5;
        addBox('penthouseBack', W * 0.48, floorH, 0.35, -W * 0.12, pY, -D * 0.34, this.wallMat, 0.64, 0.78);
        addBox('penthouseGlass', W * 0.48, floorH - 0.1, 0.08, -W * 0.12, pY, -D * 0.04, this.glassMat, 0.72, 0.86, false);
        addBox('penthouseRoof', W * 0.56, 0.42, D * 0.42, -W * 0.12, roofY + 0.24 + floorH + 0.2, -D * 0.18, this.slabMat, 0.68, 0.82);
      }
    } else {
      // Single-level Courtyard Residence: floating roof pergola & courtyard planters
      addBox('courtyardRoofGarden', W * 0.86, 0.22, D * 0.66, 0, l1SlabY + 0.34, -D * 0.08, this.lawnMat, 0.62, 0.78, false);
      addBox('pergolaBeam1', W * 0.5, 0.24, 0.24, 0, l1SlabY - 0.1, D * 0.25, this.timberMat, 0.66, 0.8);
    }

    // Ground floor full-height sliding glass doors (leaving center 4m open for walk-in tour!)
    addBox('gfGlassLeft', W * 0.36, floorH - 0.1, 0.08, -W * 0.28, gY, D * 0.22, this.glassMat, 0.68, 0.84, false);
    addBox('gfGlassRight', W * 0.34, floorH - 0.1, 0.08, W * 0.29, gY, D * 0.22, this.glassMat, 0.7, 0.85, false);

    // === PHASE 5 (0.80 -> 0.98): Interior AAA Walkthrough Furnishings & Warm Lighting ===
    const floorY = 0.56;
    // Double-volume lounge L-sofa + coffee table + rug
    addBox('loungeRug', 5.4, 0.04, 4.0, -3.2, floorY + 0.02, 0.4, this.accentStoneMat, 0.8, 0.9, false);
    addBox('loungeSofaMain', 4.2, 0.78, 1.05, -3.2, floorY + 0.4, -1.0, this.fabricMat, 0.82, 0.92);
    addBox('loungeSofaChaise', 1.1, 0.78, 2.4, -4.8, floorY + 0.4, 0.2, this.fabricMat, 0.83, 0.93);
    addBox('coffeeTable', 2.0, 0.38, 1.1, -3.0, floorY + 0.2, 0.6, this.furnitureMat, 0.84, 0.94);

    // Designer kitchen island & dining table (right wing)
    addBox('kitchenIsland', 4.4, 0.95, 1.25, 5.2, floorY + 0.48, -2.6, this.slabMat, 0.82, 0.93);
    addBox('diningTable', 3.4, 0.78, 1.3, 4.8, floorY + 0.4, 1.1, this.furnitureMat, 0.84, 0.95);

    // Floating timber staircase leading up to level 2
    if (spec.levels >= 2) {
      for (let s = 0; s < 10; s++) {
        addBox(
          `stairStep_${s}`,
          1.5,
          0.12,
          0.38,
          1.4,
          floorY + 0.32 + s * 0.34,
          -4.2 + s * 0.38,
          this.timberMat,
          0.78,
          0.92
        );
      }
    }

    // Poolside sun loungers
    addBox('lounger1', 0.85, 0.36, 2.1, 5.2, floorY + 0.14, D * 0.42, this.fabricMat, 0.86, 0.97);
    addBox('lounger2', 0.85, 0.36, 2.1, 6.8, floorY + 0.14, D * 0.42, this.fabricMat, 0.88, 0.98);

    // Warm architectural interior point lights
    const loungeLight = new PointLight('interiorLoungeLight', new Vector3(-2.5, 3.0, 0.2), this.scene);
    loungeLight.diffuse = new Color3(1.0, 0.86, 0.66);
    loungeLight.intensity = 1.6;
    loungeLight.range = 18;
    loungeLight.parent = this.houseRoot;
    this.interiorLights.push(loungeLight);

    const kitchenLight = new PointLight('interiorKitchenLight', new Vector3(5.0, 3.0, -1.2), this.scene);
    kitchenLight.diffuse = new Color3(1.0, 0.9, 0.74);
    kitchenLight.intensity = 1.4;
    kitchenLight.range = 16;
    kitchenLight.parent = this.houseRoot;
    this.interiorLights.push(kitchenLight);

    if (animate) {
      this.buildProgress = 0;
      this.isBuilding = true;
      this.applyAnimationAt(0);
    } else {
      this.buildProgress = 1;
      this.isBuilding = false;
      this.applyAnimationAt(1);
      if (this.holoScanMesh) this.holoScanMesh.isVisible = false;
    }

    return spec;
  }

  /**
   * Loads a user-uploaded custom .GLB or .GLTF architectural model (e.g., from Blender)
   * directly onto the selected Blue Build Box at 1:1 metric scale.
   */
  public async loadCustomGlbFile(
    file: File,
    position: Vector3,
    rotationRad: number,
    onDone?: (msg: string) => void
  ): Promise<void> {
    this.clearHouse();
    this.houseRoot.position.copyFrom(position);
    this.houseRoot.rotation.y = rotationRad;
    this.houseRoot.setEnabled(true);

    const url = URL.createObjectURL(file);
    try {
      const result = await SceneLoader.ImportMeshAsync('', '', url, this.scene, undefined, '.glb');
      const rootNode = new TransformNode('customGlbContainer', this.scene);
      rootNode.parent = this.houseRoot;

      for (const m of result.meshes) {
        if (!m.parent) {
          m.parent = rootNode;
        }
        m.receiveShadows = true;
        this.shadowGen.addShadowCaster(m, false);
      }

      // Snap bottom of bounding box cleanly to ground Y=0
      const bounds = rootNode.getHierarchyBoundingVectors(true);
      rootNode.position.y = -bounds.min.y;

      onDone?.(`Loaded custom Blender/BIM model: ${file.name} (1:1 metric scale)`);
    } catch (err) {
      console.error('[BlueprintHouseBuilder] Failed to load custom GLB:', err);
      onDone?.(`Could not load ${file.name} — please ensure it is a valid .glb/.gltf file.`);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private tickBuildAnimation(): void {
    if (!this.isBuilding) return;
    const dt = Math.min(0.05, this.scene.getEngine().getDeltaTime() / 1000);
    this.buildProgress = Math.min(1, this.buildProgress + dt / this.buildDurationSec);
    this.applyAnimationAt(this.buildProgress);

    let stageLabel = 'Blueprint Laser Survey';
    if (this.buildProgress > 0.8) stageLabel = 'Interior Furnishings & Warm Lighting';
    else if (this.buildProgress > 0.62) stageLabel = 'Glazing, Balustrades & Infinity Pool';
    else if (this.buildProgress > 0.35) stageLabel = 'Structural Slabs & Sandstone Masonry';
    else if (this.buildProgress > 0.14) stageLabel = 'Foundation Plinth & Pool Basin';

    const done = this.buildProgress >= 1;
    if (done) {
      this.isBuilding = false;
      if (this.holoScanMesh) this.holoScanMesh.isVisible = false;
    }
    this.onBuildProgress?.(Math.round(this.buildProgress * 100), stageLabel, done);
  }

  private applyAnimationAt(t: number): void {
    if (this.holoScanMesh) {
      this.holoScanMesh.isVisible = t < 0.96;
      this.blueprintHoloMat.alpha = t < 0.7 ? 0.34 : Math.max(0, (0.96 - t) * 1.2);
    }

    for (const part of this.animatedParts) {
      if (t <= part.phaseStart) {
        part.mesh.isVisible = false;
        part.mesh.scaling.y = 0.01;
      } else if (t >= part.phaseEnd) {
        part.mesh.isVisible = true;
        part.mesh.position.y = part.targetY;
        part.mesh.scaling.y = 1;
      } else {
        part.mesh.isVisible = true;
        const localT = (t - part.phaseStart) / Math.max(0.001, part.phaseEnd - part.phaseStart);
        // Smooth cubic ease-out
        const ease = 1 - Math.pow(1 - localT, 3);
        part.mesh.position.y = part.riseFromY + (part.targetY - part.riseFromY) * ease;
        part.mesh.scaling.y = Math.max(0.05, ease);
      }
    }
  }
}
