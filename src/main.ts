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
import { OsmContextLoader } from './map/OsmContextLoader';
import { searchAddressOrPlot, CURATED_PLOTS } from './map/Geocoder';
import { SunStudySystem } from './lighting/SunStudySystem';
import { PlotManager } from './builder/PlotManager';
import {
  BlueprintHouseBuilder,
  BlueprintId,
  FinishPresetId,
} from './builder/BlueprintHouseBuilder';
import { WalkthroughController, WalkthroughMode } from './camera/WalkthroughController';

class SteynCityApp {
  private engine: Engine;
  private scene: Scene;
  private projection: GeoProjection;
  private mapngTerrain: MapNGTerrainSystem;
  private osmContext: OsmContextLoader;
  private sunStudy: SunStudySystem;
  private plotManager: PlotManager;
  private houseBuilder: BlueprintHouseBuilder;
  private cameraCtrl: WalkthroughController;

  private activeBlueprintId: BlueprintId = 'horizon';
  private placeBlueBoxMode = false;

  constructor() {
    const canvas = document.getElementById('renderCanvas') as HTMLCanvasElement;
    this.engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
    this.scene = new Scene(this.engine);

    this.projection = new GeoProjection(STEYN_CITY_ORIGIN);
    this.sunStudy = new SunStudySystem(this.scene);
    this.cameraCtrl = new WalkthroughController(this.scene, canvas);
    this.mapngTerrain = new MapNGTerrainSystem(this.scene);
    this.osmContext = new OsmContextLoader(this.scene, this.projection, this.sunStudy.shadowGen);
    this.plotManager = new PlotManager(this.scene);
    this.houseBuilder = new BlueprintHouseBuilder(this.scene, this.sunStudy.shadowGen);

    const elevSampler = (x: number, z: number) => this.mapngTerrain.getElevationAt(x, z);
    this.plotManager.setElevationSampler(elevSampler);
    this.osmContext.setElevationSampler(elevSampler);

    this.bindPointerInteractions();
    this.bindUI();
    void this.bootInitialScene();

    this.engine.runRenderLoop(() => {
      this.scene.render();
    });

    window.addEventListener('resize', () => {
      this.engine.resize();
    });
  }

  private setStatus(msg: string): void {
    const el = document.getElementById('statusBanner');
    if (el) el.textContent = msg;
  }

  private async bootInitialScene(): Promise<void> {
    // 1. Load the real MapNG 4096m x 4096m 3D heightmap + 4K satellite orthophoto first
    await this.mapngTerrain.load((s) => this.setStatus(s));

    // 2. Snap curated Steyn City plots & Blue Build Box to exact real elevation
    this.plotManager.refreshElevations();
    this.selectPlotAndSyncUI('plot-412');

    // 3. Place initial Horizon Estate on Plot 412 right on the real Steyn City topography
    const box = this.plotManager.getBlueBoxState();
    this.houseBuilder.buildBlueprint('horizon', box.position, box.rotationRad, false);
    this.cameraCtrl.setFocusTarget(box.position, box.rotationRad);
    this.cameraCtrl.setMode('orbit');

    // 4. Stream real-world OSM buildings & roads snapped to the MapNG 3D elevation
    void this.osmContext.loadContextAround(STEYN_CITY_ORIGIN, 420, 36, (s) => this.setStatus(s));
  }

  private selectPlotAndSyncUI(plotId: string): void {
    const plot = this.plotManager.selectPlot(plotId);
    if (!plot) return;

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
    this.cameraCtrl.setFocusTarget(box.position, box.rotationRad);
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
    const box = this.plotManager.getBlueBoxState();

    this.toggleBlueBoxMode(false);
    this.cameraCtrl.setFocusTarget(box.position, box.rotationRad);
    if (this.cameraCtrl.mode !== 'orbit' && this.cameraCtrl.mode !== 'drone') {
      this.cameraCtrl.setMode('orbit');
    }

    const progressWrap = document.getElementById('buildProgressWrap');
    const stageEl = document.getElementById('buildStageLabel');
    const pctEl = document.getElementById('buildPctLabel');
    const barEl = document.getElementById('buildBarFill');
    progressWrap?.classList.remove('hidden');

    const spec = this.houseBuilder.buildBlueprint(
      this.activeBlueprintId,
      box.position,
      box.rotationRad,
      true,
      (pct, stage, done) => {
        if (stageEl) stageEl.textContent = stage;
        if (pctEl) pctEl.textContent = `${pct}%`;
        if (barEl) barEl.style.width = `${pct}%`;
        if (done) {
          this.setStatus(
            `${spec.name} constructed (${spec.areaSqm.toLocaleString()} m²) — Ready for 3D Interior Tour`
          );
          setTimeout(() => progressWrap?.classList.add('hidden'), 1800);
        }
      }
    );

    this.setStatus(`Constructing ${spec.name} from blueprint...`);
  }

  private bindPointerInteractions(): void {
    this.scene.onPointerObservable.add((info) => {
      if (info.type !== PointerEventTypes.POINTERDOWN) return;
      if (info.event.button !== 0) return;

      const pick = this.scene.pick(this.scene.pointerX, this.scene.pointerY);
      if (!pick || !pick.hit || !pick.pickedPoint) return;

      // 1. If Blue Build Box placement mode is active, drop the Blue Box right onto the 3D terrain!
      if (this.placeBlueBoxMode) {
        this.plotManager.moveBlueBoxTo(pick.pickedPoint);
        this.updateBlueBoxReadout();
        const box = this.plotManager.getBlueBoxState();
        this.cameraCtrl.setFocusTarget(box.position, box.rotationRad);
        const coords = this.projection.metersToLatLon(box.position.x, box.position.z);
        const asl = this.mapngTerrain.getAslElevationAt(box.position.x, box.position.z);
        this.setStatus(
          `Blue Build Zone placed at ${coords.lat.toFixed(5)}°, ${coords.lon.toFixed(
            5
          )}° (${asl.toFixed(1)} m ASL) — Click Animate Blueprint Build`
        );
        return;
      }

      // 2. Otherwise clicking a curated cadastral plot pad selects it
      const plotId = pick.pickedMesh?.metadata?.plotId as string | undefined;
      if (plotId) {
        this.selectPlotAndSyncUI(plotId);
        this.setStatus(`Selected ${CURATED_PLOTS.find((p) => p.id === plotId)?.title || plotId}`);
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
            if (r.plotId) {
              this.selectPlotAndSyncUI(r.plotId);
              this.cameraCtrl.setMode('orbit');
            } else if (this.mapngTerrain.isPointInBounds(r.lat, r.lon)) {
              // Fly directly to the exact metric coordinate on the 4km x 4km MapNG 3D Terrain!
              const m = this.projection.latLonToMeters(r.lat, r.lon);
              const elev = this.mapngTerrain.getElevationAt(m.x, m.z);
              const target = new Vector3(m.x, elev, m.z);
              this.plotManager.moveBlueBoxTo(target);
              this.updateBlueBoxReadout();
              this.cameraCtrl.setFocusTarget(target, 0);
              this.cameraCtrl.setMode('orbit');
              this.toggleBlueBoxMode(true);
              const asl = this.mapngTerrain.getAslElevationAt(m.x, m.z);
              this.setStatus(
                `Navigated to ${r.label} on MapNG 3D Terrain (${asl.toFixed(1)} m ASL) — Click vacant plot to place Blue Box`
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
        this.plotManager.setPlotsVisible(layer === 'cadastral' || layer === 'openplots' || layer === 'satellite');
        this.osmContext.setVisible(layer === 'mesh3d' || layer === 'satellite');
      });
    });

    // Top mode pills
    document.getElementById('pillBlueBox')?.addEventListener('click', () => this.toggleBlueBoxMode());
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

    // Right panel toggles & sun study
    (document.getElementById('toggle3dModel') as HTMLInputElement).addEventListener('change', (e) => {
      this.houseBuilder.setVisible((e.target as HTMLInputElement).checked);
    });
    (document.getElementById('toggleOsmContext') as HTMLInputElement).addEventListener('change', (e) => {
      this.osmContext.setVisible((e.target as HTMLInputElement).checked);
    });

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
    (document.getElementById('finishPresetSelect') as HTMLSelectElement).addEventListener(
      'change',
      (e) => {
        this.houseBuilder.applyFinishPreset((e.target as HTMLSelectElement).value as FinishPresetId);
      }
    );

    // Bottom dock cards
    document.querySelectorAll<HTMLButtonElement>('.model-card[data-blueprint]').forEach((card) => {
      card.addEventListener('click', () => {
        const id = card.dataset.blueprint as BlueprintId;
        this.selectBlueprintCard(id);
        this.triggerAnimatedBlueprintBuild(id);
      });
    });

    // Custom Blender .GLB/.GLTF upload
    const glbInput = document.getElementById('glbUploadInput') as HTMLInputElement;
    glbInput.addEventListener('change', async () => {
      const file = glbInput.files?.[0];
      if (!file) return;
      const box = this.plotManager.getBlueBoxState();
      this.setStatus(`Importing ${file.name} at 1:1 metric scale...`);
      await this.houseBuilder.loadCustomGlbFile(file, box.position, box.rotationRad, (msg) =>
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

  private setWalkthroughMode(mode: WalkthroughMode): void {
    const box = this.plotManager.getBlueBoxState();
    this.cameraCtrl.setFocusTarget(box.position, box.rotationRad);
    this.cameraCtrl.setMode(mode);

    document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.cam === mode);
    });

    const labels: Record<WalkthroughMode, string> = {
      orbit: 'Masterplan Orbit View • Drag to rotate, Scroll to zoom across 4 km × 4 km MapNG Estate',
      drone: 'Drone Flyover Active • Cinematic 360° Estate Orbit',
      pedestrian: 'Pedestrian Eye-Level (1.72 m) • Use WASD + Mouse Drag to explore',
      interior: 'AAA Interior Virtual Tour Active • Gliding through Lounge, Kitchen & Pool Terrace',
      golf: 'Signature View from Steyn City Golf Course',
    };
    this.setStatus(labels[mode]);
  }
}

new SteynCityApp();
