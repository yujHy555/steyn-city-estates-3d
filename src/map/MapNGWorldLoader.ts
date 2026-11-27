import {
  Scene,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Color3,
  Matrix,
  Vector3,
  Quaternion,
  VertexData,
  ShadowGenerator,
} from '@babylonjs/core';

interface MapNGWorldPayload {
  meta: {
    level: string;
    buildingCount: number;
    roadCount: number;
    treeCount: number;
    waterCount: number;
  };
  /** [cx, cz, widthM, depthM, rotRad, heightM] */
  buildings: Array<[number, number, number, number, number, number]>;
  /** { w: widthM, p: [x0, z0, x1, z1, ...] } */
  roads: Array<{ w: number; p: number[] }>;
  /** [x, z, scale] */
  trees: Array<[number, number, number]>;
  /** [cx, cz, widthM, depthM] */
  waters: Array<[number, number, number, number]>;
}

/**
 * High-performance Babylon.js loader for the extracted MapNG Steyn City world dataset:
 * - 4,403 real 3D buildings rendered in 2 ThinInstanced draw calls (body + cantilevered roof)
 * - 646 real drivable estate roads merged into 1 single terrain-draped asphalt mesh
 * - 6,500 real MapNG forest trees rendered in 2 ThinInstanced draw calls (trunk + foliage canopy)
 * - 56 real Steyn City golf lakes & ponds rendered in 1 ThinInstanced draw call
 * Supports instant dynamic clear-zone updates when placing a Blue Build Box on any vacant stand.
 */
export class MapNGWorldLoader {
  private scene: Scene;
  private shadowGen: ShadowGenerator;
  private getElevation: (x: number, z: number) => number = () => 0;

  private data: MapNGWorldPayload | null = null;
  private clearCenter = new Vector3(0, 0, 0);
  private clearRadiusM = 34;

  // Batched / ThinInstanced meshes
  private bldgBodyMesh: Mesh | null = null;
  private bldgRoofMesh: Mesh | null = null;
  private roadMesh: Mesh | null = null;
  private treeTrunkMesh: Mesh | null = null;
  private treeCrownMesh: Mesh | null = null;
  private waterMesh: Mesh | null = null;

  private buildingsVisible = true;
  private roadsVisible = true;
  private treesVisible = true;
  private waterVisible = true;

  constructor(scene: Scene, shadowGen: ShadowGenerator) {
    this.scene = scene;
    this.shadowGen = shadowGen;
  }

  public setElevationSampler(fn: (x: number, z: number) => number): void {
    this.getElevation = fn;
  }

  public async load(
    onStatus?: (msg: string) => void
  ): Promise<{ buildings: number; roads: number; trees: number; waters: number }> {
    onStatus?.('Loading MapNG 3D Buildings, Roads, Trees & Water...');
    const resp = await fetch('/mapng/steyn_city_world.json');
    if (!resp.ok) {
      throw new Error(`Failed to load /mapng/steyn_city_world.json (${resp.status})`);
    }
    this.data = (await resp.json()) as MapNGWorldPayload;

    this.buildRoadsMesh();
    this.buildBuildingsThinInstances();
    this.buildTreesThinInstances();
    this.buildWaterThinInstances();

    this.setBuildingsVisible(this.buildingsVisible);
    this.setRoadsVisible(this.roadsVisible);
    this.setTreesVisible(this.treesVisible);
    this.setWaterVisible(this.waterVisible);

    const { buildingCount, roadCount, treeCount, waterCount } = this.data.meta;
    onStatus?.(
      `MapNG World Active: ${buildingCount.toLocaleString()} Buildings • ${roadCount} Roads • ${treeCount.toLocaleString()} Trees • ${waterCount} Lakes`
    );
    return {
      buildings: buildingCount,
      roads: roadCount,
      trees: treeCount,
      waters: waterCount,
    };
  }

  /**
   * Updates the exclusion zone around the user's active Blue Build Box so no existing
   * MapNG tree or building overlaps the newly constructed residence.
   */
  public setClearZone(cx: number, cz: number, radiusM = 34): void {
    this.clearCenter.set(cx, 0, cz);
    this.clearRadiusM = radiusM;
    if (this.data) {
      this.refreshBuildingMatrices();
      this.refreshTreeMatrices();
    }
  }

  public setBuildingsVisible(v: boolean): void {
    this.buildingsVisible = v;
    if (this.bldgBodyMesh) this.bldgBodyMesh.isVisible = v;
    if (this.bldgRoofMesh) this.bldgRoofMesh.isVisible = v;
  }

  public setRoadsVisible(v: boolean): void {
    this.roadsVisible = v;
    if (this.roadMesh) this.roadMesh.isVisible = v;
  }

  public setTreesVisible(v: boolean): void {
    this.treesVisible = v;
    if (this.treeTrunkMesh) this.treeTrunkMesh.isVisible = v;
    if (this.treeCrownMesh) this.treeCrownMesh.isVisible = v;
  }

  public setWaterVisible(v: boolean): void {
    this.waterVisible = v;
    if (this.waterMesh) this.waterMesh.isVisible = v;
  }

  private buildBuildingsThinInstances(): void {
    if (!this.data) return;

    const bodyMat = new PBRMaterial('mapngBldgBodyMat', this.scene);
    bodyMat.albedoColor = new Color3(0.87, 0.84, 0.79);
    bodyMat.metallic = 0.02;
    bodyMat.roughness = 0.78;

    const roofMat = new PBRMaterial('mapngBldgRoofMat', this.scene);
    roofMat.albedoColor = new Color3(0.27, 0.29, 0.32);
    roofMat.metallic = 0.08;
    roofMat.roughness = 0.68;

    this.bldgBodyMesh = MeshBuilder.CreateBox('mapngBuildingsBody', { size: 1 }, this.scene);
    this.bldgBodyMesh.material = bodyMat;
    this.bldgBodyMesh.receiveShadows = true;
    this.bldgBodyMesh.isPickable = false;
    this.bldgBodyMesh.alwaysSelectAsActiveMesh = true;
    this.shadowGen.addShadowCaster(this.bldgBodyMesh, false);

    this.bldgRoofMesh = MeshBuilder.CreateBox('mapngBuildingsRoof', { size: 1 }, this.scene);
    this.bldgRoofMesh.material = roofMat;
    this.bldgRoofMesh.receiveShadows = true;
    this.bldgRoofMesh.isPickable = false;
    this.bldgRoofMesh.alwaysSelectAsActiveMesh = true;

    this.refreshBuildingMatrices();
  }

  private refreshBuildingMatrices(): void {
    if (!this.data || !this.bldgBodyMesh || !this.bldgRoofMesh) return;

    const bldgs = this.data.buildings;
    const clearSq = this.clearRadiusM * this.clearRadiusM;
    const bodyMats: number[] = [];
    const roofMats: number[] = [];

    const q = new Quaternion();
    const s = new Vector3();
    const t = new Vector3();
    const m = new Matrix();

    for (let i = 0; i < bldgs.length; i++) {
      const [cx, cz, w, d, rot, h] = bldgs[i];
      const dx = cx - this.clearCenter.x;
      const dz = cz - this.clearCenter.z;
      if (dx * dx + dz * dz < clearSq) continue;

      const groundY = this.getElevation(cx, cz);
      Quaternion.FromEulerAnglesToRef(0, rot, 0, q);

      // Anchor building 2.4m down into sloping terrain so zero buildings float
      const totalH = h + 2.4;
      s.set(w, totalH, d);
      t.set(cx, groundY + (h - 2.4) * 0.5, cz);
      Matrix.ComposeToRef(s, q, t, m);
      m.copyToArray(bodyMats, bodyMats.length);

      // Modern overhanging architectural roof slab
      s.set(w + 0.55, 0.42, d + 0.55);
      t.set(cx, groundY + h + 0.21, cz);
      Matrix.ComposeToRef(s, q, t, m);
      m.copyToArray(roofMats, roofMats.length);
    }

    this.bldgBodyMesh.thinInstanceSetBuffer('matrix', new Float32Array(bodyMats), 16, true);
    this.bldgRoofMesh.thinInstanceSetBuffer('matrix', new Float32Array(roofMats), 16, true);
  }

  /**
   * Builds ALL 646 real MapNG estate roads into a single unified WebGL mesh draped
   * cleanly over the 3D heightmap terrain (1 draw call total!).
   */
  private buildRoadsMesh(): void {
    if (!this.data) return;

    const positions: number[] = [];
    const indices: number[] = [];
    const uvs: number[] = [];
    let vertOffset = 0;

    for (const road of this.data.roads) {
      const pts = road.p;
      const numPts = pts.length / 2;
      if (numPts < 2) continue;
      const halfW = road.w * 0.5;

      // Subdivide long straight segments so roads conform smoothly to undulating hills
      const dense: Array<[number, number]> = [];
      for (let i = 0; i < numPts - 1; i++) {
        const x0 = pts[i * 2];
        const z0 = pts[i * 2 + 1];
        const x1 = pts[(i + 1) * 2];
        const z1 = pts[(i + 1) * 2 + 1];
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const steps = Math.max(1, Math.ceil(segLen / 10));
        for (let s = 0; s < steps; s++) {
          const f = s / steps;
          dense.push([x0 + (x1 - x0) * f, z0 + (z1 - z0) * f]);
        }
      }
      dense.push([pts[(numPts - 1) * 2], pts[(numPts - 1) * 2 + 1]]);

      let distAccum = 0;
      for (let i = 0; i < dense.length; i++) {
        const [x, z] = dense[i];
        const [px, pz] = dense[Math.max(0, i - 1)];
        const [nx, nz] = dense[Math.min(dense.length - 1, i + 1)];
        if (i > 0) distAccum += Math.hypot(x - px, z - pz);

        let dx = nx - px;
        let dz = nz - pz;
        const len = Math.hypot(dx, dz);
        if (len < 1e-4) {
          dx = 1;
          dz = 0;
        } else {
          dx /= len;
          dz /= len;
        }

        const perpX = -dz;
        const perpZ = dx;

        const lx = x + perpX * halfW;
        const lz = z + perpZ * halfW;
        const rx = x - perpX * halfW;
        const rz = z - perpZ * halfW;

        const ly = this.getElevation(lx, lz) + 0.26;
        const ry = this.getElevation(rx, rz) + 0.26;

        positions.push(lx, ly, lz, rx, ry, rz);
        uvs.push(0, distAccum * 0.1, 1, distAccum * 0.1);

        if (i > 0) {
          const a = vertOffset + (i - 1) * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          indices.push(a, c, b, b, c, d);
        }
      }
      vertOffset += dense.length * 2;
    }

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);

    const vdata = new VertexData();
    vdata.positions = positions;
    vdata.indices = indices;
    vdata.normals = normals;
    vdata.uvs = uvs;

    this.roadMesh = new Mesh('mapngSteynCityRoads', this.scene);
    vdata.applyToMesh(this.roadMesh);

    const roadMat = new PBRMaterial('mapngRoadAsphaltMat', this.scene);
    roadMat.albedoColor = new Color3(0.16, 0.17, 0.19);
    roadMat.metallic = 0.02;
    roadMat.roughness = 0.88;
    roadMat.backFaceCulling = false;
    roadMat.zOffset = -1.5;

    this.roadMesh.material = roadMat;
    this.roadMesh.receiveShadows = true;
    this.roadMesh.isPickable = false;
  }

  private buildTreesThinInstances(): void {
    if (!this.data) return;

    const trunkMat = new PBRMaterial('mapngTreeTrunkMat', this.scene);
    trunkMat.albedoColor = new Color3(0.32, 0.24, 0.17);
    trunkMat.metallic = 0.0;
    trunkMat.roughness = 0.94;

    const crownMat = new PBRMaterial('mapngTreeCrownMat', this.scene);
    crownMat.albedoColor = new Color3(0.2, 0.36, 0.17);
    crownMat.metallic = 0.0;
    crownMat.roughness = 0.86;

    this.treeTrunkMesh = MeshBuilder.CreateCylinder(
      'mapngTreesTrunk',
      { height: 4.0, diameterTop: 0.22, diameterBottom: 0.45, tessellation: 6 },
      this.scene
    );
    this.treeTrunkMesh.material = trunkMat;
    this.treeTrunkMesh.isPickable = false;
    this.treeTrunkMesh.alwaysSelectAsActiveMesh = true;

    this.treeCrownMesh = MeshBuilder.CreateIcoSphere(
      'mapngTreesCrown',
      { radius: 2.8, subdivisions: 1 },
      this.scene
    );
    this.treeCrownMesh.material = crownMat;
    this.treeCrownMesh.receiveShadows = true;
    this.treeCrownMesh.isPickable = false;
    this.treeCrownMesh.alwaysSelectAsActiveMesh = true;

    this.refreshTreeMatrices();
  }

  private refreshTreeMatrices(): void {
    if (!this.data || !this.treeTrunkMesh || !this.treeCrownMesh) return;

    const trees = this.data.trees;
    const clearSq = this.clearRadiusM * this.clearRadiusM;
    const trunkMats: number[] = [];
    const crownMats: number[] = [];

    const q = new Quaternion();
    const s = new Vector3();
    const t = new Vector3();
    const m = new Matrix();

    for (let i = 0; i < trees.length; i++) {
      const [x, z, scale] = trees[i];
      const dx = x - this.clearCenter.x;
      const dz = z - this.clearCenter.z;
      if (dx * dx + dz * dz < clearSq) continue;

      const groundY = this.getElevation(x, z);
      const yaw = ((i * 1.6180339) % 1) * Math.PI * 2;
      Quaternion.FromEulerAnglesToRef(0, yaw, 0, q);

      const sc = Math.max(0.45, Math.min(1.65, scale));
      s.set(sc, sc, sc);
      t.set(x, groundY + 1.8 * sc, z);
      Matrix.ComposeToRef(s, q, t, m);
      m.copyToArray(trunkMats, trunkMats.length);

      s.set(sc * 1.15, sc * 0.95, sc * 1.15);
      t.set(x, groundY + 5.1 * sc, z);
      Matrix.ComposeToRef(s, q, t, m);
      m.copyToArray(crownMats, crownMats.length);
    }

    this.treeTrunkMesh.thinInstanceSetBuffer('matrix', new Float32Array(trunkMats), 16, true);
    this.treeCrownMesh.thinInstanceSetBuffer('matrix', new Float32Array(crownMats), 16, true);
  }

  private buildWaterThinInstances(): void {
    if (!this.data || this.data.waters.length === 0) return;

    const waterMat = new PBRMaterial('mapngWaterMat', this.scene);
    waterMat.albedoColor = new Color3(0.08, 0.34, 0.42);
    waterMat.metallic = 0.22;
    waterMat.roughness = 0.1;
    waterMat.alpha = 0.88;

    this.waterMesh = MeshBuilder.CreateDisc('mapngWaterBodies', { radius: 0.5, tessellation: 20 }, this.scene);
    this.waterMesh.rotation.x = Math.PI * 0.5;
    this.waterMesh.bakeCurrentTransformIntoVertices();
    this.waterMesh.material = waterMat;
    this.waterMesh.isPickable = false;
    this.waterMesh.alwaysSelectAsActiveMesh = true;

    const mats: number[] = [];
    const q = Quaternion.Identity();
    const s = new Vector3();
    const t = new Vector3();
    const m = new Matrix();

    for (const [cx, cz, w, d] of this.data.waters) {
      const groundY = this.getElevation(cx, cz);
      s.set(w, 1, d);
      t.set(cx, groundY + 0.35, cz);
      Matrix.ComposeToRef(s, q, t, m);
      m.copyToArray(mats, mats.length);
    }

    this.waterMesh.thinInstanceSetBuffer('matrix', new Float32Array(mats), 16, true);
  }
}
