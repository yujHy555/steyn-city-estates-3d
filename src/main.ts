import './style.css';
import {
  Engine,
  Scene,
  PointerEventTypes,
  Vector3,
} from '@babylonjs/core';
import { GeoProjection, STEYN_CITY_ORIGIN } from './geo/GeoProjection';
import { MapLayerMode } from './map/SatelliteTileSystem';
import { MapNGTerrainSystem } from './map/MapNGTerrainSystem';
import { MapNGWorldLoader } from './map/MapNGWorldLoader';
import { searchAddressOrPlot, CURATED_PLOTS } from './map/Geocoder';
import { SunStudySystem } from './lighting/SunStudySystem';
import { PlotManager } from './builder/PlotManager';
import {
  BlueprintHouseBuilder,
  BlueprintId,
  BLUEPRINT_CATALOG,
  FinishPresetId,
} from './builder/BlueprintHouseBuilder';
import {
  WalkthroughController,
  WalkthroughMode,
  INTERIOR_TOUR_STOPS,
} from './camera/WalkthroughController';

class SteynCityApp {
  private engine: Engine;
  private scene: Scene;
  private projection: GeoProjection;
  private mapngTerrain: MapNGTerrainSystem;
  private mapngWorld: MapNGWorldLoader;
  private sunStudy: SunStudySystem;
  private plotManager: PlotManager;
  private houseBuilder: BlueprintHouseBuilder;
  private cameraCtrl: WalkthroughController;

  private activeBlueprintId: BlueprintId = 'horizon';
  private placeBlueBoxMode = false;
  private currentPlotLabel = 'PLOT 412 • THE RESERVE';

  constructor() {
    const canvas = document.getElementById('renderCanvas') as HTMLCanvasElement;
    this.engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
    this.scene = new Scene(this.engine);

    this.projection = new GeoProjection(STEYN_CITY_ORIGIN);
    this.sunStudy = new SunStudySystem(this.scene);
    this.cameraCtrl = new WalkthroughController(this.scene, canvas);
    this.mapngTerrain = new MapNGTerrainSystem(this.scene);
    this.mapngWorld = new MapNGWorldLoader(this.scene, this.sunStudy.shadowGen);
    this.plotManager = new PlotManager(this.scene);
    this.houseBuilder = new BlueprintHouseBuilder(this.scene, this.sunStudy.shadowGen);

    const elevSampler = (x: number, z: number) => this.mapngTerrain.getElevationAt(x, z);
    this.plotManager.setElevationSampler(elevSampler);
    this.mapngWorld.setElevationSampler(elevSampler);

    this.cameraCtrl.onTourUpdate = (stopIdx, pct, paused, localPos, localLook) => {
      this.syncInteriorTourUI(stopIdx, pct, paused, localPos, localLook);
    };

    this.bindPointerInteractions();
    this.bindUI();
    void this.bootInitialScene();

    this.engine.runRenderLoop(() => {
      this.scene.render();
    });

    window.addEventListener('resize', () => {
      this.engine.resize();
    });
    window.addEventListener('orientationchange', () => {
      setTimeout(() => this.engine.resize(), 180);
    });

    this.bindMobileDrawerToggles();
  }

  private bindMobileDrawerToggles(): void {
    const leftMaster = document.getElementById('panelLeftMasterplan');
    const leftInt = document.getElementById('panelLeftInterior');
    const rightPanel = document.querySelector<HTMLElement>('.panel-right');
    const dockMaster = document.getElementById('bottomDockMasterplan');
    const dockInt = document.getElementById('bottomDockInterior');

    const btnLeft = document.getElementById('btnToggleLeftPanel');
    const btnRight = document.getElementById('btnToggleRightPanel');
    const btnDock = document.getElementById('btnToggleBottomDock');

    // On compact landscape phones/tablets, start with Right Tools collapsed so the 3D scene breathes
    const isCompact = window.innerWidth <= 1024 || window.innerHeight <= 660;
    if (isCompact && rightPanel) {
      rightPanel.classList.add('mob-collapsed');
      btnRight?.classList.remove('active');
    }

    btnLeft?.addEventListener('click', () => {
      const collapsed = leftMaster?.classList.toggle('mob-collapsed');
      leftInt?.classList.toggle('mob-collapsed', Boolean(collapsed));
      btnLeft.classList.toggle('active', !collapsed);
    });
    btnRight?.addEventListener('click', () => {
      const collapsed = rightPanel?.classList.toggle('mob-collapsed');
      btnRight.classList.toggle('active', !collapsed);
    });
    btnDock?.addEventListener('click', () => {
      const collapsed = dockMaster?.classList.toggle('mob-collapsed');
      dockInt?.classList.toggle('mob-collapsed', Boolean(collapsed));
      btnDock.classList.toggle('active', !collapsed);
    });
  }

  private setStatus(msg: string): void {
    const el = document.getElementById('statusBanner');
    if (el) el.textContent = msg;
  }

  /**
   * Grades the real MapNG 3D terrain vertices cleanly beneath the active build zone so the
   * property foundation sits 100% flush with the terrain surface (zero floating, zero clipping).
   */
  private gradeAndSnapBuildZone(widthM: number, depthM: number): Vector3 {
    const box = this.plotManager.getBlueBoxState();
    const padY = this.mapngTerrain.gradeTerrainPad(
      box.position.x,
      box.position.z,
      widthM,
      depthM,
      box.rotationRad
    );
    const snapped = new Vector3(box.position.x, padY, box.position.z);
    this.plotManager.moveBlueBoxTo(snapped);
    this.plotManager.refreshElevations();
    this.mapngWorld.setClearZone(snapped.x, snapped.z, Math.max(widthM, depthM) * 0.75 + 14);
    this.updateBlueBoxReadout();
    return snapped;
  }

  private async bootInitialScene(): Promise<void> {
    await this.mapngTerrain.load((s) => this.setStatus(s));

    this.plotManager.refreshElevations();
    this.selectPlotAndSyncUI('plot-412', false);

    // Grade terrain pad under Plot 412 and seat The Horizon Estate flush on the real surface
    const spec = BLUEPRINT_CATALOG[0];
    const snapped = this.gradeAndSnapBuildZone(spec.widthM, spec.depthM);
    const box = this.plotManager.getBlueBoxState();
    this.houseBuilder.buildBlueprint('horizon', snapped, box.rotationRad, false);
    this.cameraCtrl.setFocusTarget(snapped, box.rotationRad, false);
    this.cameraCtrl.setMode('orbit');

    // Load all 4,403 real MapNG buildings, 646 roads, 6,500 trees & 56 lakes onto the 3D terrain!
    void this.mapngWorld.load((s) => this.setStatus(s));
  }

  private selectPlotAndSyncUI(plotId: string, animateCamera = true): void {
    const plot = this.plotManager.selectPlot(plotId);
    if (!plot) return;
    this.currentPlotLabel = plot.title;

    const titleEl = document.getElementById('plotTitle');
    const metaEl = document.getElementById('plotMeta');
    const priceEl = document.getElementById('plotPrice');
    const statusEl = document.getElementById('plotStatus');
    const dockTitleEl = document.getElementById('dockTitle');

    const asl = this.mapngTerrain.getAslElevationAt(plot.localX, plot.localZ);
    if (titleEl) titleEl.textContent = plot.title;
    if (metaEl) {
      metaEl.textContent = `Vacant Stand | ${plot.areaSqm.toLocaleString()} m² | ${asl.toFixed(0)} m ASL`;
    }
    if (priceEl) priceEl.textContent = plot.priceZar;
    if (statusEl) {
      statusEl.textContent =
        plot.status === 'available'
          ? '● Available for 3D Modeling'
          : plot.status === 'reserved'
          ? '● Reserved Stand'
          : '● Sold Stand';
      statusEl.style.color =
        plot.status === 'available' ? '#4ade80' : plot.status === 'reserved' ? '#f59e0b' : '#9ca3af';
    }
    if (dockTitleEl) {
      dockTitleEl.textContent = `SELECT 3D ARCHITECTURAL MODEL TO PLACE ON ${plot.title.split('•')[0].trim()}`;
    }

    this.updateBlueBoxReadout();
    const box = this.plotManager.getBlueBoxState();
    this.cameraCtrl.setFocusTarget(box.position, box.rotationRad, animateCamera);
  }

  private updateBlueBoxReadout(): void {
    const box = this.plotManager.getBlueBoxState();
    const el = document.getElementById('blueBoxMetrics');
    if (el) {
      const area = Math.round(box.widthM * box.depthM);
      const asl = this.mapngTerrain.getAslElevationAt(box.position.x, box.position.z);
      el.textContent = `${box.widthM.toFixed(1)} m × ${box.depthM.toFixed(1)} m • ${area} m² • ${asl.toFixed(
        0
      )} m ASL`;
    }
  }

  private toggleBlueBoxMode(force?: boolean): void {
    this.placeBlueBoxMode = force !== undefined ? force : !this.placeBlueBoxMode;
    this.plotManager.setBlueBoxPlacementMode(this.placeBlueBoxMode);

    document.getElementById('btnPlaceBlueBox')?.classList.toggle('active', this.placeBlueBoxMode);
    document.getElementById('pillBlueBox')?.classList.toggle('blue-active', this.placeBlueBoxMode);
    document.getElementById('blueBoxHint')?.classList.toggle('hidden', !this.placeBlueBoxMode);

    if (this.placeBlueBoxMode) {
      this.setStatus('Blue Build Box Mode Active — Click any vacant plot on the MapNG 3D terrain');
    }
  }

  private triggerAnimatedBlueprintBuild(blueprintId?: BlueprintId): void {
    if (blueprintId) this.activeBlueprintId = blueprintId;
    const spec = BLUEPRINT_CATALOG.find((b) => b.id === this.activeBlueprintId) || BLUEPRINT_CATALOG[0];

    // Smoothly grade the real MapNG terrain surface underneath the property footprint first!
    const snapped = this.gradeAndSnapBuildZone(spec.widthM, spec.depthM);
    const box = this.plotManager.getBlueBoxState();

    this.toggleBlueBoxMode(false);
    this.cameraCtrl.setFocusTarget(snapped, box.rotationRad, true);

    const progressWrap = document.getElementById('buildProgressWrap');
    const stageEl = document.getElementById('buildStageLabel');
    const pctEl = document.getElementById('buildPctLabel');
    const barEl = document.getElementById('buildBarFill');
    progressWrap?.classList.remove('hidden');

    this.houseBuilder.buildBlueprint(
      this.activeBlueprintId,
      snapped,
      box.rotationRad,
      true,
      (pct, stage, done) => {
        if (stageEl) stageEl.textContent = stage;
        if (pctEl) pctEl.textContent = `${pct}%`;
        if (barEl) barEl.style.width = `${pct}%`;
        if (done) {
          this.setStatus(
            `${spec.name} aligned flush on graded terrain (${spec.areaSqm.toLocaleString()} m²) — Ready for 3D Interior Tour`
          );
          setTimeout(() => progressWrap?.classList.add('hidden'), 1800);
        }
      }
    );

    this.setStatus(`Grading terrain pad & constructing ${spec.name}...`);
  }

  private bindPointerInteractions(): void {
    this.scene.onPointerObservable.add((info) => {
      if (info.type !== PointerEventTypes.POINTERDOWN) return;
      if (info.event.button !== 0) return;

      const pick = this.scene.pick(this.scene.pointerX, this.scene.pointerY);
      if (!pick || !pick.hit || !pick.pickedPoint) return;

      if (this.placeBlueBoxMode) {
        this.plotManager.moveBlueBoxTo(pick.pickedPoint);
        this.updateBlueBoxReadout();
        const box = this.plotManager.getBlueBoxState();
        this.cameraCtrl.setFocusTarget(box.position, box.rotationRad, true);
        const coords = this.projection.metersToLatLon(box.position.x, box.position.z);
        const asl = this.mapngTerrain.getAslElevationAt(box.position.x, box.position.z);
        this.setStatus(
          `Blue Build Zone snapped to terrain at ${coords.lat.toFixed(5)}°, ${coords.lon.toFixed(
            5
          )}° (${asl.toFixed(1)} m ASL) — Click Animate Blueprint Build`
        );
        return;
      }

      const plotId = pick.pickedMesh?.metadata?.plotId as string | undefined;
      if (plotId) {
        this.selectPlotAndSyncUI(plotId, true);
        this.setStatus(`Flying to ${CURATED_PLOTS.find((p) => p.id === plotId)?.title || plotId}`);
      }
    });
  }

  private bindUI(): void {
    const searchInput = document.getElementById('addressSearchInput') as HTMLInputElement;
    const searchResults = document.getElementById('searchResults') as HTMLDivElement;
    const searchGoBtn = document.getElementById('searchGoBtn') as HTMLButtonElement;

    const runSearch = async () => {
      const q = searchInput.value.trim();
      if (!q) {
        searchResults.classList.add('hidden');
        return;
      }
      this.setStatus(`Searching "${q}"...`);
      const results = await searchAddressOrPlot(q);
      searchResults.innerHTML = '';

      if (results.length === 0) {
        searchResults.innerHTML =
          '<div class="search-result-item"><div class="search-result-title">No matching addresses found</div><div class="search-result-sub">Try "Plot 412", "Steyn City", "Cedar Road", or "William Nicol"</div></div>';
      } else {
        for (const r of results) {
          const item = document.createElement('div');
          item.className = 'search-result-item';
          item.innerHTML = `<div class="search-result-title">${r.label}</div><div class="search-result-sub">${r.subtitle}</div>`;
          item.onclick = () => {
            searchResults.classList.add('hidden');
            searchInput.value = r.label;
            this.toggleInteriorHud(false);

            if (r.plotId) {
              this.selectPlotAndSyncUI(r.plotId, true);
              this.setStatus(`Flying to ${r.label}...`);
            } else if (this.mapngTerrain.isPointInBounds(r.lat, r.lon)) {
              const m = this.projection.latLonToMeters(r.lat, r.lon);
              const elev = this.mapngTerrain.getElevationAt(m.x, m.z);
              const target = new Vector3(m.x, elev, m.z);
              this.currentPlotLabel = r.label.toUpperCase();
              const titleEl = document.getElementById('plotTitle');
              if (titleEl) titleEl.textContent = this.currentPlotLabel;
              this.plotManager.moveBlueBoxTo(target);
              this.updateBlueBoxReadout();
              // Smooth cinematic parabolic flight to the searched address!
              this.cameraCtrl.flyTo(target, 96, 1.8);
              this.toggleBlueBoxMode(true);
              const asl = this.mapngTerrain.getAslElevationAt(m.x, m.z);
              this.setStatus(
                `Flying to ${r.label} (${asl.toFixed(1)} m ASL) — Click vacant stand to place Blue Box`
              );
            } else {
              this.setStatus(
                `${r.label} is outside the 4 km × 4 km MapNG Ward 96 export bounds — try a Steyn City or Fourways address`
              );
            }
          };
          searchResults.appendChild(item);
        }
      }
      searchResults.classList.remove('hidden');
    };

    searchGoBtn.addEventListener('click', () => void runSearch());
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void runSearch();
    });

    // Layer tabs
    document.querySelectorAll<HTMLButtonElement>('.layer-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.layer-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const layer = btn.dataset.layer as MapLayerMode;
        this.mapngTerrain.setLayerMode(layer);
      });
    });

    // Feature Visibility Checkboxes (3D Property / MapNG Buildings / Roads / Trees / Water / Plots / Blue Box)
    (document.getElementById('chk3dModel') as HTMLInputElement).addEventListener('change', (e) => {
      this.houseBuilder.setVisible((e.target as HTMLInputElement).checked);
    });
    (document.getElementById('chkBuildings') as HTMLInputElement).addEventListener('change', (e) => {
      this.mapngWorld.setBuildingsVisible((e.target as HTMLInputElement).checked);
    });
    (document.getElementById('chkRoads') as HTMLInputElement).addEventListener('change', (e) => {
      this.mapngWorld.setRoadsVisible((e.target as HTMLInputElement).checked);
    });
    (document.getElementById('chkTrees') as HTMLInputElement).addEventListener('change', (e) => {
      this.mapngWorld.setTreesVisible((e.target as HTMLInputElement).checked);
    });
    (document.getElementById('chkWater') as HTMLInputElement).addEventListener('change', (e) => {
      this.mapngWorld.setWaterVisible((e.target as HTMLInputElement).checked);
    });
    (document.getElementById('chkPlots') as HTMLInputElement).addEventListener('change', (e) => {
      this.plotManager.setPlotsVisible((e.target as HTMLInputElement).checked);
    });
    (document.getElementById('chkBlueBox') as HTMLInputElement).addEventListener('change', (e) => {
      this.plotManager.setBlueBoxVisible((e.target as HTMLInputElement).checked);
    });

    // Top mode pills
    document.getElementById('pillBlueBox')?.addEventListener('click', () => {
      this.toggleInteriorHud(false);
      this.toggleBlueBoxMode();
    });
    document.getElementById('pillWalkthrough')?.addEventListener('click', () => {
      this.setWalkthroughMode('interior');
    });
    document.getElementById('pillSunStudy')?.addEventListener('click', () => {
      const slider = document.getElementById('sunSlider') as HTMLInputElement;
      slider.focus();
      this.setStatus('Use the Sun Study Slider on the right to inspect Johannesburg shadows');
    });

    // Blue box buttons
    document.getElementById('btnPlaceBlueBox')?.addEventListener('click', () => this.toggleBlueBoxMode());
    document.getElementById('btnRotateBox')?.addEventListener('click', () => {
      this.plotManager.rotateBlueBox(15);
      const box = this.plotManager.getBlueBoxState();
      this.houseBuilder.houseRoot.rotation.y = box.rotationRad;
    });

    // Blueprint dropdown & Build button
    const bpSelect = document.getElementById('blueprintSelect') as HTMLSelectElement;
    bpSelect.addEventListener('change', () => {
      this.selectBlueprintCard(bpSelect.value as BlueprintId);
    });

    document.getElementById('btnBuildBlueprint')?.addEventListener('click', () => {
      this.triggerAnimatedBlueprintBuild(this.activeBlueprintId);
    });

    document.getElementById('btnStartWalkthrough')?.addEventListener('click', () => {
      this.setWalkthroughMode('interior');
    });

    document.getElementById('btnOrbitReset')?.addEventListener('click', () => {
      this.setWalkthroughMode('orbit');
    });

    // Interior Guided Tour buttons
    document.getElementById('btnExitInterior')?.addEventListener('click', () => this.setWalkthroughMode('orbit'));
    document.getElementById('btnExitInteriorTop')?.addEventListener('click', () => this.setWalkthroughMode('orbit'));
    document.getElementById('btnTourPause')?.addEventListener('click', () => {
      const paused = this.cameraCtrl.toggleTourPause();
      const btn = document.getElementById('btnTourPause');
      if (btn) btn.textContent = paused ? '▶ RESUME TOUR' : '⏸ PAUSE TOUR';
    });
    document.getElementById('btnTourPrev')?.addEventListener('click', () => this.cameraCtrl.prevTourStop());
    document.getElementById('btnTourNext')?.addEventListener('click', () => this.cameraCtrl.nextTourStop());

    document.querySelectorAll<HTMLElement>('.tour-stop, .room-card').forEach((el) => {
      el.addEventListener('click', () => {
        const stopIdx = parseInt(el.dataset.stop || '0', 10);
        this.cameraCtrl.jumpToTourStop(stopIdx);
      });
    });

    // Sun study
    const sunSlider = document.getElementById('sunSlider') as HTMLInputElement;
    const sunLabel = document.getElementById('sunTimeLabel') as HTMLDivElement;
    sunSlider.addEventListener('input', () => {
      sunLabel.textContent = this.sunStudy.setTimeOfDay(parseFloat(sunSlider.value));
    });

    // Walkthrough mode buttons
    document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.cam as WalkthroughMode;
        this.setWalkthroughMode(mode);
      });
    });

    // Finish presets
    (document.getElementById('finishPresetSelect') as HTMLSelectElement).addEventListener('change', (e) => {
      this.houseBuilder.applyFinishPreset((e.target as HTMLSelectElement).value as FinishPresetId);
    });

    // Bottom dock cards
    document.querySelectorAll<HTMLButtonElement>('.model-card[data-blueprint]').forEach((card) => {
      card.addEventListener('click', () => {
        const id = card.dataset.blueprint as BlueprintId;
        this.selectBlueprintCard(id);
        this.triggerAnimatedBlueprintBuild(id);
      });
    });

    // Custom Blender .GLB/.GLTF upload (also grades terrain pad flush!)
    const glbInput = document.getElementById('glbUploadInput') as HTMLInputElement;
    glbInput.addEventListener('change', async () => {
      const file = glbInput.files?.[0];
      if (!file) return;
      const box = this.plotManager.getBlueBoxState();
      const snapped = this.gradeAndSnapBuildZone(box.widthM, box.depthM);
      this.setStatus(`Grading terrain pad & importing ${file.name} at 1:1 metric scale...`);
      await this.houseBuilder.loadCustomGlbFile(file, snapped, box.rotationRad, (msg) =>
        this.setStatus(msg)
      );
      glbInput.value = '';
    });
  }

  private selectBlueprintCard(id: BlueprintId): void {
    this.activeBlueprintId = id;
    const bpSelect = document.getElementById('blueprintSelect') as HTMLSelectElement;
    if (bpSelect) bpSelect.value = id;

    document.querySelectorAll<HTMLButtonElement>('.model-card[data-blueprint]').forEach((card) => {
      const isMatch = card.dataset.blueprint === id;
      card.classList.toggle('selected', isMatch);
      const existingBadge = card.querySelector('.badge-selected');
      if (isMatch && !existingBadge) {
        const badge = document.createElement('span');
        badge.className = 'badge-selected';
        badge.textContent = 'SELECTED';
        card.querySelector('.card-thumb')?.appendChild(badge);
      } else if (!isMatch && existingBadge) {
        existingBadge.remove();
      }
    });
  }

  private toggleInteriorHud(isInterior: boolean): void {
    document.getElementById('panelLeftMasterplan')?.classList.toggle('hidden', isInterior);
    document.getElementById('bottomDockMasterplan')?.classList.toggle('hidden', isInterior);
    document.getElementById('layerTabsBar')?.classList.toggle('hidden', isInterior);

    document.getElementById('panelLeftInterior')?.classList.toggle('hidden', !isInterior);
    document.getElementById('bottomDockInterior')?.classList.toggle('hidden', !isInterior);
    document.getElementById('interiorBreadcrumb')?.classList.toggle('hidden', !isInterior);
    document.getElementById('miniFloorplanCard')?.classList.toggle('hidden', !isInterior);

    if (isInterior) {
      const spec = this.houseBuilder.currentBlueprint;
      const titleEl = document.getElementById('interiorPlotTitle');
      const subEl = document.getElementById('interiorModelSub');
      const crumbEl = document.getElementById('interiorBreadcrumbText');
      if (titleEl) titleEl.textContent = this.currentPlotLabel;
      if (subEl) subEl.textContent = `${spec.name} (${spec.beds} Bed, ${spec.baths} Bath)`;
      if (crumbEl) {
        crumbEl.textContent = `${this.currentPlotLabel} › INTERIOR WALKTHROUGH: ${spec.name.toUpperCase()}`;
      }
    }
  }

  private syncInteriorTourUI(
    stopIdx: number,
    pct: number,
    paused: boolean,
    localPos: Vector3,
    localLook: Vector3
  ): void {
    const labelEl = document.getElementById('tourProgressLabel');
    const barEl = document.getElementById('tourBarFill');
    const pauseBtn = document.getElementById('btnTourPause');
    if (labelEl) labelEl.textContent = `Tour Progress: ${pct}% • Step ${stopIdx + 1} of ${INTERIOR_TOUR_STOPS.length}`;
    if (barEl) barEl.style.width = `${pct}%`;
    if (pauseBtn) pauseBtn.textContent = paused ? '▶ RESUME TOUR' : '⏸ PAUSE TOUR';

    document.querySelectorAll<HTMLLIElement>('.tour-stop').forEach((li) => {
      const idx = parseInt(li.dataset.stop || '0', 10);
      const stop = INTERIOR_TOUR_STOPS[idx];
      const active = idx === stopIdx;
      li.classList.toggle('active', active);
      li.textContent = active ? `▸ ${stop.title} (Current)` : idx < stopIdx ? `✓ ${stop.title}` : stop.title;
    });

    document.querySelectorAll<HTMLButtonElement>('.room-card').forEach((card) => {
      const idx = parseInt(card.dataset.stop || '0', 10);
      const active = idx === stopIdx;
      card.classList.toggle('selected', active);
      const badge = card.querySelector('.badge-selected');
      if (active && !badge) {
        const b = document.createElement('span');
        b.className = 'badge-selected';
        b.textContent = 'VIEWING';
        card.querySelector('.card-thumb')?.appendChild(b);
      } else if (!active && badge) {
        badge.remove();
      }
    });

    this.drawMiniFloorplan(localPos, localLook);
  }

  private drawMiniFloorplan(localPos: Vector3, localLook: Vector3): void {
    const canvas = document.getElementById('floorplanMiniCanvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Architectural blueprint walls
    ctx.strokeStyle = 'rgba(201, 169, 110, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(18, 16, w - 36, h - 42);
    // Internal room dividers
    ctx.beginPath();
    ctx.moveTo(w * 0.54, 16);
    ctx.lineTo(w * 0.54, h - 26);
    ctx.moveTo(18, h * 0.45);
    ctx.lineTo(w * 0.54, h * 0.45);
    ctx.stroke();

    // Infinity pool footprint at bottom
    ctx.fillStyle = 'rgba(41, 151, 255, 0.25)';
    ctx.strokeStyle = 'rgba(41, 151, 255, 0.7)';
    ctx.fillRect(28, h - 22, 86, 14);
    ctx.strokeRect(28, h - 22, 86, 14);

    // Map local house meters (-14..+14 X, -10..+10 Z) onto mini-canvas
    const toPx = (x: number, z: number) => ({
      px: w * 0.5 + (x / 16) * (w * 0.42),
      py: h * 0.5 + (z / 12) * (h * 0.38),
    });

    const p = toPx(localPos.x, localPos.z);
    const l = toPx(localLook.x, localLook.z);
    const ang = Math.atan2(l.py - p.py, l.px - p.px);

    // Golden vision cone
    ctx.save();
    ctx.translate(p.px, p.py);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 28, -0.45, 0.45);
    ctx.closePath();
    ctx.fillStyle = 'rgba(224, 195, 137, 0.34)';
    ctx.fill();
    ctx.restore();

    // Live camera dot
    ctx.beginPath();
    ctx.arc(p.px, p.py, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#e0c389';
    ctx.fill();
  }

  private setWalkthroughMode(mode: WalkthroughMode): void {
    const box = this.plotManager.getBlueBoxState();
    this.cameraCtrl.setFocusTarget(box.position, box.rotationRad, false);
    this.cameraCtrl.setMode(mode);
    this.toggleInteriorHud(mode === 'interior');

    document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.cam === mode);
    });

    const labels: Record<WalkthroughMode, string> = {
      orbit: 'Masterplan Orbit • Scroll to zoom • Right-Drag pan • WASD + Shift for fast glide',
      drone: 'Drone Flyover Active • Cinematic 360° Estate Orbit',
      pedestrian: 'Pedestrian Eye-Level (1.72 m) • Use WASD + Mouse Drag to explore',
      interior: '3D Interior Guided Tour Active • Use Room Selector or Prev/Next to explore',
      golf: 'Signature View from Steyn City Golf Course',
    };
    this.setStatus(labels[mode]);
  }
}

new SteynCityApp();
