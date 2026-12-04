import type { UniverseShapeMode, VaultEdge, VaultFolderInfo, VaultNoteSummary } from '../types/ipc';
import { BRAIN_SCALE, decodeBrainMesh } from './brainMesh';

export const DEFAULT_PARTICLE_COUNT = 326_642;

export type SpatialFormation = UniverseShapeMode | 'brain-shell' | 'brain-surface';

export const SHAPE_MODE_ORDER: UniverseShapeMode[] = [
  'galaxy',
  'planet',
  'time-spiral',
  'writing-city',
  'tree',
  'mountains',
  'orbits',
  'morning-star',
  'network-ring',
  'celtic',
  'near-rings',
];

export const ALL_FORMATIONS: SpatialFormation[] = [
  ...SHAPE_MODE_ORDER,
  'brain-shell',
  'brain-surface',
];

export interface UniverseGeometryPayload {
  particleCount: number;
  noteCount: number;
  edgeCount: number;
  positionsByMode: Record<SpatialFormation, Float32Array>;
  colors: Float32Array;
  seeds: Float32Array;
  elevations: Float32Array;
  appear: Float32Array;
  heroPositionsByMode: Record<SpatialFormation, Float32Array>;
  heroColors: Float32Array;
  heroAppear: Float32Array;
  routePairs: Uint32Array; // [srcIdx, dstIdx, ...]
  folderHalos: Float32Array; // [x, y, z, r, g, b, radius] per folder
}

/** Deterministic Mulberry32 PRNG — never uses Math.random(). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  if (!Number.isFinite(n)) return [0.45, 0.78, 1.0];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function hash2d(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function fbm2d(x: number, y: number): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let o = 0; o < 4; o += 1) {
    const xi = Math.floor(x * freq);
    const yi = Math.floor(y * freq);
    const xf = x * freq - xi;
    const yf = y * freq - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = hash2d(xi, yi);
    const b = hash2d(xi + 1, yi);
    const c = hash2d(xi, yi + 1);
    const d = hash2d(xi + 1, yi + 1);
    const n = a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    value += amp * n;
    amp *= 0.5;
    freq *= 2.07;
  }
  return value;
}

export function buildUniverseGeometry(
  notes: VaultNoteSummary[],
  edges: VaultEdge[],
  folders: VaultFolderInfo[],
  targetParticles = DEFAULT_PARTICLE_COUNT,
): UniverseGeometryPayload {
  const particleCount = Math.max(1000, targetParticles);
  const safeNotes = notes.length > 0 ? notes : [];
  const noteCount = safeNotes.length;

  const folderColorMap = new Map<string, [number, number, number]>();
  const folderList = folders.length > 0 ? folders : [{ name: 'Root', count: 1, color: '#38BDF8' }];
  for (const f of folderList) {
    folderColorMap.set(f.name, hexToRgb(f.color));
  }

  const folderIndexMap = new Map<string, number>();
  folderList.forEach((f, idx) => folderIndexMap.set(f.name, idx));

  const noteIndexById = new Map<string, number>();
  safeNotes.forEach((n, idx) => noteIndexById.set(n.id, idx));

  // Route pairs
  const validPairs: number[] = [];
  for (const e of edges) {
    const s = noteIndexById.get(e.source);
    const t = noteIndexById.get(e.target);
    if (s !== undefined && t !== undefined && s !== t) {
      validPairs.push(s, t);
    }
  }
  const routePairs = new Uint32Array(validPairs);

  const positionsByMode = {} as Record<SpatialFormation, Float32Array>;
  const heroPositionsByMode = {} as Record<SpatialFormation, Float32Array>;
  for (const mode of ALL_FORMATIONS) {
    positionsByMode[mode] = new Float32Array(particleCount * 3);
    heroPositionsByMode[mode] = new Float32Array(Math.max(1, noteCount) * 3);
  }

  const colors = new Float32Array(particleCount * 3);
  const seeds = new Float32Array(particleCount);
  const elevations = new Float32Array(particleCount);
  const appear = new Float32Array(particleCount);
  const heroColors = new Float32Array(Math.max(1, noteCount) * 3);
  const heroAppear = new Float32Array(Math.max(1, noteCount));

  const rng = mulberry32(0x9e3779b9);

  // Chronological rank for Time Spiral + Appear cascade (capped <= 0.90 so every note survives reveal)
  const chronoRank = new Map<number, number>();
  const sortedIdx = safeNotes
    .map((n, i) => ({ i, t: n.createdAt || n.modifiedAt || i }))
    .sort((a, b) => a.t - b.t);
  sortedIdx.forEach((entry, rank) => chronoRank.set(entry.i, rank / Math.max(1, noteCount - 1)));

  const totalFolders = Math.max(1, folderList.length);
  const cityGridCols = Math.ceil(Math.sqrt(totalFolders));
  const goldenAngle = 2.399963229728653;

  // Classic Cortex Galaxy folder capitals on a Fibonacci sphere
  const galaxyCapitals: Array<[number, number, number]> = [];
  const folderHalos = new Float32Array(totalFolders * 7);
  for (let f = 0; f < totalFolders; f += 1) {
    const y = totalFolders === 1 ? 0 : 1 - (f / (totalFolders - 1)) * 2;
    const radAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * f + 0.35;
    const shellR = 24 + (f % 3) * 5.5;
    const cx = Math.cos(theta) * radAtY * shellR;
    const cy = y * shellR * 0.78;
    const cz = Math.sin(theta) * radAtY * shellR;
    galaxyCapitals.push([cx, cy, cz]);

    const rgb = hexToRgb(folderList[f]?.color ?? '#38BDF8');
    folderHalos[f * 7] = cx;
    folderHalos[f * 7 + 1] = cy;
    folderHalos[f * 7 + 2] = cz;
    folderHalos[f * 7 + 3] = rgb[0];
    folderHalos[f * 7 + 4] = rgb[1];
    folderHalos[f * 7 + 5] = rgb[2];
    folderHalos[f * 7 + 6] = 15 + Math.min(12, Math.sqrt(folderList[f]?.count ?? 4) * 2.2);
  }

  // Decode anatomical NIH Brain Mesh vertices & partition into left / right hemispheres
  const decodedBrain = decodeBrainMesh();
  const leftBrainVerts: number[] = [];
  const rightBrainVerts: number[] = [];
  for (let i = 0; i < decodedBrain.positions.length; i += 3) {
    const vx = decodedBrain.positions[i] ?? 0;
    const vy = decodedBrain.positions[i + 1] ?? 0;
    const vz = decodedBrain.positions[i + 2] ?? 0;
    if (vx < -0.015 * BRAIN_SCALE) {
      leftBrainVerts.push(vx, vy, vz);
    } else if (vx > 0.015 * BRAIN_SCALE) {
      rightBrainVerts.push(vx, vy, vz);
    }
  }
  const leftVertCount = Math.max(1, Math.floor(leftBrainVerts.length / 3));
  const rightVertCount = Math.max(1, Math.floor(rightBrainVerts.length / 3));

  const placeBrainPoint = (
    folderIdx: number,
    isSurfaceOnly: boolean,
    r1: number,
    r2: number,
    r3: number,
    isHero: boolean,
  ): [number, number, number] => {
    const folderName = folderList[folderIdx]?.name ?? '';
    const isDiary = folderName === 'Journal' || folderName === 'Daily';
    const coreTilt = 0.12;
    const sinTilt = Math.sin(coreTilt);
    const cosTilt = Math.cos(coreTilt);

    if (isDiary && !isSurfaceOnly) {
      const angle = r1 * Math.PI * 2;
      const depth = (0.14 + 0.26 * r2) * BRAIN_SCALE;
      const x = Math.cos(angle) * depth;
      const z = Math.sin(angle) * depth * 1.45;
      const y = (r3 * 2 - 1) * 0.32 * BRAIN_SCALE;
      return [x, y * cosTilt - z * sinTilt, z * cosTilt + y * sinTilt];
    }

    const side = folderIdx % 2 === 0 ? -1 : 1;
    const lane = Math.floor(folderIdx / 2);
    const lanes = Math.max(1, Math.ceil(totalFolders / 2));
    const polar = 0.55 + (lane / lanes) * 1.7;
    const azimuth = lane * goldenAngle + 0.4;
    const dirX = Math.cos(polar) * side;
    const dirY = Math.sin(polar) * Math.cos(azimuth);
    const dirZ = Math.sin(polar) * Math.sin(azimuth);

    const lateral = (isHero ? 0.18 + 0.28 * r1 : 0.22 + 0.42 * Math.sqrt(r1)) * (isSurfaceOnly ? 1.2 : 1.0);
    const around = r2 * Math.PI * 2;
    const up = Math.abs(dirY) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let sAx = dirY * up[2]! - dirZ * up[1]!;
    let sAy = dirZ * up[0]! - dirX * up[2]!;
    let sAz = dirX * up[1]! - dirY * up[0]!;
    const sLen = Math.hypot(sAx, sAy, sAz) || 1;
    sAx /= sLen;
    sAy /= sLen;
    sAz /= sLen;
    const sBx = dirY * sAz - dirZ * sAy;
    const sBy = dirZ * sAx - dirX * sAz;
    const sBz = dirX * sAy - dirY * sAx;

    let dx = dirX + sAx * Math.cos(around) * lateral + sBx * Math.sin(around) * lateral;
    let dy = dirY + sAy * Math.cos(around) * lateral + sBy * Math.sin(around) * lateral;
    let dz = dirZ + sAz * Math.cos(around) * lateral + sBz * Math.sin(around) * lateral;
    const dLen = Math.hypot(dx, dy, dz) || 1;
    dx /= dLen;
    dy /= dLen;
    dz /= dLen;

    const foldAmp = isSurfaceOnly ? 1.55 : 1.0;
    const fold =
      1 + 0.05 * foldAmp * Math.sin(dx * 11 + dz * 7) + 0.03 * foldAmp * Math.sin(dy * 13 + dx * 4);
    const seeded = isSurfaceOnly ? 0.84 + 0.16 * Math.pow(r3, 0.42) : 0.16 + 0.82 * Math.cbrt(r3);

    const centerX = side * 0.26 * BRAIN_SCALE;
    const centerY = 0.02 * BRAIN_SCALE;
    const px0 = centerX + dx * 0.27 * BRAIN_SCALE * fold * seeded;
    const py0 = clamp(centerY + dy * 0.44 * BRAIN_SCALE * fold * seeded, -0.44 * BRAIN_SCALE, 0.54 * BRAIN_SCALE);
    const pz0 = dy === 0 ? 0 : dz * 0.6 * BRAIN_SCALE * fold * seeded;

    if (isSurfaceOnly) {
      // Deterministically snap directly onto the real anatomical cortical mesh surface
      const verts = side < 0 ? leftBrainVerts : rightBrainVerts;
      const vCount = side < 0 ? leftVertCount : rightVertCount;
      // Pick vertex in matching lobe neighborhood from 6 seeded candidates for fast O(1) snapping
      let bestIdx = Math.floor(r1 * vCount) % vCount;
      let bestD2 = Infinity;
      for (let k = 0; k < 8; k += 1) {
        const cand = Math.floor(((r1 + k * 0.12345 + folderIdx * 0.071) % 1) * vCount);
        const vx = verts[cand * 3] ?? px0;
        const vy = verts[cand * 3 + 1] ?? py0;
        const vz = verts[cand * 3 + 2] ?? pz0;
        const d2 = (vx - px0) ** 2 + (vy - py0) ** 2 + (vz - pz0) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = cand;
        }
      }
      const depth = 0.96 + 0.05 * r2;
      const jx = (r3 - 0.5) * 0.028 * BRAIN_SCALE;
      const jy = (r2 - 0.5) * 0.028 * BRAIN_SCALE;
      const jz = (r1 - 0.5) * 0.028 * BRAIN_SCALE;
      const sx = (verts[bestIdx * 3] ?? px0) * depth + jx;
      const sy = clamp((verts[bestIdx * 3 + 1] ?? py0) * depth + jy, -0.36 * BRAIN_SCALE, 0.46 * BRAIN_SCALE);
      const sz = (verts[bestIdx * 3 + 2] ?? pz0) * depth + jz;
      return [sx, sy, sz];
    }

    const pull = 0.86;
    return [
      px0 * pull,
      clamp(py0 * pull, -0.32 * BRAIN_SCALE, 0.42 * BRAIN_SCALE),
      pz0 * pull,
    ];
  };

  const placePoint = (
    mode: SpatialFormation,
    tIdx: number,
    folderIdx: number,
    wordRatio: number,
    isHero: boolean,
  ): [number, number, number, number] => {
    const r1 = rng();
    const r2 = rng();
    const r3 = rng();

    switch (mode) {
      case 'galaxy': {
        // Classic Cortex: folder galaxies on a sphere with local spiral arms & nebula dust
        const cap = galaxyCapitals[folderIdx % totalFolders] ?? [0, 0, 0];
        const armCount = 3;
        const arm = Math.floor(r1 * armCount);
        const radial = Math.pow(r2, 0.68) * (isHero ? 7.5 : 13.5);
        const spin = radial * 0.34 + (arm / armCount) * Math.PI * 2 + folderIdx * 0.9;
        const scatter = (r3 - 0.5) * (2.6 + radial * 0.24);
        const x = cap[0] + Math.cos(spin) * radial + scatter * 0.55;
        const z = cap[2] + Math.sin(spin) * radial + (rng() - 0.5) * 2.2;
        const y = cap[1] + (rng() - 0.5) * (isHero ? 4.2 : 6.4) * (1 - radial / 18);
        return [x, y, z, 0.4];
      }

      case 'brain-shell': {
        const [bx, by, bz] = placeBrainPoint(folderIdx, false, r1, r2, r3, isHero);
        return [bx, by, bz, 0.35];
      }

      case 'brain-surface': {
        const [bx, by, bz] = placeBrainPoint(folderIdx, true, r1, r2, r3, isHero);
        return [bx, by, bz, 0.55];
      }

      case 'planet': {
        const isCore = !isHero && r1 < 0.42;
        if (isCore) {
          const u = r2 * 2 - 1;
          const phi = r3 * Math.PI * 2;
          const rad = 18 + (rng() - 0.5) * 2.2;
          const sq = Math.sqrt(Math.max(0, 1 - u * u));
          return [rad * sq * Math.cos(phi), rad * u, rad * sq * Math.sin(phi), 0.2];
        }
        const clusterAngle = (folderIdx / totalFolders) * Math.PI * 2;
        const incl = ((folderIdx % 5) - 2) * 0.28;
        const orbitR = isHero ? 30 + (folderIdx % 3) * 4 : 26 + r2 * 18;
        const theta = clusterAngle + (r3 - 0.5) * (isHero ? 0.9 : 2.1);
        const x0 = orbitR * Math.cos(theta);
        const z0 = orbitR * Math.sin(theta);
        const y0 = Math.sin(theta) * orbitR * Math.sin(incl) + (rng() - 0.5) * (isHero ? 3.2 : 4.5);
        return [x0, y0, z0, 0.35];
      }

      case 'time-spiral': {
        const t = isHero ? (chronoRank.get(tIdx) ?? r1) : r1;
        const radius = 5 + t * 34 + (rng() - 0.5) * 3.5;
        const angle = t * Math.PI * 12 + folderIdx * 0.55 + (r2 - 0.5) * 0.65;
        const y = (t - 0.5) * 44 + (r3 - 0.5) * 2.5;
        return [Math.cos(angle) * radius, y, Math.sin(angle) * radius, t];
      }

      case 'writing-city': {
        const col = folderIdx % cityGridCols;
        const row = Math.floor(folderIdx / cityGridCols);
        const cx = (col - (cityGridCols - 1) / 2) * 14;
        const cz = (row - (cityGridCols - 1) / 2) * 14;
        const towerW = 4.2 + (folderIdx % 3) * 1.1;
        const maxH = 16 + wordRatio * 26 + ((folderIdx * 7) % 14);
        const x = cx + (r1 - 0.5) * towerW * 2;
        const z = cz + (r2 - 0.5) * towerW * 2;
        const y = -18 + r3 * maxH;
        return [x, y, z, r3];
      }

      case 'tree': {
        if (!isHero && r1 < 0.22) {
          const h = r2 * 24 - 22;
          const trunkR = (1 - r2) * 3.8 + 1.2;
          const a = r3 * Math.PI * 2;
          return [Math.cos(a) * trunkR, h, Math.sin(a) * trunkR, 0.1];
        }
        const branchIdx = folderIdx % Math.max(5, totalFolders);
        const branchAngle = branchIdx * goldenAngle;
        const reach = 10 + (branchIdx % 4) * 5;
        const bx = Math.cos(branchAngle) * reach;
        const bz = Math.sin(branchAngle) * reach;
        const by = 4 + (branchIdx % 3) * 5;
        const u = r2 * 2 - 1;
        const phi = r3 * Math.PI * 2;
        const blobR = Math.pow(rng(), 0.45) * 11;
        const sq = Math.sqrt(Math.max(0, 1 - u * u));
        return [bx + blobR * sq * Math.cos(phi), by + blobR * u * 0.75, bz + blobR * sq * Math.sin(phi), 0.75];
      }

      case 'mountains': {
        const gx = (r1 - 0.5) * 74;
        const gz = (r2 - 0.5) * 74;
        const n = fbm2d(gx * 0.045 + 3.1, gz * 0.045 + 7.4);
        const ridge = 1 - Math.abs(2 * n - 1);
        const height = Math.pow(ridge, 1.8) * 28 - 10 + (r3 - 0.5) * 0.6;
        return [gx, height, gz, Math.max(0, Math.min(1, (height + 10) / 28))];
      }

      case 'orbits': {
        const ring = folderIdx % 6;
        const radius = 10 + ring * 5.8 + (r1 - 0.5) * 1.4;
        const theta = r2 * Math.PI * 2;
        const tiltX = (ring - 2.5) * 0.24;
        const tiltZ = (ring % 2 === 0 ? 1 : -1) * 0.18;
        const x = Math.cos(theta) * radius;
        const z = Math.sin(theta) * radius;
        const y1 = z * Math.sin(tiltX) + (r3 - 0.5) * 0.9;
        const z1 = z * Math.cos(tiltX);
        const x2 = x * Math.cos(tiltZ) - y1 * Math.sin(tiltZ);
        const y2 = x * Math.sin(tiltZ) + y1 * Math.cos(tiltZ);
        return [x2, y2, z1, 0.3];
      }

      case 'morning-star': {
        const spikeCount = 26;
        const spikeIdx = Math.floor(r1 * spikeCount);
        const yDir = 1 - (spikeIdx / (spikeCount - 1)) * 2;
        const radAtY = Math.sqrt(Math.max(0, 1 - yDir * yDir));
        const theta = goldenAngle * spikeIdx;
        const dx = Math.cos(theta) * radAtY;
        const dz = Math.sin(theta) * radAtY;
        const len = Math.pow(r2, 1.35) * 40 + 2;
        const jitter = (1 - len / 44) * 2.4;
        return [
          dx * len + (r3 - 0.5) * jitter,
          yDir * len + (rng() - 0.5) * jitter,
          dz * len + (rng() - 0.5) * jitter,
          len / 42,
        ];
      }

      case 'network-ring': {
        const majorR = 27;
        const minorR = 6.2;
        const u = (folderIdx / totalFolders) * Math.PI * 2 + (r1 - 0.5) * 0.85;
        const v = r2 * Math.PI * 2;
        const tube = minorR * (0.4 + 0.6 * Math.sqrt(r3));
        const x = (majorR + tube * Math.cos(v)) * Math.cos(u);
        const z = (majorR + tube * Math.cos(v)) * Math.sin(u);
        const y = tube * Math.sin(v);
        return [x, y, z, 0.4];
      }

      case 'celtic': {
        const t = r1 * Math.PI * 2;
        const p = 3;
        const q = 5;
        const R = 21;
        const r = 8.5;
        const k = R + r * Math.cos(q * t);
        const cx = k * Math.cos(p * t);
        const cz = k * Math.sin(p * t);
        const cy = r * Math.sin(q * t) * 1.45;
        const braidOffset = (folderIdx % 3) * ((Math.PI * 2) / 3);
        const spread = 1.9 * Math.sqrt(r2);
        const ang = r3 * Math.PI * 2 + braidOffset;
        return [
          cx + Math.cos(ang) * spread,
          cy + Math.sin(ang) * spread,
          cz + Math.cos(ang + 1.1) * spread,
          0.5,
        ];
      }

      case 'near-rings': {
        const band = Math.floor(r1 * 9);
        const radius = 14 + band * 2.6 + (r2 - 0.5) * 0.9;
        const arcSpan = Math.PI * 1.55;
        const startOffset = band * 0.42;
        const theta = startOffset + r3 * arcSpan;
        const y = (band - 4) * 3.6 + (rng() - 0.5) * 1.1;
        return [Math.cos(theta) * radius, y, Math.sin(theta) * radius, band / 8];
      }
    }
  };

  // Hero note nodes
  for (let i = 0; i < noteCount; i += 1) {
    const note = safeNotes[i]!;
    const fIdx = folderIndexMap.get(note.folder) ?? 0;
    const rgb = folderColorMap.get(note.folder) ?? [0.45, 0.78, 1.0];
    const wordRatio = Math.min(1, note.wordCount / 600);
    heroColors[i * 3] = rgb[0];
    heroColors[i * 3 + 1] = rgb[1];
    heroColors[i * 3 + 2] = rgb[2];
    heroAppear[i] = clamp((chronoRank.get(i) ?? 0) * 0.86, 0, 0.9);

    for (const mode of ALL_FORMATIONS) {
      const [x, y, z] = placePoint(mode, i, fIdx, wordRatio, true);
      heroPositionsByMode[mode][i * 3] = x;
      heroPositionsByMode[mode][i * 3 + 1] = y;
      heroPositionsByMode[mode][i * 3 + 2] = z;
    }
  }

  // 326,642 background + nebula cluster particles
  for (let p = 0; p < particleCount; p += 1) {
    const noteIdx = noteCount > 0 ? p % noteCount : 0;
    const note = safeNotes[noteIdx];
    const fIdx = note ? (folderIndexMap.get(note.folder) ?? 0) : p % totalFolders;
    const rgb = note
      ? (folderColorMap.get(note.folder) ?? [0.45, 0.78, 1.0])
      : hexToRgb(folderList[fIdx]?.color ?? '#38BDF8');

    const tint = 0.78 + rng() * 0.42;
    colors[p * 3] = Math.min(1, rgb[0] * tint);
    colors[p * 3 + 1] = Math.min(1, rgb[1] * tint);
    colors[p * 3 + 2] = Math.min(1, rgb[2] * tint);
    const seed = rng();
    seeds[p] = seed;
    appear[p] = clamp(((noteCount > 0 ? (chronoRank.get(noteIdx) ?? seed) : seed) * 0.85) + seed * 0.05, 0, 0.9);

    const wordRatio = note ? Math.min(1, note.wordCount / 600) : 0.4;
    let avgElev = 0;
    for (const mode of ALL_FORMATIONS) {
      const [x, y, z, elev] = placePoint(mode, noteIdx, fIdx, wordRatio, false);
      positionsByMode[mode][p * 3] = x;
      positionsByMode[mode][p * 3 + 1] = y;
      positionsByMode[mode][p * 3 + 2] = z;
      if (mode === 'mountains') avgElev = elev;
    }
    elevations[p] = avgElev;
  }

  return {
    particleCount,
    noteCount,
    edgeCount: edges.length,
    positionsByMode,
    colors,
    seeds,
    elevations,
    appear,
    heroPositionsByMode,
    heroColors,
    heroAppear,
    routePairs,
    folderHalos,
  };
}
