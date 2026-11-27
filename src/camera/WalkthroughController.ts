import {
  Scene,
  ArcRotateCamera,
  FreeCamera,
  Vector3,
  Matrix,
} from '@babylonjs/core';

export type WalkthroughMode = 'orbit' | 'drone' | 'pedestrian' | 'interior' | 'golf';

/**
 * Manages seamless transitions between Masterplan Orbit, Drone Flyover,
 * Pedestrian Eye-Level (1.70m metric height + WASD), Guided Interior Virtual Tour,
 * and View from Golf Course.
 */
export class WalkthroughController {
  private scene: Scene;
  private canvas: HTMLCanvasElement;
  public orbitCamera: ArcRotateCamera;
  public walkCamera: FreeCamera;
  public mode: WalkthroughMode = 'orbit';

  private houseOrigin = new Vector3(0, 0, 0);
  private houseRotationY = 0;
  private tourTime = 0;
  private droneAngle = -0.8;

  constructor(scene: Scene, canvas: HTMLCanvasElement) {
    this.scene = scene;
    this.canvas = canvas;

    this.orbitCamera = new ArcRotateCamera(
      'masterplanOrbitCam',
      -Math.PI * 0.35,
      Math.PI * 0.33,
      92,
      new Vector3(0, 2, 0),
      scene
    );
    this.orbitCamera.attachControl(canvas, true);
    this.orbitCamera.lowerRadiusLimit = 14;
    this.orbitCamera.upperRadiusLimit = 1450;
    this.orbitCamera.lowerBetaLimit = 0.14;
    this.orbitCamera.upperBetaLimit = Math.PI * 0.47;
    this.orbitCamera.wheelPrecision = 2.5;
    this.orbitCamera.panningSensibility = 45;
    this.orbitCamera.maxZ = 8000;

    this.walkCamera = new FreeCamera('walkthroughCam', new Vector3(0, 1.75, 18), scene);
    this.walkCamera.speed = 0.38;
    this.walkCamera.inertia = 0.72;
    this.walkCamera.angularSensibility = 3200;
    this.walkCamera.minZ = 0.15;
    this.walkCamera.maxZ = 3000;
    // WASD + Arrow keys
    this.walkCamera.keysUp = [87, 38];
    this.walkCamera.keysDown = [83, 40];
    this.walkCamera.keysLeft = [65, 37];
    this.walkCamera.keysRight = [68, 39];

    scene.activeCamera = this.orbitCamera;

    scene.onBeforeRenderObservable.add(() => {
      const dt = Math.min(0.05, scene.getEngine().getDeltaTime() / 1000);
      if (this.mode === 'drone') {
        this.droneAngle += dt * 0.22;
        this.orbitCamera.alpha = this.droneAngle;
        this.orbitCamera.beta = 1.06 + Math.sin(this.droneAngle * 0.8) * 0.08;
        this.orbitCamera.radius = 52;
      } else if (this.mode === 'interior') {
        this.tickInteriorTour(dt);
      } else if (this.mode === 'pedestrian') {
        // Clamp pedestrian eye-level height to metric 1.72m above the active plot's real terrain elevation
        const baseY = this.houseOrigin.y;
        this.walkCamera.position.y = Math.max(baseY + 1.72, Math.min(baseY + 7.0, this.walkCamera.position.y));
      }
    });
  }

  public setFocusTarget(pos: Vector3, rotationY: number): void {
    this.houseOrigin.copyFrom(pos);
    this.houseRotationY = rotationY;
    if (this.mode === 'orbit' || this.mode === 'drone') {
      this.orbitCamera.setTarget(new Vector3(pos.x, pos.y + 3.0, pos.z));
    }
  }

  public setMode(mode: WalkthroughMode): void {
    this.mode = mode;

    if (mode === 'orbit') {
      this.walkCamera.detachControl();
      this.scene.activeCamera = this.orbitCamera;
      this.orbitCamera.attachControl(this.canvas, true);
      this.orbitCamera.setTarget(new Vector3(this.houseOrigin.x, this.houseOrigin.y + 2.5, this.houseOrigin.z));
      this.orbitCamera.radius = 86;
      this.orbitCamera.beta = Math.PI * 0.34;
    } else if (mode === 'drone') {
      this.walkCamera.detachControl();
      this.scene.activeCamera = this.orbitCamera;
      this.orbitCamera.attachControl(this.canvas, true);
      this.droneAngle = this.orbitCamera.alpha;
      this.orbitCamera.setTarget(new Vector3(this.houseOrigin.x, this.houseOrigin.y + 4.0, this.houseOrigin.z));
    } else if (mode === 'golf') {
      this.walkCamera.detachControl();
      this.scene.activeCamera = this.orbitCamera;
      this.orbitCamera.attachControl(this.canvas, true);
      this.orbitCamera.setTarget(new Vector3(this.houseOrigin.x, this.houseOrigin.y + 4.0, this.houseOrigin.z));
      this.orbitCamera.alpha = this.houseRotationY + Math.PI * 0.42;
      this.orbitCamera.beta = 1.38;
      this.orbitCamera.radius = 74;
    } else if (mode === 'pedestrian') {
      this.orbitCamera.detachControl();
      this.scene.activeCamera = this.walkCamera;
      this.walkCamera.attachControl(this.canvas, true);
      const startLocal = new Vector3(0, 1.75, 16);
      const lookLocal = new Vector3(0, 2.2, 0);
      this.walkCamera.position.copyFrom(this.localToWorld(startLocal));
      this.walkCamera.setTarget(this.localToWorld(lookLocal));
    } else if (mode === 'interior') {
      this.orbitCamera.detachControl();
      this.scene.activeCamera = this.walkCamera;
      this.walkCamera.attachControl(this.canvas, true);
      this.tourTime = 0;
    }
  }

  private localToWorld(local: Vector3): Vector3 {
    const rot = Matrix.RotationY(this.houseRotationY);
    const v = Vector3.TransformCoordinates(local, rot);
    return v.add(this.houseOrigin);
  }

  /**
   * Smooth cinematic guided AAA Interior Virtual Tour:
   * Pool Terrace -> Double-Volume Lounge -> Designer Kitchen -> Upper Master View
   */
  private tickInteriorTour(dt: number): void {
    this.tourTime += dt * 0.12;
    const waypoints: Array<{ pos: Vector3; look: Vector3 }> = [
      { pos: new Vector3(0, 1.8, 12.5), look: new Vector3(0, 2.2, -1) },      // Approach across pool terrace
      { pos: new Vector3(-0.5, 1.85, 4.5), look: new Vector3(-3.2, 1.8, -1) }, // Enter double-volume lounge
      { pos: new Vector3(-2.0, 1.85, 1.6), look: new Vector3(4.8, 1.8, -1.8) }, // Pan to kitchen & dining
      { pos: new Vector3(3.4, 1.9, 2.6), look: new Vector3(-2.5, 1.5, 8.2) },  // Look out over infinity pool
      { pos: new Vector3(2.0, 5.4, 5.5), look: new Vector3(-1.0, 3.8, -2.0) }, // Upper balcony panorama
    ];

    const segCount = waypoints.length;
    const t = this.tourTime % segCount;
    const idx = Math.floor(t);
    const nextIdx = (idx + 1) % segCount;
    const frac = t - idx;
    const smooth = frac * frac * (3 - 2 * frac);

    const p = Vector3.Lerp(waypoints[idx].pos, waypoints[nextIdx].pos, smooth);
    const l = Vector3.Lerp(waypoints[idx].look, waypoints[nextIdx].look, smooth);

    this.walkCamera.position.copyFrom(this.localToWorld(p));
    this.walkCamera.setTarget(this.localToWorld(l));
  }
}
