import fs from 'node:fs';
import path from 'node:path';

const LEVEL_DIR =
  'C:/Users/rorym/OneDrive/Desktop/STEYN_CITY_PROPERT_VS1/mapNG_export_01/steyn_city_roads/Johannesburg_Ward_96/levels/johannesburg_ward_96';
const OUT_FILE =
  'C:/Users/rorym/OneDrive/Desktop/STEYN_CITY_PROPERT_VS1/public/mapng/steyn_city_world.json';

const reportPath = path.join(LEVEL_DIR, 'mapng_source', 'export_report.json');
console.log('Reading MapNG export_report.json...');
const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));

const originLat = report.center.lat;
const originLon = report.center.lng;
const cosLat = Math.cos((originLat * Math.PI) / 180);
const EARTH_R = 6378137.0;
const DEG2RAD = Math.PI / 180;

function latLonToLocal(lat, lon) {
  const x = (lon - originLon) * DEG2RAD * EARTH_R * cosLat;
  const z = (lat - originLat) * DEG2RAD * EARTH_R;
  return [x, z];
}

function round1(v) {
  return Math.round(v * 10) / 10;
}
function round2(v) {
  return Math.round(v * 100) / 100;
}

// Find the features array in export_report.json
let features = [];
for (const k of Object.keys(report)) {
  const val = report[k];
  if (Array.isArray(val) && val.length > 100 && val[0]?.geometry) {
    features = val;
    break;
  }
  if (val && typeof val === 'object' && Array.isArray(val.features)) {
    features = val.features;
    break;
  }
}
console.log(`Found ${features.length} bundled MapNG OSM/Overture features.`);

// 1. Extract Buildings as compact oriented boxes: [cx, cz, w, d, rotRad, h]
const buildings = [];
// 2. Extract Roads as compact polylines: { w: widthM, p: [x0,z0, x1,z1, ...] }
const roads = [];
// 3. Extract Water polygons as bounding ellipses/pads: [cx, cz, w, d]
const waters = [];

for (const f of features) {
  const geom = f.geometry;
  if (!Array.isArray(geom) || geom.length < 2) continue;
  const tags = f.tags || {};

  if (f.type === 'building' || tags.building) {
    if (geom.length < 3) continue;
    const pts = geom.map((g) => latLonToLocal(g.lat, g.lng));
    // Compute principal edge orientation from longest edge for accurate building alignment!
    let bestLenSq = 0;
    let angle = 0;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < pts.length; i++) {
      cx += pts[i][0];
      cz += pts[i][1];
      const next = pts[(i + 1) % pts.length];
      const dx = next[0] - pts[i][0];
      const dz = next[1] - pts[i][1];
      const lsq = dx * dx + dz * dz;
      if (lsq > bestLenSq) {
        bestLenSq = lsq;
        angle = Math.atan2(dz, dx);
      }
    }
    cx /= pts.length;
    cz /= pts.length;

    // Project vertices into oriented frame to get tight width & depth
    const cosA = Math.cos(-angle);
    const sinA = Math.sin(-angle);
    let minU = Infinity,
      maxU = -Infinity,
      minV = Infinity,
      maxV = -Infinity;
    for (const [px, pz] of pts) {
      const dx = px - cx;
      const dz = pz - cz;
      const u = dx * cosA - dz * sinA;
      const v = dx * sinA + dz * cosA;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    const w = Math.max(3.5, Math.min(95, maxU - minU));
    const d = Math.max(3.5, Math.min(95, maxV - minV));
    // Recenter to oriented box midpoint
    const midU = (minU + maxU) * 0.5;
    const midV = (minV + maxV) * 0.5;
    const finalX = cx + midU * Math.cos(angle) - midV * Math.sin(angle);
    const finalZ = cz + midU * Math.sin(angle) + midV * Math.cos(angle);

    const levels = parseFloat(tags['building:levels'] || '');
    const explicitH = parseFloat(tags.height || '');
    const area = w * d;
    let h = Number.isFinite(explicitH)
      ? explicitH
      : Number.isFinite(levels)
      ? levels * 3.3
      : area > 450
      ? 7.8
      : area > 180
      ? 6.4
      : 4.2;
    h = Math.max(3.2, Math.min(24, h));

    buildings.push([round1(finalX), round1(finalZ), round1(w), round1(d), round2(-angle), round1(h)]);
  } else if (f.type === 'road' || tags.highway) {
    const hw = tags.highway || 'residential';
    // Skip tiny footpaths/steps to keep road mesh super crisp and focused on drivable estate roads
    if (['footway', 'path', 'steps', 'cycleway', 'bridleway', 'pedestrian'].includes(hw)) continue;

    const widthM =
      hw === 'motorway' || hw === 'trunk'
        ? 11.5
        : hw === 'primary'
        ? 10.0
        : hw === 'secondary'
        ? 8.8
        : hw === 'tertiary'
        ? 7.6
        : hw === 'service' || hw === 'track'
        ? 4.2
        : 6.2;

    const flatPts = [];
    for (let i = 0; i < geom.length; i++) {
      const [x, z] = latLonToLocal(geom[i].lat, geom[i].lng);
      // Light simplification: skip points < 2.5m from previous
      if (flatPts.length >= 2) {
        const px = flatPts[flatPts.length - 2];
        const pz = flatPts[flatPts.length - 1];
        if (Math.hypot(x - px, z - pz) < 2.5 && i < geom.length - 1) continue;
      }
      flatPts.push(round1(x), round1(z));
    }
    if (flatPts.length >= 4) {
      roads.push({ w: widthM, p: flatPts });
    }
  } else if (f.type === 'water' || tags.natural === 'water' || tags.water) {
    if (geom.length < 3) continue;
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (const g of geom) {
      const [x, z] = latLonToLocal(g.lat, g.lng);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const w = maxX - minX;
    const d = maxZ - minZ;
    if (w > 6 && d > 6 && w < 600 && d < 600) {
      waters.push([round1((minX + maxX) * 0.5), round1((minZ + maxZ) * 0.5), round1(w), round1(d)]);
    }
  }
}

// 4. Extract MapNG Forest Tree Placements from forest/*.forest4.json
// BeamNG pos is [X_east, Y_north, Z_elev]; skip tiny ferns/grass so we keep real trees & shrubs!
const forestDir = path.join(LEVEL_DIR, 'forest');
const trees = [];
if (fs.existsSync(forestDir)) {
  const files = fs.readdirSync(forestDir).filter((fn) => fn.endsWith('.forest4.json'));
  for (const fn of files) {
    const lower = fn.toLowerCase();
    if (lower.includes('fern') || lower.includes('grass') || lower.includes('rock')) continue;
    const isBush = lower.includes('bush') || lower.includes('shrub');
    const lines = fs.readFileSync(path.join(forestDir, fn), 'utf8').split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (!Array.isArray(obj.pos) || obj.pos.length < 2) continue;
        const x = obj.pos[0];
        const z = obj.pos[1]; // BeamNG Y -> Babylon Z (North)
        const s = (obj.scale || 1.0) * (isBush ? 0.55 : 1.0);
        trees.push([round1(x), round1(z), round2(s)]);
      } catch {
        // ignore malformed line
      }
    }
  }
}

// Cap trees smoothly at ~6500 evenly distributed across the 4km estate for crisp 60+ FPS even on mobile
let sampledTrees = trees;
if (trees.length > 6500) {
  const step = trees.length / 6500;
  sampledTrees = [];
  for (let i = 0; i < 6500; i++) {
    sampledTrees.push(trees[Math.floor(i * step)]);
  }
}

const payload = {
  meta: {
    level: report.level,
    center: { lat: originLat, lon: originLon },
    buildingCount: buildings.length,
    roadCount: roads.length,
    treeCount: sampledTrees.length,
    waterCount: waters.length,
  },
  buildings,
  roads,
  trees: sampledTrees,
  waters,
};

fs.writeFileSync(OUT_FILE, JSON.stringify(payload));
const sizeMB = (fs.statSync(OUT_FILE).size / (1024 * 1024)).toFixed(2);
console.log(
  `Wrote ${OUT_FILE} (${sizeMB} MB): ${buildings.length} buildings, ${roads.length} roads, ${sampledTrees.length} trees (from ${trees.length}), ${waters.length} water bodies.`
);
