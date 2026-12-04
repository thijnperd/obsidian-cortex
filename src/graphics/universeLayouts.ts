import type { UniverseShapeMode, VaultEdge, VaultFolderInfo, VaultNoteSummary } from '../types/ipc';

export const DEFAULT_PARTICLE_COUNT = 326_642;

export const SHAPE_MODE_ORDER: UniverseShapeMode[] = [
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

export interface UniverseGeometryPayload {
  particleCount: number;
  noteCount: number;
  edgeCount: number;
  positionsByMode: Record<UniverseShapeMode, Float32Array>;
  colors: Float32Array;
  seeds: Float32Array;
  elevations: Float32Array;
  heroPositionsByMode: Record<UniverseShapeMode, Float32Array>;
  heroColors: Float32Array;
  routePairs: Uint32Array; // [srcIdx, dstIdx, ...]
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

  const positionsByMode = {} as Record<UniverseShapeMode, Float32Array>;
  const heroPositionsByMode = {} as Record<UniverseShapeMode, Float32Array>;
  for (const mode of SHAPE_MODE_ORDER) {
    positionsByMode[mode] = new Float32Array(particleCount * 3);
    heroPositionsByMode[mode] = new Float32Array(Math.max(1, noteCount) * 3);
  }

  const colors = new Float32Array(particleCount * 3);
  const seeds = new Float32Array(particleCount);
  const elevations = new Float32Array(particleCount);
  const heroColors = new Float32Array(Math.max(1, noteCount) * 3);

  const rng = mulberry32(0x9e3779b9);

  // Sort notes chronologically once for Time Spiral placement
  const chronoRank = new Map<number, number>();
  const sortedIdx = safeNotes
    .map((n, i) => ({ i, t: n.createdAt || n.modifiedAt || i }))
    .sort((a, b) => a.t - b.t);
  sortedIdx.forEach((entry, rank) => chronoRank.set(entry.i, rank / Math.max(1, noteCount - 1)));

  const totalFolders = Math.max(1, folderList.length);
  const cityGridCols = Math.ceil(Math.sqrt(totalFolders));

  const placePoint = (
    mode: UniverseShapeMode,
    tIdx: number,
    folderIdx: number,
    wordRatio: number,
    isHero: boolean,
  ): [number, number, number, number] => {
    const r1 = rng();
    const r2 = rng();
    const r3 = rng();
    const goldenAngle = 2.399963229728653;

    switch (mode) {
      case 'planet': {
        // Central glowing globe + orbital folder shell bands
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
        // 3D funnel vortex twisting along chronological Y axis
        const t = isHero ? (chronoRank.get(tIdx) ?? r1) : r1;
        const radius = 5 + t * 34 + (rng() - 0.5) * 3.5;
        const angle = t * Math.PI * 12 + folderIdx * 0.55 + (r2 - 0.5) * 0.65;
        const y = (t - 0.5) * 44 + (r3 - 0.5) * 2.5;
        return [Math.cos(angle) * radius, y, Math.sin(angle) * radius, t];
      }

      case 'writing-city': {
        // Glowing 3D skyline of vertical light towers per folder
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
        // Trunk + primary limbs + organic glowing canopy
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
        // Topographic terrain with fBm peaks and valleys
        const gx = (r1 - 0.5) * 74;
        const gz = (r2 - 0.5) * 74;
        const n = fbm2d(gx * 0.045 + 3.1, gz * 0.045 + 7.4);
        const ridge = 1 - Math.abs(2 * n - 1);
        const height = Math.pow(ridge, 1.8) * 28 - 10 + (r3 - 0.5) * 0.6;
        return [gx, height, gz, Math.max(0, Math.min(1, (height + 10) / 28))];
      }

      case 'orbits': {
        // Concentric tilted planetary rings around bright core
        const ring = folderIdx % 6;
        const radius = 10 + ring * 5.8 + (r1 - 0.5) * 1.4;
        const theta = r2 * Math.PI * 2;
        const tiltX = (ring - 2.5) * 0.24;
        const tiltZ = ((ring % 2 === 0 ? 1 : -1) * 0.18);
        const x = Math.cos(theta) * radius;
        const z = Math.sin(theta) * radius;
        const y1 = z * Math.sin(tiltX) + (r3 - 0.5) * 0.9;
        const z1 = z * Math.cos(tiltX);
        const x2 = x * Math.cos(tiltZ) - y1 * Math.sin(tiltZ);
        const y2 = x * Math.sin(tiltZ) + y1 * Math.cos(tiltZ);
        return [x2, y2, z1, 0.3];
      }

      case 'morning-star': {
        // Dense spiky radial star-burst formation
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
        // Torus ring of interconnected clusters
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
        // Interwoven symmetrical (p=3, q=5) torus knot braided streams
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
        // Layered close-set concentric arcs and luminous bands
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

    for (const mode of SHAPE_MODE_ORDER) {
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
    seeds[p] = rng();

    const wordRatio = note ? Math.min(1, note.wordCount / 600) : 0.4;
    let avgElev = 0;
    for (const mode of SHAPE_MODE_ORDER) {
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
    heroPositionsByMode,
    heroColors,
    routePairs,
  };
}
