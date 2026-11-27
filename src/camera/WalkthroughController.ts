import {
  Scene,
  ArcRotateCamera,
  FreeCamera,
  Vector3,
  Matrix,
} from '@babylonjs/core';

export type WalkthroughMode = 'orbit' | 'drone' | 'pedestrian' | 'interior' | 'golf';

export interface InteriorTourStop {
  id: number;
  title: string;
  shortTitle: string;
  subtitle: string;
  pos: Vector3;
  look: Vector3;
}

export const INTERIOR_TOUR_STOPS: InteriorTourStop[] = [
  {
    id: 0,
    title: '1. Entrance Foyer',
    shortTitle: '1. Entrance Foyer',
    subtitle: 'Double-volume arrival gallery & sandstone monolith',
    pos: new Vector3(4.5, 1.82, -5.8),
    look: new Vector3(-1.5, 2.0, 1.0),
  },
  {
    id: 1,
    title: '2. Great Room & Lounge',
    shortTitle: '2. Great Room',
    subtitle: 'Open-plan living with timber soffits & golf vistas',
    pos: new Vector3(-0.6, 1.85, 4.6),
    look: new Vector3(-3.2, 1.6, -1.2),
  },
  {
    id: 2,
    title: '3. Open-Plan Dining & Kitchen',
    shortTitle: '3. Kitchen & Dining',
    subtitle: 'Sculptural marble island & entertainer dining wing',
    pos: new Vector3(0.4, 1.85, 2.2),
    look: new Vector3(5.2, 1.5, -1.8),
  },
  {
    id: 3,
    title: '4. Covered Patio & Pool Terrace',
    shortTitle: '4. Covered Patio & Pool',
    subtitle: 'Seamless indoor-outdoor infinity lap pool deck',
    pos: new Vector3(4.8, 1.85, 7.6),
    look: new Vector3(-4.0, 1.2, 8.2),
  },
  {
    id: 4,
    title: '5. Master Bedroom Suite',
    shortTitle: '5. Master Suite',
    subtitle: 'Upper-level panoramic glass wing overlooking Steyn City',
    pos: new Vector3(-5.2, 5.45, -1.8),
    look: new Vector3(-2.5, 4.9, 8.0),
  },
  {
    id: 5,
    title: '6. Pyjama Lounge & Balcony',
    shortTitle: '6. Pyjama Lounge',
    subtitle: 'Cantilevered upper terrace & sunset view',
    pos: new Vector3(3.4, 5.45, 4.8),
    look: new Vector3(-2.5, 4.5, -2.5),
  },
];

interface FlightState {
  active: boolean;
  elapsed: number;
  duration: number;
  startTarget: Vector3;
  endTarget: Vector3;
  startRadius: number;
  endRadius: number;
  startBeta: number;
  endBeta: number;
  peakRadius: number;
}

/**
 * Manages fast, distance-scaled Masterplan Orbit navigation (4 km × 4 km estate),
 * smooth parabolic address/plot fly-to animations, Drone Flyover, Pedestrian Eye-Level (1.72m),
 * and the 6-stop Guided AAA Interior Virtual Tour.
 */
export class WalkthroughController {
  private scene: Scene;
  private canvas: HTMLCanvasElement;
  public orbitCamera: ArcRotateCamera;
  public walkCamera: FreeCamera;
  public mode: WalkthroughMode = 'orbit';

  private houseOrigin = new Vector3(0, 0, 0);
  private houseRotationY = 0;
  private droneAngle = -0.8;

  // Orbit keyboard fast-glide state
  private keysDown = new Set<string>();

  // Smooth camera flight animation
  private flight: FlightState = {
    active: false,
    elapsed: 0,
    duration: 1.8,
    startTarget: Vector3.Zero(),
    endTarget: Vector3.Zero(),
    startRadius: 90,
    endRadius: 90,
    startBeta: 1.0,
    endBeta: 1.0,
    peakRadius: 240,
  };

  // Guided interior tour state
  public tourPaused = false;
  public currentStopIdx = 0;
  private stopBlend = 0;
  private targetStopIdx = 0;
  private holdTimer = 0;
  private readonly stopTransitionSec = 2.6;
  private readonly stopHoldSec = 3.2;

  public onTourUpdate?: (
    stopIdx: number,
    progressPct: number,
    paused: boolean,
    localPos: Vector3,
    localLook: Vector3
  ) => void;

  constructor(scene: Scene, canvas: HTMLCanvasElement) {
    this.scene = scene;
    this.canvas = canvas;

    this.orbitCamera = new ArcRotateCamera(
      'masterplanOrbitCam',
      -Math.PI * 0.35,
      Math.PI * 0.33,
      98,
      new Vector3(0, 2, 0),
      scene
    );
    this.orbitCamera.attachControl(canvas, true);
    this.orbitCamera.lowerRadiusLimit = 14;
    this.orbitCamera.upperRadiusLimit = 1900;
    this.orbitCamera.lowerBetaLimit = 0.12;
    this.orbitCamera.upperBetaLimit = Math.PI * 0.48;
    // Percentage-based zoom feels effortless from 15 m all the way to 1,900 m
    this.orbitCamera.wheelDeltaPercentage = 0.075;
    this.orbitCamera.pinchDeltaPercentage = 0.04;
    this.orbitCamera.inertia = 0.72;
    this.orbitCamera.angularSensibilityX = 650;
    this.orbitCamera.angularSensibilityY = 650;
    this.orbitCamera.panningInertia = 0.65;
    this.orbitCamera.panningAxis = new Vector3(1, 0, 1);
    this.orbitCamera.maxZ = 9500;

    this.walkCamera = new FreeCamera('walkthroughCam', new Vector3(0, 1.8, 16), scene);
    this.walkCamera.speed = 0.45;
    this.walkCamera.inertia = 0.72;
    this.walkCamera.angularSensibility = 2600;
    this.walkCamera.minZ = 0.12;
    this.walkCamera.maxZ = 5000;
    this.walkCamera.keysUp = [87, 38];
    this.walkCamera.keysDown = [83, 40];
    this.walkCamera.keysLeft = [65, 37];
    this.walkCamera.keysRight = [68, 39];

    scene.activeCamera = this.orbitCamera;

    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') {
        return;
      }
      this.keysDown.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keysDown.delete(e.code);
    });

    scene.onBeforeRenderObservable.add(() => {
      const dt = Math.min(0.05, scene.getEngine().getDeltaTime() / 1000);

      // 1. Scale orbit panning speed dynamically with camera altitude so traversing 4 km is fast!
      if (this.scene.activeCamera === this.orbitCamera) {
        const r = Math.max(18, this.orbitCamera.radius);
        this.orbitCamera.panningSensibility = Math.max(1.2, 650 / r);
        this.tickOrbitFastGlide(dt, r);
      }

      // 2. Smooth parabolic Fly-To animation
      if (this.flight.active) {
        this.tickFlight(dt);
        return;
      }

      if (this.mode === 'drone') {
        this.droneAngle += dt * 0.24;
        this.orbitCamera.alpha = this.droneAngle;
        this.orbitCamera.beta = 1.06 + Math.sin(this.droneAngle * 0.8) * 0.08;
        this.orbitCamera.radius = 54;
      } else if (this.mode === 'interior') {
        this.tickInteriorTour(dt);
      } else if (this.mode === 'pedestrian') {
        const baseY = this.houseOrigin.y;
        this.walkCamera.position.y = Math.max(baseY + 1.72, Math.min(baseY + 7.2, this.walkCamera.position.y));
      }
    });
  }

  private tickOrbitFastGlide(dt: number, radius: number): void {
    if (this.mode !== 'orbit' || this.flight.active) return;
    const forward = this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp');
    const back = this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown');
    const left = this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft');
    const right = this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight');
    if (!forward && !back && !left && !right) return;

    const boost = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight') ? 2.6 : 1.0;
    const speedMps = Math.max(35, radius * 1.15) * boost;

    const camForward = this.orbitCamera.target.subtract(this.orbitCamera.position);
    camForward.y = 0;
    if (camForward.lengthSquared() < 1e-4) return;
    camForward.normalize();
    const camRight = new Vector3(camForward.z, 0, -camForward.x);

    const move = Vector3.Zero();
    if (forward) move.addInPlace(camForward);
    if (back) move.subtractInPlace(camForward);
    if (right) move.addInPlace(camRight);
    if (left) move.subtractInPlace(camRight);

    if (move.lengthSquared() > 0) {
      move.normalize().scaleInPlace(speedMps * dt);
      this.orbitCamera.target.addInPlace(move);
    }
  }

  /**
   * Smoothly animates the camera along an elevated parabolic arc to any searched street address
   * or selected plot across the 4 km × 4 km MapNG terrain.
   */
  public flyTo(targetPos: Vector3, endRadius = 86, durationSec = 1.65): void {
    this.walkCamera.detachControl();
    this.scene.activeCamera = this.orbitCamera;
    this.orbitCamera.attachControl(this.canvas, true);
    this.mode = 'orbit';

    const endTarget = new Vector3(targetPos.x, targetPos.y + 3.0, targetPos.z);
    const dist = Vector3.Distance(this.orbitCamera.target, endTarget);

    this.flight = {
      active: true,
      elapsed: 0,
      duration: Math.max(0.9, Math.min(2.4, durationSec + dist / 1200)),
      startTarget: this.orbitCamera.target.clone(),
      endTarget,
      startRadius: this.orbitCamera.radius,
      endRadius,
      startBeta: this.orbitCamera.beta,
      endBeta: Math.PI * 0.34,
      peakRadius: Math.min(950, Math.max(this.orbitCamera.radius, endRadius) + dist * 0.42),
    };
  }

  private tickFlight(dt: number): void {
    this.flight.elapsed += dt;
    const rawT = Math.min(1, this.flight.elapsed / this.flight.duration);
    // Smooth cubic ease-in-out
    const t = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

    const curTarget = Vector3.Lerp(this.flight.startTarget, this.flight.endTarget, t);
    this.orbitCamera.setTarget(curTarget);

    // Parabolic zoom lift mid-flight so the CEO sees the Steyn City masterplan glide past
    const baseRadius = this.flight.startRadius + (this.flight.endRadius - this.flight.startRadius) * t;
    const arcLift = Math.sin(rawT * Math.PI) * (this.flight.peakRadius - baseRadius);
    this.orbitCamera.radius = baseRadius + Math.max(0, arcLift);
    this.orbitCamera.beta = this.flight.startBeta + (this.flight.endBeta - this.flight.startBeta) * t;

    if (rawT >= 1) {
      this.flight.active = false;
    }
  }

  public setFocusTarget(pos: Vector3, rotationY: number, animate = false): void {
    this.houseOrigin.copyFrom(pos);
    this.houseRotationY = rotationY;
    if (animate) {
      this.flyTo(pos, 86, 1.5);
    } else if (this.mode === 'orbit' || this.mode === 'drone') {
      this.orbitCamera.setTarget(new Vector3(pos.x, pos.y + 3.0, pos.z));
    }
  }

  public setMode(mode: WalkthroughMode): void {
    this.flight.active = false;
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
      const startLocal = new Vector3(0, 1.78, 16);
      const lookLocal = new Vector3(0, 2.2, 0);
      this.walkCamera.position.copyFrom(this.localToWorld(startLocal));
      this.walkCamera.setTarget(this.localToWorld(lookLocal));
    } else if (mode === 'interior') {
      this.orbitCamera.detachControl();
      this.scene.activeCamera = this.walkCamera;
      this.walkCamera.attachControl(this.canvas, true);
      this.tourPaused = false;
      this.currentStopIdx = 0;
      this.targetStopIdx = 0;
      this.stopBlend = 1;
      this.holdTimer = 0;
      const s = INTERIOR_TOUR_STOPS[0];
      this.walkCamera.position.copyFrom(this.localToWorld(s.pos));
      this.walkCamera.setTarget(this.localToWorld(s.look));
      this.onTourUpdate?.(0, 17, false, s.pos, s.look);
    }
  }

  public toggleTourPause(): boolean {
    this.tourPaused = !this.tourPaused;
    const s = INTERIOR_TOUR_STOPS[this.targetStopIdx];
    const pct = Math.round(((this.targetStopIdx + 1) / INTERIOR_TOUR_STOPS.length) * 100);
    this.onTourUpdate?.(this.targetStopIdx, pct, this.tourPaused, s.pos, s.look);
    return this.tourPaused;
  }

  public jumpToTourStop(idx: number): void {
    const total = INTERIOR_TOUR_STOPS.length;
    const clamped = ((idx % total) + total) % total;
    if (this.mode !== 'interior') {
      this.setMode('interior');
    }
    this.currentStopIdx = this.targetStopIdx;
    this.targetStopIdx = clamped;
    this.stopBlend = 0;
    this.holdTimer = 0;
  }

  public nextTourStop(): void {
    this.jumpToTourStop(this.targetStopIdx + 1);
  }

  public prevTourStop(): void {
    this.jumpToTourStop(this.targetStopIdx - 1);
  }

  private localToWorld(local: Vector3): Vector3 {
    const rot = Matrix.RotationY(this.houseRotationY);
    const v = Vector3.TransformCoordinates(local, rot);
    return v.add(this.houseOrigin);
  }

  private tickInteriorTour(dt: number): void {
    const fromStop = INTERIOR_TOUR_STOPS[this.currentStopIdx];
    const toStop = INTERIOR_TOUR_STOPS[this.targetStopIdx];

    if (this.stopBlend < 1) {
      this.stopBlend = Math.min(1, this.stopBlend + dt / this.stopTransitionSec);
    } else if (!this.tourPaused) {
      this.holdTimer += dt;
      if (this.holdTimer >= this.stopHoldSec) {
        this.currentStopIdx = this.targetStopIdx;
        this.targetStopIdx = (this.targetStopIdx + 1) % INTERIOR_TOUR_STOPS.length;
        this.stopBlend = 0;
        this.holdTimer = 0;
      }
    }

    const t = this.stopBlend;
    const smooth = t * t * (3 - 2 * t);
    const p = Vector3.Lerp(fromStop.pos, toStop.pos, smooth);
    const l = Vector3.Lerp(fromStop.look, toStop.look, smooth);

    // Subtle cinematic breathing sway when holding on a room
    if (this.stopBlend >= 1 && !this.tourPaused) {
      p.x += Math.sin(this.holdTimer * 0.8) * 0.25;
    }

    this.walkCamera.position.copyFrom(this.localToWorld(p));
    this.walkCamera.setTarget(this.localToWorld(l));

    const pct = Math.round(((this.targetStopIdx + smooth) / INTERIOR_TOUR_STOPS.length) * 100);
    this.onTourUpdate?.(this.targetStopIdx, Math.min(100, Math.max(8, pct)), this.tourPaused, p, l);
  }
}
