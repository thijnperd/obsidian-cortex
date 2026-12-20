// Atlas: the same vault drawn as a campaign map.
//
// Folders become countries, connected notes become places inside them. The
// geography is deterministic: capitals are placed by a fixed golden-angle
// spiral and relaxed, territories are Voronoi cells clipped against every
// other capital, and the coastlines are offset by a position-keyed hash so the
// same vault always produces the same map.
//
// Everything is drawn on a 2D canvas in world units (0..WORLD) and then
// transformed, so panning and zooming never re-layout anything.

import { bakeRelief } from './atlas-relief.js';
import { isOverview } from './scale.js';

const WORLD = 1000;
const EDGE = 108;
const GOLDEN = 2.399963229728653;
const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';

const INK = [52, 40, 24];
const RUBRIC = [140, 47, 31];
const RIVER = [37, 97, 114];

// Terrain grid. 132 cells across the world is enough for rivers to meander
// and cheap enough to rebuild on every index (about 17k cells).
const GRID = 132;
const CELL = WORLD / GRID;

// Muted pigments, all close enough to paper to stay readable as fills.
const PIGMENTS = [
  [146, 108, 58],
  [110, 122, 78],
  [132, 96, 96],
  [84, 108, 122],
  [156, 124, 72],
  [96, 112, 92],
  [138, 84, 66],
  [92, 96, 128],
];

export const BIOMES = {
  forest: {
    id: 'forest',
    label: 'Ancient Woodland',
    ink: [82, 118, 66],
    wash: [108, 144, 86],
  },
  highlands: {
    id: 'highlands',
    label: 'Craggy Highlands',
    ink: [118, 92, 74],
    wash: [138, 110, 90],
  },
  wastes: {
    id: 'wastes',
    label: 'Arid Wastes',
    ink: [168, 106, 54],
    wash: [196, 134, 76],
  },
  wetlands: {
    id: 'wetlands',
    label: 'Marsh & Fen',
    ink: [68, 114, 104],
    wash: [88, 134, 122],
  },
  tundra: {
    id: 'tundra',
    label: 'Frost Tundra',
    ink: [114, 138, 156],
    wash: [156, 178, 194],
  },
  steppe: {
    id: 'steppe',
    label: 'Golden Steppe',
    ink: [152, 128, 64],
    wash: [178, 152, 86],
  },
};

function classifyCountryBiome(country, index, avgElev, wetness) {
  const lower = String(country.name || '').toLowerCase();
  if (/waste|desert|dune|arid|sand|barren|ash|cinder/.test(lower)) return 'wastes';
  if (/vogler|marsh|swamp|fen|bog|river|coast|sea|tide|wet|bay/.test(lower)) return 'wetlands';
  if (/lost name|ice|frost|snow|tundra|winter|glacier|north|cold/.test(lower)) return 'tundra';
  if (/siege|enem|bbeg|mountain|peak|crag|highland|iron|mine|cave|war|fort/.test(lower)) return 'highlands';
  if (/wood|forest|grove|tree|sylvan|npc|item/.test(lower)) return 'forest';
  if (/kalaman|steppe|plain|meadow|savanna|field|prelude/.test(lower)) return 'steppe';

  const { x, y } = country.capital;
  if (avgElev > 0.38) return 'highlands';
  if (y < WORLD * 0.31) return 'tundra';
  if (y > WORLD * 0.66 && x > WORLD * 0.42) return 'wastes';
  if (wetness > 0.16 || avgElev < 0.24 || x < WORLD * 0.28) return 'wetlands';
  const order = ['forest', 'steppe', 'wetlands', 'highlands', 'wastes', 'tundra'];
  return order[index % order.length];
}

function segmentIntersection(ax, ay, bx, by, cx, cy, dx, dy) {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-6) return null;
  const uX = cx - ax;
  const uY = cy - ay;
  const t = (uX * sY - uY * sX) / denom;
  const u = (uX * rY - uY * rX) / denom;
  if (t > 0.04 && t < 0.96 && u >= 0 && u <= 1) {
    return { x: ax + t * rX, y: ay + t * rY, t };
  }
  return null;
}

const rgba = (rgb, alpha) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Position-keyed hash: same coordinates always give the same jitter. */
function noise2(x, y, seed = 7) {
  let h = Math.imul(Math.round(x) | 0, 374761393)
    + Math.imul(Math.round(y) | 0, 668265263)
    + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Smooth value noise on a lattice, seeded and deterministic. */
function smoothNoise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = noise2(xi, yi, seed);
  const b = noise2(xi + 1, yi, seed);
  const c = noise2(xi, yi + 1, seed);
  const d = noise2(xi + 1, yi + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x, y, seed, octaves = 4) {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  for (let octave = 0; octave < octaves; octave += 1) {
    sum += amplitude * smoothNoise(x * frequency, y * frequency, seed + octave * 13);
    frequency *= 2.03;
    amplitude *= 0.5;
  }
  return sum;
}

/** Ridges for mountain chains: fold the noise at its midpoint. */
function ridged(x, y, seed, octaves) {
  return 1 - Math.abs(2 * fbm(x, y, seed, octaves) - 1);
}

/** A last perpendicular nudge, so no river is a ruler-straight D8 run. */
function meanderLine(points) {
  const out = [];
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (index === 0 || index === points.length - 1) {
      out.push(point);
      continue;
    }
    const before = points[index - 1];
    const after = points[index + 1];
    const dx = after[0] - before[0];
    const dy = after[1] - before[1];
    const length = Math.hypot(dx, dy) || 1;
    const bend = (noise2(point[0], point[1], 97) - 0.5) * 2.6;
    out.push([
      point[0] - (dy / length) * bend,
      point[1] + (dx / length) * bend,
      point[2],
    ]);
  }
  return out;
}

/** Chaikin corner cutting: turns a D8 staircase into a meander. */
function chaikin(points, iterations) {
  let current = points;
  for (let step = 0; step < iterations; step += 1) {
    if (current.length < 3) break;
    const out = [current[0]];
    for (let index = 0; index < current.length - 1; index += 1) {
      const a = current[index];
      const b = current[index + 1];
      out.push([
        a[0] * 0.75 + b[0] * 0.25,
        a[1] * 0.75 + b[1] * 0.25,
        a[2] * 0.75 + b[2] * 0.25,
      ]);
      out.push([
        a[0] * 0.25 + b[0] * 0.75,
        a[1] * 0.25 + b[1] * 0.75,
        a[2] * 0.25 + b[2] * 0.75,
      ]);
    }
    out.push(current[current.length - 1]);
    current = out;
  }
  return current;
}

/** Minimal binary heap for the priority flood. */
class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(priority, value) {
    const items = this.items;
    items.push({ priority, value });
    let index = items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (items[parent].priority <= items[index].priority) break;
      [items[parent], items[index]] = [items[index], items[parent]];
      index = parent;
    }
  }

  pop() {
    const items = this.items;
    if (!items.length) return -1;
    const top = items[0];
    const last = items.pop();
    if (items.length) {
      items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < items.length && items[left].priority < items[smallest].priority) smallest = left;
        if (right < items.length && items[right].priority < items[smallest].priority) smallest = right;
        if (smallest === index) break;
        [items[index], items[smallest]] = [items[smallest], items[index]];
        index = smallest;
      }
    }
    return top.value;
  }
}

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function polygonArea(poly) {
  let area = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    area += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
  }
  return area / 2;
}

function centroid(poly) {
  let x = 0;
  let y = 0;
  for (const point of poly) {
    x += point[0];
    y += point[1];
  }
  return [x / poly.length, y / poly.length];
}

const COAST = Array.from({ length: 20 }, (_, i) => {
  const angle = i * Math.PI / 10;
  return [500 + 424 * Math.cos(angle) - 48 * Math.sin(angle), 500 + 390 * Math.sin(angle)];
});

/** Clip a convex polygon by signed distance to the power bisector. */
function clipHalfPlane(poly, distance) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const current = poly[i];
    const next = poly[(i + 1) % poly.length];
    const a = distance(current);
    const b = distance(next);
    if (a <= 0) out.push(current);
    if ((a <= 0) !== (b <= 0)) {
      const t = a / (a - b);
      out.push([
        current[0] + (next[0] - current[0]) * t,
        current[1] + (next[1] - current[1]) * t,
      ]);
    }
  }
  return out;
}

/**
 * Power cell for one capital, clipped out of the coastline.
 *
 * Plain Voronoi gives every folder the same patch of land, so a forty-note
 * folder and a four-hundred-note folder are drawn as equals. A power diagram
 * moves the shared border by the difference of the two weights instead:
 * `|x-pi|^2 - wi <= |x-pj|^2 - wj`, which is still a straight line and still
 * welds shared borders to the same curve. That is what lets country area track
 * note count without giving up the campaign-map shape.
 */
function powerCell(index, points) {
  // Clip against the same convex coast for every country so shared borders
  // still coincide. The smaller bays and headlands come from roughOutline.
  let poly = COAST;
  const origin = points[index];
  for (let other = 0; other < points.length; other++) {
    if (other === index) continue;
    const target = points[other];
    const nx = target.x - origin.x;
    const ny = target.y - origin.y;
    if (nx === 0 && ny === 0) continue;
    const mx = (origin.x + target.x) / 2;
    const my = (origin.y + target.y) / 2;
    const shift = ((origin.weight || 0) - (target.weight || 0)) / 2;

    poly = clipHalfPlane(poly, ([x, y]) => (x - mx) * nx + (y - my) * ny - shift);
    if (poly.length === 0) break;
  }
  return poly;
}

/**
 * Capitals: sized by note count, packed from the largest outward, then relaxed
 * until the discs stop overlapping. No randomness, so the map is stable.
 */
function layoutCapitals(folders) {
  const count = folders.length;
  const inner = WORLD - EDGE * 2;
  if (count === 1) {
    return [{ x: WORLD / 2, y: WORLD / 2, area: inner * inner, radius: inner / 2, weight: inner * inner }];
  }

  const total = folders.reduce((sum, folder) => sum + Math.max(1, folder.count), 0);
  // The radius is slightly smaller than the area-equivalent disc: discs leave gaps and the
  // power diagram fills them, while packing at 100% would force overlaps.
  const land = Math.abs(polygonArea(COAST));
  const points = folders.map((folder, index) => {
    const area = (land * Math.max(1, folder.count)) / total;
    return {
      x: WORLD / 2,
      y: WORLD / 2,
      area,
      radius: Math.sqrt(area / Math.PI) * 0.86,
      weight: area,
      index,
    };
  });

  // Largest at the centre, then a golden-angle spiral. Sorting first means the
  // big countries get the room they need instead of whatever index they had.
  const order = [...points.keys()].sort(
    (a, b) => folders[b].count - folders[a].count || a - b,
  );
  let placed = 0;
  order.forEach((index, rank) => {
    const point = points[index];
    if (rank === 0) return;
    placed += point.area;
    const angle = rank * GOLDEN;
    const radius = Math.sqrt(placed / Math.PI) * 0.94;
    point.x = WORLD / 2 + Math.cos(angle) * radius;
    point.y = WORLD / 2 + Math.sin(angle) * radius;
  });

  // Relax unequal discs. The minimum distance is the sum of their radii, so the
  // shape of the map follows the data instead of a fixed packing grid.
  for (let step = 0; step < 220; step += 1) {
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const a = points[i];
        const b = points[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.hypot(dx, dy) || 1;
        const minimum = (a.radius + b.radius) * 0.93;
        if (distance < minimum) {
          // Give a larger country more inertia so a single small neighbour
          // cannot push the capital halfway across the continent.
          const push = (minimum - distance) / distance;
          const share = b.area / (a.area + b.area);
          a.x -= dx * push * share;
          a.y -= dy * push * share;
          b.x += dx * push * (1 - share);
          b.y += dy * push * (1 - share);
        }
      }
    }
    for (const point of points) {
      point.x += (WORLD / 2 - point.x) * 0.003;
      point.y += (WORLD / 2 - point.y) * 0.003;
      const inset = EDGE + clamp(point.radius * 0.62, 28, 96);
      point.x = clamp(point.x, inset, WORLD - inset);
      point.y = clamp(point.y, inset, WORLD - inset);
    }
  }
  // Keep every seed inside the hull, even for a tiny peripheral folder.
  for (const point of points) {
    const y = (point.y - 500) / 390;
    const x = (point.x - 500 + 48 * y) / 424;
    const factor = Math.max(1, Math.hypot(x, y) / 0.96);
    point.x = 500 + (point.x - 500) / factor;
    point.y = 500 + (point.y - 500) / factor;
  }
  return points;
}

/**
 * Tune the power weights until each cell's area is proportional to its folder.
 *
 * Weights start equal (which gives an ordinary Voronoi) and move by the area
 * error each pass. The best valid state is kept: a weight that is too extreme
 * can make a small country degenerate to a line, and that state is never drawn.
 * Plain Voronoi remains the last resort, but it is no longer the first answer.
 */
function balancedCells(points) {
  if (points.length < 2) return points.map((_, index) => powerCell(index, points));
  const totalTarget = points.reduce((sum, point) => sum + point.area, 0) || 1;
  const shares = points.map((point) => point.area / totalTarget);
  for (const point of points) point.weight = 0;

  let best = null;
  for (let step = 0; step < 30; step += 1) {
    const cells = points.map((_, index) => powerCell(index, points));
    if (cells.some((cell) => cell.length < 3)) break;
    const areas = cells.map((cell) => Math.abs(polygonArea(cell)));
    const total = areas.reduce((sum, area) => sum + area, 0) || 1;
    let error = 0;
    for (let index = 0; index < points.length; index += 1) {
      error += Math.abs(areas[index] / total - shares[index]);
    }
    if (!best || error < best.error) {
      best = { error, cells, weights: points.map((point) => point.weight) };
    }
    if (error < 0.02) break;
    for (let index = 0; index < points.length; index += 1) {
      const actual = areas[index] / total;
      points[index].weight += (shares[index] - actual) * total * 0.28;
    }
  }

  if (best) {
    points.forEach((point, index) => {
      point.weight = best.weights[index];
    });
    return best.cells;
  }
  for (const point of points) point.weight = 0;
  return points.map((_, index) => powerCell(index, points));
}

/**
 * Midpoint displacement for one border segment.
 *
 * The offset depends only on the *unordered* endpoints, so two countries that
 * share a border displace it to exactly the same curve — the line stays welded
 * instead of opening into a gap or overlapping into a smear.
 */
function roughSegment(a, b, depth, amplitude) {
  if (depth <= 0) return [a];
  const lex = a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]);
  const [p, q] = lex ? [a, b] : [b, a];
  const nx = -(q[1] - p[1]);
  const ny = q[0] - p[0];
  const length = Math.hypot(nx, ny) || 1;
  amplitude = Math.min(amplitude, length * 0.21);
  const amount = (noise2(p[0] + q[0], p[1] + q[1], depth * 17 + 3) - 0.5) * 2 * amplitude;
  const mid = [(a[0] + b[0]) / 2 + (nx / length) * amount, (a[1] + b[1]) / 2 + (ny / length) * amount];
  const rest = amplitude * 0.56;
  return [
    ...roughSegment(a, mid, depth - 1, rest),
    ...roughSegment(mid, b, depth - 1, rest),
  ];
}

function roughOutline(poly, depth, amplitude) {
  const points = [];
  for (let i = 0; i < poly.length; i++) {
    points.push(...roughSegment(poly[i], poly[(i + 1) % poly.length], depth, amplitude));
  }
  return points;
}

/** An irregular closed blob, for islets and single-place settlements. */
function blob(cx, cy, radius, seed, sides = 9) {
  const points = [];
  const random = mulberry(seed);
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    const r = radius * (0.62 + random() * 0.66);
    points.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  return points;
}

function convexHull(points) {
  if (points.length < 3) return points;
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const point = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Settlements should stay towns, not turn into one white disc. The radius
 * shrinks as a folder grows, so the 250-note journal becomes a country of
 * villages instead of a single smeared capital.
 */
function clusterRadius(count) {
  return clamp(22 * Math.sqrt(14 / Math.max(6, count)), 11, 22);
}

/** Single-linkage grouping, so a clump of linked notes becomes one settlement. */
function clusterPoints(points, radius) {
  const groups = [];
  const taken = new Set();
  for (let i = 0; i < points.length; i++) {
    if (taken.has(i)) continue;
    taken.add(i);
    const queue = [i];
    const group = [];
    while (queue.length) {
      const current = points[queue.pop()];
      group.push(current);
      for (let j = 0; j < points.length; j++) {
        if (taken.has(j)) continue;
        if (Math.hypot(points[j].x - current.x, points[j].y - current.y) <= radius) {
          taken.add(j);
          queue.push(j);
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

/** A walled enclosure: the settlement's silhouette, grown and roughened. */
function wallPath(group) {
  if (group.length === 1) {
    const place = group[0];
    return smoothPath(roughOutline(blob(place.x, place.y, 12, place.index * 31 + 7, 7), 2, 2.6));
  }
  const hull = convexHull(group.map((place) => [place.x, place.y]));
  if (hull.length < 3) return null;
  const centre = centroid(hull);
  const spread = hull.reduce((max, [x, y]) => Math.max(max, Math.hypot(x - centre[0], y - centre[1])), 1);
  const grow = 1 + Math.min(18, 10 + group.length * 0.5) / spread;
  const grown = hull.map(([x, y]) => [
    centre[0] + (x - centre[0]) * grow,
    centre[1] + (y - centre[1]) * grow,
  ]);
  return smoothPath(roughOutline(grown, 2, 2.8));
}

/** Grass tufts on a jittered grid, skipping the settled ground near places. */
function wildernessPath(poly, places, seed) {
  if (poly.length < 3) return null;
  const path = new Path2D();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const step = 26;
  let marks = 0;
  for (let y = minY + 6; y < maxY - 6; y += step) {
    for (let x = minX + 6; x < maxX - 6; x += step) {
      const px = x + (noise2(x, y, seed) - 0.5) * step * 0.9;
      const py = y + (noise2(x, y, seed + 91) - 0.5) * step * 0.9;
      if (!pointInPoly(px, py, poly)) continue;
      if (places.some((place) => Math.hypot(place.x - px, place.y - py) < 34)) continue;
      const size = 3 + noise2(px, py, seed + 17) * 2.6;
      path.moveTo(px - size, py + size * 0.7);
      path.quadraticCurveTo(px - size * 0.35, py - size, px, py - size * 0.1);
      path.quadraticCurveTo(px + size * 0.35, py - size, px + size, py + size * 0.7);
      marks += 1;
    }
  }
  return marks ? path : null;
}

/** Smooth, open path through a road's meander points. */
function smoothOpen(points) {
  const path = new Path2D();
  if (points.length < 2) return path;
  path.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length - 1; i++) {
    const mid = [(points[i][0] + points[i + 1][0]) / 2, (points[i][1] + points[i + 1][1]) / 2];
    path.quadraticCurveTo(points[i][0], points[i][1], mid[0], mid[1]);
  }
  const last = points[points.length - 1];
  path.lineTo(last[0], last[1]);
  return path;
}

/** A road bends around whatever the land does; the seed keeps it stable. */
function meander(from, to, seed) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy / length;
  const ny = dx / length;
  const sway = Math.min(24, length * 0.18);
  const points = [[from.x, from.y]];
  const steps = 4;
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const bend = (noise2(from.x + to.x, from.y + to.y, seed + s * 13) - 0.5) * 2 * sway * Math.sin(Math.PI * t);
    points.push([from.x + dx * t + nx * bend, from.y + dy * t + ny * bend]);
  }
  points.push([to.x, to.y]);
  return points;
}

/** Rounded, slightly hand-drawn path through a polygon. */
function smoothPath(points) {
  const path = new Path2D();
  if (points.length < 3) return path;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const first = mid(points[points.length - 1], points[0]);
  path.moveTo(first[0], first[1]);
  for (let i = 0; i < points.length; i++) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    const end = mid(current, next);
    path.quadraticCurveTo(current[0], current[1], end[0], end[1]);
  }
  path.closePath();
  return path;
}

function mulberry(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function abbreviate(text, length) {
  const chars = Array.from(text || '');
  return chars.length <= length ? text : chars.slice(0, length - 1).join('') + '…';
}

function sameSet(a, b) {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

const BIN = 32;
const STRIDE = Math.ceil(WORLD / BIN);

export class Atlas {
  constructor(canvas, handlers = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.handlers = handlers;
    this.graph = null;
    this.countries = [];
    this.places = [];
    this.roadSegments = [];
    this.bridges = [];
    this.tunnels = [];
    this.routeBands = [];
    this.hidden = new Set();
    this.focus = null;
    this.selection = new Set();
    this.hover = null;
    this.view = { x: 0, y: 0, k: 1 };
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.dirty = true;
    this.worldDirty = true;
    this.paperDirty = true;
    this.worldCanvas = null;
    this.paperCanvas = null;
    this.paper = null;
    this.fibres = null;
    this.fibresPattern = null;
    this.riverBands = [];
    this.riverSegments = [];
    this.lakes = [];
    this.terrain = null;
    this.started = 0;
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.showRoads = true;
    this.showRoutes = true;
    this.showBiomes = true;
    this.disabledBiomes = new Set();
    this.loadPaper();
    this.bind();
  }

  /* ---------- asset ---------- */

  loadPaper() {
    const image = new Image();
    image.decoding = 'async';
    image.addEventListener('load', () => {
      this.paper = image;
      this.paperDirty = true;
      this.dirty = true;
    });
    image.addEventListener('error', () => {
      this.paper = null;
    });
    image.src = './assets/parchment.jpg';
  }

  /* ---------- data ---------- */

  setGraph(graph, hidden = this.hidden) {
    if (this.graph === graph) return this.setHidden(hidden);
    this.hidden = new Set(hidden);
    this.graph = graph;
    this.hover = null;
    this.worldDirty = true;
    this.build();
    this.dirty = true;
  }

  build() {
    const graph = this.graph;
    if (!graph) return;
    this.overview = isOverview(graph.nodes.length);
    const folders = (graph.meta.folders || []).filter((folder) => folder.count > 0);
    const byFolder = new Map();
    graph.nodes.forEach((node, index) => {
      const list = byFolder.get(node.folder);
      if (list) list.push(index);
      else byFolder.set(node.folder, [index]);
    });

    const capitals = layoutCapitals(folders);
    const cells = balancedCells(capitals);

    this.countries = folders.map((folder, index) => {
      const cell = cells[index].length >= 3 ? cells[index] : [];
      const centre = cell.length ? centroid(cell) : [WORLD / 2, WORLD / 2];
      // Tuned weights can move a border past its own capital; a capital outside
      // its country would place that folder's notes in a neighbour.
      // Large regions can extend well beyond their seed. Move the settlement
      // centre inland so the towns use that space instead of hugging a corner.
      const seed = capitals[index];
      const weight = pointInPoly(seed.x, seed.y, cell) ? 0.32 : 0;
      const capital = {
        x: centre[0] + (seed.x - centre[0]) * weight,
        y: centre[1] + (seed.y - centre[1]) * weight,
      };
      // The cell decides membership; the roughened outline decides the coast.
      // Land is pulled in slightly so notes sit inside their own borders.
      const field = cell.map(([x, y]) => [
        centre[0] + (x - centre[0]) * 0.93,
        centre[1] + (y - centre[1]) * 0.93,
      ]);
      // Constant depth and amplitude on every cell: a border shared by two
      // countries must displace by exactly the same amount on both sides.
      const outline = cell.length ? roughOutline(cell, 4, 30) : [];
      return {
        name: folder.name,
        count: folder.count,
        colour: folder.color ?? index,
        ink: PIGMENTS[(folder.color ?? index) % PIGMENTS.length],
        biome: 'forest',
        biomeDef: BIOMES.forest,
        capital,
        cell,
        polygon: field,
        hatch: (index * 0.73) % Math.PI,
        path: outline.length ? smoothPath(outline) : null,
        members: byFolder.get(folder.name) || [],
        places: [],
        walls: [],
        wilderness: null,
        islets: this.buildIslets(cell, centre, index),
      };
    });

    const maxDegree = graph.nodes.reduce((max, node) => Math.max(max, node.degree || 0), 0) || 1;
    this.countries.forEach((country, index) => {
      country.places = this.placeMembers(country, maxDegree);
      country.label = labelPoint(country);
      country.walls = this.overview ? [] : clusterPoints(country.places, clusterRadius(country.count))
        .map(wallPath).filter(Boolean);
      country.wilderness = wildernessPath(country.polygon, country.places, 100 + index * 17);
    });

    const position = new Map();
    this.places = [];
    this.countries.forEach((country, countryIndex) => {
      for (const place of country.places) {
        position.set(place.index, place);
        place.country = countryIndex;
        this.places.push(place);
      }
    });
    this.position = position;
    this.indexPlaces();
    this.chronicle = this.dateSpan();
    this.terrain = null;
    this.riverBands = [];
    this.riverSegments = [];
    this.lakes = [];

    // Rivers and biome marks depend on finished countries and place positions.
    this.buildTerrain();

    this.namedCountries = [...this.countries].sort((a, b) => b.count - a.count);
    this.rankedPlaces = [...this.places]
      .sort((a, b) => b.pagerank - a.pagerank);

    this.hubs = this.rankedPlaces.filter((place) => place.degree >= 4);
    this.layoutRoads();
  }

  buildIslets(cell, centre, index) {
    if (!cell.length) return [];
    const random = mulberry(4000 + index * 131);
    const far = cell
      .map((point) => ({ point, distance: Math.hypot(point[0] - centre[0], point[1] - centre[1]) }))
      .sort((a, b) => b.distance - a.distance)
      .slice(0, 3);
    return far.map(({ point, distance }, slot) => {
      const angle = Math.atan2(point[1] - centre[1], point[0] - centre[0]) + (random() - 0.5) * 0.9;
      const reach = distance * (1.03 + random() * 0.2);
      const x = clamp(centre[0] + Math.cos(angle) * reach, EDGE - 34, WORLD - EDGE + 34);
      const y = clamp(centre[1] + Math.sin(angle) * reach, EDGE - 34, WORLD - EDGE + 34);
      const radius = 6 + random() * 12;
      if (pointInPoly(x, y, COAST)) return null;
      return smoothPath(roughOutline(blob(x, y, radius, index * 71 + slot * 13, 8), 2, radius * 0.4));
    }).filter(Boolean);
  }

  /**
   * Medieval road network:
   * - Settlements within each country connect via a local Gabriel + spanning road tree.
   * - Neighbouring countries connect via overland King's Highways.
   * - All note links route through this network so link traffic widens major roads
   *   without filling the screen with an all-pairs starburst.
   * - Crossing a river builds a stone bridge; crossing a mountain bores a tunnel.
   */
  layoutRoads() {
    this.roadSegments = [];
    this.bridges = [];
    this.tunnels = [];
    this.routeBands = [];

    const nodes = this.graph?.nodes || [];
    const edges = this.graph?.edges || [];
    if (!nodes.length || !this.countries.length) {
      this.worldDirty = true;
      this.dirty = true;
      return;
    }

    // 1. Group nearby places in each country into town waypoints
    // so roads connect town-to-town rather than drawing micro-streets inside one village.
    const townRadius = this.overview ? 21 : 15;
    const waypoints = [];
    const nodeToWaypoint = new Map();
    const countryWaypoints = this.countries.map(() => []);

    this.countries.forEach((country, cIdx) => {
      if (this.hidden.has(country.name) || !country.places.length) return;
      const sorted = [...country.places].sort(
        (a, b) => (b.degree - a.degree) || (b.pagerank - a.pagerank) || (a.index - b.index),
      );
      const localWps = [];
      for (const place of sorted) {
        let found = null;
        for (const wp of localWps) {
          const dx = wp.x - place.x;
          const dy = wp.y - place.y;
          if (dx * dx + dy * dy < townRadius * townRadius) {
            found = wp;
            break;
          }
        }
        if (found) {
          found.members.push(place.index);
          found.degree += place.degree || 0;
          nodeToWaypoint.set(place.index, found.id);
        } else {
          const wp = {
            id: waypoints.length,
            x: place.x,
            y: place.y,
            country: cIdx,
            primaryIndex: place.index,
            degree: place.degree || 0,
            members: [place.index],
          };
          waypoints.push(wp);
          localWps.push(wp);
          nodeToWaypoint.set(place.index, wp.id);
        }
      }
      countryWaypoints[cIdx] = localWps;
    });

    // Count direct links between waypoints and between countries.
    const wpPairLinks = new Map();
    const countryPairLinks = new Map();
    const pairKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);

    for (const edge of edges) {
      const fNode = nodes[edge.source];
      const tNode = nodes[edge.target];
      if (!fNode || !tNode) continue;
      if (this.hidden.has(fNode.folder) || this.hidden.has(tNode.folder)) continue;
      const wA = nodeToWaypoint.get(edge.source);
      const wB = nodeToWaypoint.get(edge.target);
      if (wA === undefined || wB === undefined || wA === wB) continue;
      const w = Math.max(1, edge.weight || 1);
      const wk = pairKey(wA, wB);
      wpPairLinks.set(wk, (wpPairLinks.get(wk) || 0) + w);

      const cA = waypoints[wA].country;
      const cB = waypoints[wB].country;
      if (cA !== cB) {
        const ck = pairKey(cA, cB);
        countryPairLinks.set(ck, (countryPairLinks.get(ck) || 0) + w);
      }
    }

    // Road graph adjacency: roadEdges Map("wA:wB" -> { u, v, links, isHighway })
    const roadEdges = new Map();
    const addRoadEdge = (u, v, initialLinks = 1, isHighway = false) => {
      if (u === v) return null;
      const key = pairKey(u, v);
      let entry = roadEdges.get(key);
      if (!entry) {
        entry = {
          u: Math.min(u, v),
          v: Math.max(u, v),
          links: initialLinks,
          isHighway,
        };
        roadEdges.set(key, entry);
      } else {
        entry.links += initialLinks;
        if (isHighway) entry.isHighway = true;
      }
      return entry;
    };

    // 2. Intra-country road networks (Gabriel graph + MST over each country's town waypoints).
    this.countries.forEach((country, cIdx) => {
      const wps = countryWaypoints[cIdx];
      if (!wps || wps.length < 2) return;
      const m = wps.length;

      // Gabriel condition: connect i and j if no other waypoint k in the country
      // sits deep inside the circle with diameter (i, j).
      for (let i = 0; i < m; i += 1) {
        for (let j = i + 1; j < m; j += 1) {
          const a = wps[i];
          const b = wps[j];
          const mx = (a.x + b.x) * 0.5;
          const my = (a.y + b.y) * 0.5;
          const r2 = ((a.x - b.x) ** 2 + (a.y - b.y) ** 2) * 0.25;
          const direct = wpPairLinks.get(pairKey(a.id, b.id)) || 0;
          const shrink = direct > 0 ? 0.72 : 0.92;
          let blocked = false;
          for (let k = 0; k < m; k += 1) {
            if (k === i || k === j) continue;
            const c = wps[k];
            const d2 = (c.x - mx) ** 2 + (c.y - my) ** 2;
            if (d2 < r2 * shrink) {
              blocked = true;
              break;
            }
          }
          if (!blocked) {
            addRoadEdge(a.id, b.id, 1 + direct * 2, false);
          }
        }
      }

      // Prim's tree. Only the newest waypoint can improve a remaining
      // connection, so each pair is scored once. Keep the original tie order.
      const inTree = new Uint8Array(m);
      const cost = new Float64Array(m).fill(Infinity);
      const parent = new Int32Array(m);
      let last = 0;
      for (let step = 1; step < m; step += 1) {
        inTree[last] = 1;
        const a = wps[last];
        let best = -1;
        for (let j = 0; j < m; j += 1) {
          if (inTree[j]) continue;
          const b = wps[j];
          const direct = wpPairLinks.get(pairKey(a.id, b.id)) || 0;
          const score = Math.hypot(a.x - b.x, a.y - b.y) / (1 + direct * 0.45);
          if (score < cost[j] || (score === cost[j] && last < parent[j])) {
            cost[j] = score;
            parent[j] = last;
          }
          if (best < 0 || cost[j] < cost[best]
              || (cost[j] === cost[best] && parent[j] < parent[best])) best = j;
        }
        const from = wps[parent[best]].id;
        const to = wps[best].id;
        const direct = wpPairLinks.get(pairKey(from, to)) || 0;
        addRoadEdge(from, to, 1 + direct * 2, false);
        last = best;
      }

      // Route all intra-country note links through the local road network so trunk roads widen!
      for (let i = 0; i < m; i += 1) {
        for (let j = i + 1; j < m; j += 1) {
          const direct = wpPairLinks.get(pairKey(wps[i].id, wps[j].id)) || 0;
          if (!direct) continue;
          const existing = roadEdges.get(pairKey(wps[i].id, wps[j].id));
          if (existing) {
            existing.links += direct;
          } else {
            // Route via capital (wps[0])
            const e1 = roadEdges.get(pairKey(wps[i].id, wps[0].id));
            const e2 = roadEdges.get(pairKey(wps[j].id, wps[0].id));
            if (e1) e1.links += direct;
            if (e2) e2.links += direct;
          }
        }
      }
    });

    // 3. Inter-country King's Highways: connect geographically adjacent countries
    // and route cross-country link traffic along the overland highway backbone.
    const visibleCountryIds = [];
    this.countries.forEach((country, idx) => {
      if (!this.hidden.has(country.name) && countryWaypoints[idx]?.length) {
        visibleCountryIds.push(idx);
      }
    });

    const countryAdj = new Map();
    for (const c of visibleCountryIds) countryAdj.set(c, new Map());

    const areCellsAdjacent = (cellA, cellB) => {
      for (const [ax, ay] of cellA) {
        for (const [bx, by] of cellB) {
          if ((ax - bx) ** 2 + (ay - by) ** 2 < 324) return true;
        }
      }
      return false;
    };

    for (let i = 0; i < visibleCountryIds.length; i += 1) {
      for (let j = i + 1; j < visibleCountryIds.length; j += 1) {
        const cA = visibleCountryIds[i];
        const cB = visibleCountryIds[j];
        const capA = this.countries[cA].capital;
        const capB = this.countries[cB].capital;
        const mx = (capA.x + capB.x) * 0.5;
        const my = (capA.y + capB.y) * 0.5;
        const r2 = ((capA.x - capB.x) ** 2 + (capA.y - capB.y) ** 2) * 0.25;
        let gabriel = true;
        for (const cK of visibleCountryIds) {
          if (cK === cA || cK === cB) continue;
          const capK = this.countries[cK].capital;
          if ((capK.x - mx) ** 2 + (capK.y - my) ** 2 < r2 * 0.88) {
            gabriel = false;
            break;
          }
        }
        if (gabriel || areCellsAdjacent(this.countries[cA].cell, this.countries[cB].cell)) {
          const dist = Math.hypot(capA.x - capB.x, capA.y - capB.y);
          countryAdj.get(cA).set(cB, dist);
          countryAdj.get(cB).set(cA, dist);
        }
      }
    }

    // Route every cross-country link total across the overland country graph (Dijkstra).
    const borderTraffic = new Map();
    for (const [ck, links] of countryPairLinks.entries()) {
      const [sStr, tStr] = ck.split(':');
      const startC = Number(sStr);
      const endC = Number(tStr);
      if (!countryAdj.has(startC) || !countryAdj.has(endC)) continue;

      const dist = new Map();
      const prev = new Map();
      const unvisited = new Set(visibleCountryIds);
      for (const c of visibleCountryIds) dist.set(c, Infinity);
      dist.set(startC, 0);

      while (unvisited.size) {
        let u = null;
        let best = Infinity;
        for (const c of unvisited) {
          const d = dist.get(c);
          if (d < best) {
            best = d;
            u = c;
          }
        }
        if (u === null || u === endC || best === Infinity) break;
        unvisited.delete(u);
        for (const [v, edgeDist] of countryAdj.get(u).entries()) {
          if (!unvisited.has(v)) continue;
          const direct = countryPairLinks.get(pairKey(u, v)) || 0;
          const cost = edgeDist / (1 + Math.log2(1 + direct) * 0.25);
          if (best + cost < dist.get(v)) {
            dist.set(v, best + cost);
            prev.set(v, u);
          }
        }
      }

      let curr = endC;
      while (prev.has(curr)) {
        const p = prev.get(curr);
        const bk = pairKey(p, curr);
        borderTraffic.set(bk, (borderTraffic.get(bk) || 0) + links);
        curr = p;
      }
    }

    // Turn active border crossings into King's Highways between the best border/capital hubs.
    for (const [bk, traffic] of borderTraffic.entries()) {
      const [aStr, bStr] = bk.split(':');
      const cA = Number(aStr);
      const cB = Number(bStr);
      const wpsA = countryWaypoints[cA] || [];
      const wpsB = countryWaypoints[cB] || [];
      if (!wpsA.length || !wpsB.length) continue;

      // Pick hubs in cA and cB that balance proximity to the border with hub prominence.
      let bestA = wpsA[0];
      let bestB = wpsB[0];
      let bestScore = Infinity;
      const candA = wpsA.slice(0, Math.min(4, wpsA.length));
      const candB = wpsB.slice(0, Math.min(4, wpsB.length));
      for (const wa of candA) {
        for (const wb of candB) {
          const d = Math.hypot(wa.x - wb.x, wa.y - wb.y);
          const direct = wpPairLinks.get(pairKey(wa.id, wb.id)) || 0;
          const score = d / (1 + direct * 0.15 + (wa === wpsA[0] ? 0.18 : 0) + (wb === wpsB[0] ? 0.18 : 0));
          if (score < bestScore) {
            bestScore = score;
            bestA = wa;
            bestB = wb;
          }
        }
      }
      addRoadEdge(bestA.id, bestB.id, traffic, true);
      if (bestA.id !== wpsA[0].id) addRoadEdge(bestA.id, wpsA[0].id, Math.ceil(traffic * 0.5), true);
      if (bestB.id !== wpsB[0].id) addRoadEdge(bestB.id, wpsB[0].id, Math.ceil(traffic * 0.5), true);
    }

    // 4. Build road polylines, detect Mountain Tunnels and River Bridges!
    const mountains = this.terrain?.mountains || [];
    // River polylines have many tiny segments. Only test intersections
    // within tiles touched by each road, keeping river order for duplicates.
    const riverBins = new Map();
    const tiles = (minX, minY, maxX, maxY, visit) => {
      for (let y = Math.floor(minY / BIN); y <= Math.floor(maxY / BIN); y++) {
        for (let x = Math.floor(minX / BIN); x <= Math.floor(maxX / BIN); x++) {
          visit(y * STRIDE + x);
        }
      }
    };
    this.riverSegments.forEach((river, index) => {
      tiles(river.minX, river.minY, river.maxX, river.maxY, (key) => {
        if (!riverBins.has(key)) riverBins.set(key, []);
        riverBins.get(key).push(index);
      });
    });

    const roadList = [...roadEdges.values()].sort((a, b) => a.links - b.links);
    for (const road of roadList) {
      const from = waypoints[road.u];
      const to = waypoints[road.v];
      if (!from || !to) continue;
      const dist = Math.hypot(to.x - from.x, to.y - from.y);
      if (dist < 10) continue;

      const links = Math.max(1, road.links);
      let tier = 1;
      let width = 1.3;
      if (links >= 12 || (road.isHighway && links >= 5)) {
        tier = 3;
        width = clamp(2.7 + Math.log2(1 + links) * 0.34, 2.7, 4.4);
      } else if (links >= 3 || road.isHighway) {
        tier = 2;
        width = clamp(1.85 + Math.log2(1 + links) * 0.24, 1.85, 2.65);
      } else {
        tier = 1;
        width = 1.3;
      }

      const rawPts = this.buildMedievalRoadPoints(from, to, road.u * 31 + road.v * 17, mountains);

      // Check which interior points pass through a mountain peak -> carve a tunnel!
      const inMountain = new Uint8Array(rawPts.length);
      for (let i = 1; i < rawPts.length - 1; i += 1) {
        const [px, py] = rawPts[i];
        for (let m = 0; m < mountains.length; m += 1) {
          const mt = mountains[m];
          const r = mt.s * 0.68;
          const dx = px - mt.x;
          const dy = py - mt.y;
          if (dx * dx + dy * dy < r * r) {
            inMountain[i] = 1;
            break;
          }
        }
      }

      // Split rawPts into surface segments and mountain tunnel segments.
      let segStart = 0;
      let currentTunnel = false;
      const surfacePolys = [];
      for (let i = 1; i < rawPts.length; i += 1) {
        const nextTunnel = Boolean(inMountain[i]);
        if (nextTunnel !== currentTunnel || i === rawPts.length - 1) {
          const endIdx = i;
          const slice = rawPts.slice(segStart, endIdx + 1);
          if (currentTunnel && slice.length >= 2) {
            const entry = slice[0];
            const exit = slice[slice.length - 1];
            const tLen = Math.hypot(exit[0] - entry[0], exit[1] - entry[1]);
            if (tLen >= 7) {
              const entryAngle = Math.atan2(slice[1][1] - entry[1], slice[1][0] - entry[0]);
              const prevExit = slice[slice.length - 2];
              const exitAngle = Math.atan2(prevExit[1] - exit[1], prevExit[0] - exit[0]);
              this.tunnels.push({
                path: smoothOpen(slice),
                entry,
                exit,
                entryAngle,
                exitAngle,
                width,
                tier,
              });
            } else {
              surfacePolys.push(slice);
            }
          } else if (slice.length >= 2) {
            surfacePolys.push(slice);
          }
          segStart = i;
          currentTunnel = nextTunnel;
        }
      }

      for (const poly of surfacePolys) {
        this.roadSegments.push({
          path: smoothOpen(poly),
          points: poly,
          width,
          tier,
          links,
        });

        // Detect river crossings along surface road segments -> build a bridge!
        for (let i = 0; i < poly.length - 1; i += 1) {
          const [ax, ay] = poly[i];
          const [bx, by] = poly[i + 1];
          const minX = Math.min(ax, bx) - 2;
          const maxX = Math.max(ax, bx) + 2;
          const minY = Math.min(ay, by) - 2;
          const maxY = Math.max(ay, by) + 2;

          const nearby = new Set();
          tiles(minX, minY, maxX, maxY, (key) => {
            const bin = riverBins.get(key);
            if (bin) for (const index of bin) nearby.add(index);
          });
          for (const r of [...nearby].sort((a, b) => a - b)) {
            const rv = this.riverSegments[r];
            if (rv.maxX < minX || rv.minX > maxX || rv.maxY < minY || rv.minY > maxY) continue;
            const hit = segmentIntersection(ax, ay, bx, by, rv.ax, rv.ay, rv.bx, rv.by);
            if (!hit) continue;
            const duplicate = this.bridges.some(
              (b) => (b.x - hit.x) ** 2 + (b.y - hit.y) ** 2 < 196,
            );
            if (!duplicate) {
              this.bridges.push({
                x: hit.x,
                y: hit.y,
                angle: Math.atan2(by - ay, bx - ax),
                width: Math.max(1.9, width),
                riverWidth: rv.width,
                tier,
              });
            }
          }
        }
      }
    }

    // 5. Long-distance Trade Routes (clean, high-arching curves between major trading countries).
    const routes = new Map();
    const addRoute = (width, path) => {
      const key = Math.round(width * 4) / 4;
      const existing = routes.get(key);
      if (existing) existing.addPath(path);
      else routes.set(key, path);
    };
    const topTradePairs = [...countryPairLinks.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, this.overview ? 14 : 22);

    for (const [ck, weight] of topTradePairs) {
      const [aStr, bStr] = ck.split(':');
      const cA = Number(aStr);
      const cB = Number(bStr);
      // Skip adjacent countries that already have a direct overland King's Highway
      if (countryAdj.get(cA)?.has(cB)) continue;
      const from = countryWaypoints[cA]?.[0];
      const to = countryWaypoints[cB]?.[0];
      if (!from || !to) continue;
      const path = smoothOpen(meander(from, to, cA * 41 + cB * 13));
      addRoute(1 + Math.log2(1 + weight) * 0.32, path);
    }

    this.routeBands = [...routes].map(([width, path]) => ({ width, path }));
    this.worldDirty = true;
    this.dirty = true;
  }

  /** Builds a 20-step meandering polyline for a medieval road. */
  buildMedievalRoadPoints(from, to, seed, mountains) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length;
    const ny = dx / length;
    const sway = Math.min(20, length * 0.14);
    const steps = Math.max(10, Math.min(26, Math.round(length / 7)));

    // Check if there is a mountain peak near the straight line between `from` and `to`
    // so the road cuts cleanly through the mountain pass (creating a clear tunnel!).
    let targetMountain = null;
    let targetT = 0.5;
    for (let m = 0; m < mountains.length; m += 1) {
      const mt = mountains[m];
      const t = ((mt.x - from.x) * dx + (mt.y - from.y) * dy) / (length * length);
      if (t < 0.22 || t > 0.78) continue;
      const px = from.x + dx * t;
      const py = from.y + dy * t;
      const dist = Math.hypot(mt.x - px, mt.y - py);
      if (dist < mt.s * 0.92) {
        targetMountain = mt;
        targetT = t;
        break;
      }
    }

    const pts = [];
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps;
      if (s === 0) {
        pts.push([from.x, from.y]);
        continue;
      }
      if (s === steps) {
        pts.push([to.x, to.y]);
        continue;
      }
      const wave = (noise2(from.x + to.x, from.y + to.y, seed + Math.floor(t * 6) * 13) - 0.5)
        * 2 * sway * Math.sin(Math.PI * t);
      let x = from.x + dx * t + nx * wave;
      let y = from.y + dy * t + ny * wave;
      if (targetMountain) {
        const bell = Math.exp(-(((t - targetT) / 0.18) ** 2));
        x = x * (1 - bell * 0.75) + targetMountain.x * (bell * 0.75);
        y = y * (1 - bell * 0.75) + targetMountain.y * (bell * 0.75);
      }
      pts.push([x, y]);
    }
    return pts;
  }

  placeMembers(country, maxDegree) {
    const { polygon, capital } = country;
    const rawMembers = country.members;
    if (!polygon.length || !rawMembers.length) return [];
    const members = [...rawMembers].sort(
      (a, b) =>
        (this.graph.nodes[b]?.degree || 0) - (this.graph.nodes[a]?.degree || 0)
        || (this.graph.nodes[b]?.pagerank || 0) - (this.graph.nodes[a]?.pagerank || 0)
        || a - b,
    );
    const area = Math.abs(polygonArea(polygon));
    const radius = Math.sqrt(area / Math.PI) * 0.66;
    const count = members.length;
    // Spread notes into a Capital + 2..10 surrounding medieval towns/villages
    // so roads visibly traverse the countryside between settlements.
    const towns = count > 48
      ? Math.min(12, Math.ceil(count / 20))
      : count >= 4
        ? Math.min(7, Math.max(2, Math.ceil(count / 4)))
        : count;
    const perTown = Math.ceil(count / Math.max(1, towns));
    const townSpread = towns > 1 ? radius * 0.64 : 0;
    const townRadius = towns > 1
      ? Math.min(
        radius * (this.overview ? 0.36 : 0.17),
        Math.max(7, Math.sqrt(perTown) * (this.overview ? 4.8 : 3.8)),
      )
      : radius;
    const random = mulberry(country.name.length * 131 + count);
    const townCentres = Array.from({ length: Math.max(1, towns) }, (_, town) => {
      if (town === 0 || towns === 1) return [capital.x, capital.y];
      const angle = town * 2.399963 + 0.35;
      const reach = townSpread * (0.58 + ((town % 3) * 0.14) + random() * 0.14);
      const tx = capital.x + Math.cos(angle) * reach;
      const ty = capital.y + Math.sin(angle) * reach;
      if (!pointInPoly(tx, ty, polygon)) {
        return this.nearestInside(tx, ty, polygon, capital);
      }
      return [tx, ty];
    });
    const points = members.map((nodeIndex, slot) => {
      const town = Math.min(townCentres.length - 1, Math.floor(slot / perTown));
      const localSlot = slot - town * perTown;
      const centre = townCentres[town];
      const angle = localSlot * GOLDEN;
      const ring = localSlot === 0 ? 0 : townRadius * Math.sqrt((localSlot + 0.6) / perTown);
      return {
        index: nodeIndex,
        town,
        x: centre[0] + Math.cos(angle) * ring * 0.82,
        y: centre[1] + Math.sin(angle) * ring * 0.82,
      };
    });

    const density = count > 800 ? 0.3 : count > 240 ? 0.42 : count > 120 ? 0.58 : 1;
    const finish = () => points.map((point) => {
      const node = this.graph.nodes[point.index];
      const relative = Math.sqrt((node.degree || 0) / maxDegree);
      return {
        index: point.index,
        x: point.x,
        y: point.y,
        r: (2.4 + relative * 5.2) * density,
        stipple: count > 64 || this.overview,
        folderCount: count,
        title: node.title,
        folder: node.folder,
        degree: node.degree || 0,
        pagerank: node.pagerank || 0,
      };
    });

    if (count > 800 || (this.overview && count > 64)) {
      for (const point of points) {
        if (!pointInPoly(point.x, point.y, polygon)) {
          const inside = this.nearestInside(point.x, point.y, polygon, capital);
          point.x = inside[0];
          point.y = inside[1];
        }
      }
      return finish();
    }

    // Springs along real links within the same town, so each town stays a
    // distinct village instead of collapsing all villages back into one ball.
    const local = new Map();
    members.forEach((nodeIndex, slot) => local.set(nodeIndex, slot));
    const springs = [];
    for (const edge of this.graph.edges) {
      const a = local.get(edge.source);
      const b = local.get(edge.target);
      if (a === undefined || b === undefined || a === b) continue;
      if (points[a].town === points[b].town) springs.push([a, b]);
    }

    const spacing = clamp(18 - Math.log2(count + 2) * 1.8, 8, 16);
    for (let step = 0; step < 65; step++) {
      for (let i = 0; i < count; i++) {
        for (let j = i + 1; j < count; j++) {
          const a = points[i];
          const b = points[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          const minSep = a.town === b.town ? spacing : spacing * 1.45;
          if (dx * dx + dy * dy >= minSep * minSep) continue;
          let distance = Math.hypot(dx, dy);
          if (distance < 1e-3) {
            dx = 0.01 * (i + 1);
            dy = 0.01;
            distance = Math.hypot(dx, dy);
          }
          if (distance < minSep) {
            const push = ((minSep - distance) / distance) * 0.5;
            a.x -= dx * push;
            a.y -= dy * push;
            b.x += dx * push;
            b.y += dy * push;
          }
        }
      }
      for (const [a, b] of springs) {
        const from = points[a];
        const to = points[b];
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const distance = Math.hypot(dx, dy) || 1;
        const target = spacing * 1.6;
        const pull = ((distance - target) / distance) * 0.05;
        from.x += dx * pull;
        from.y += dy * pull;
        to.x -= dx * pull;
        to.y -= dy * pull;
      }
      for (const point of points) {
        const anchor = townCentres[point.town] || [capital.x, capital.y];
        point.x += (anchor[0] - point.x) * 0.035;
        point.y += (anchor[1] - point.y) * 0.035;
        if (!pointInPoly(point.x, point.y, polygon)) {
          const inside = this.nearestInside(point.x, point.y, polygon, capital);
          point.x = inside[0];
          point.y = inside[1];
        }
      }
    }

    return finish();
  }

  nearestInside(x, y, polygon, origin) {
    let low = 0;
    let high = 1;
    for (let step = 0; step < 14; step++) {
      const t = (low + high) / 2;
      const px = origin.x + (x - origin.x) * t;
      const py = origin.y + (y - origin.y) * t;
      if (pointInPoly(px, py, polygon)) high = t;
      else low = t;
    }
    // Nudge past the border so the marker sits inside its country.
    const t = Math.max(0, high - 0.04);
    return [origin.x + (x - origin.x) * t, origin.y + (y - origin.y) * t];
  }

  /**
   * Real hydrology, not decorative squiggles.
   *
   * 1. Rasterise the land into a 132×132 grid.
   * 2. Measure the distance to the sea and build an elevation model: low at
   *    the coast, ridged inland (mountains), plus fine noise.
   * 3. Fill closed basins with a priority flood, so every drop can find a path
   *    downhill instead of pooling in a one-cell pit.
   * 4. Route one unit of rain downhill (D8, steepest slope) and accumulate it.
   *    Cells that gather enough water become streams; tracing downhill from
   *    each spring gives rivers that only ever join, widen and reach the sea.
   */
  buildTerrain() {
    const n = GRID;
    const total = n * n;
    if (!this.countries.length) return;
    const land = new Uint8Array(total);
    const owner = new Int16Array(total).fill(-1);

    this.countries.forEach((country, index) => {
      if (!country.cell.length) return;
      let lowX = Infinity;
      let lowY = Infinity;
      let highX = -Infinity;
      let highY = -Infinity;
      for (const [x, y] of country.cell) {
        lowX = Math.min(lowX, x);
        lowY = Math.min(lowY, y);
        highX = Math.max(highX, x);
        highY = Math.max(highY, y);
      }
      const x0 = clamp(Math.floor(lowX / CELL) - 1, 0, n - 1);
      const y0 = clamp(Math.floor(lowY / CELL) - 1, 0, n - 1);
      const x1 = clamp(Math.ceil(highX / CELL) + 1, 0, n - 1);
      const y1 = clamp(Math.ceil(highY / CELL) + 1, 0, n - 1);
      for (let gy = y0; gy <= y1; gy += 1) {
        for (let gx = x0; gx <= x1; gx += 1) {
          const id = gy * n + gx;
          if (land[id]) continue;
          if (pointInPoly((gx + 0.5) * CELL, (gy + 0.5) * CELL, country.cell)) {
            land[id] = 1;
            owner[id] = index;
          }
        }
      }
    });

    // Chamfer distance to the sea: two sweeps are enough for this resolution.
    const dist = new Float32Array(total);
    for (let index = 0; index < total; index += 1) dist[index] = land[index] ? 1e6 : 0;
    const around = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142],
    ];
    for (let gy = 0; gy < n; gy += 1) {
      for (let gx = 0; gx < n; gx += 1) {
        const id = gy * n + gx;
        if (!land[id]) continue;
        let best = dist[id];
        for (const [dx, dy, cost] of around) {
          const x = gx + dx;
          const y = gy + dy;
          if (x < 0 || y < 0 || x >= n || y >= n) continue;
          best = Math.min(best, dist[y * n + x] + cost);
        }
        dist[id] = best;
      }
    }
    for (let gy = n - 1; gy >= 0; gy -= 1) {
      for (let gx = n - 1; gx >= 0; gx -= 1) {
        const id = gy * n + gx;
        if (!land[id]) continue;
        let best = dist[id];
        for (const [dx, dy, cost] of around) {
          const x = gx + dx;
          const y = gy + dy;
          if (x < 0 || y < 0 || x >= n || y >= n) continue;
          best = Math.min(best, dist[y * n + x] + cost);
        }
        dist[id] = best;
      }
    }

    const elev = new Float32Array(total);
    for (let gy = 0; gy < n; gy += 1) {
      for (let gx = 0; gx < n; gx += 1) {
        const id = gy * n + gx;
        if (!land[id]) continue;
        const x = (gx + 0.5) * CELL;
        const y = (gy + 0.5) * CELL;
        // Broad ranges and valleys decide where watersheds sit; the coast
        // ramp only pulls the land down near the sea. Without this, every
        // river ran straight to the nearest coast in parallel.
        const inland = clamp(dist[id] / 7, 0, 1);
        const macro = fbm(x * 0.0052, y * 0.0052, 37, 5);
        const ridge = ridged(x * 0.0095, y * 0.0095, 53, 3);
        const detail = fbm(x * 0.026, y * 0.026, 11, 3);
        elev[id] = 0.02 + (0.10 + 0.74 * macro + 0.24 * ridge * Math.pow(macro, 1.5))
          * Math.pow(inland, 0.72)
          + (detail - 0.5) * 0.025;
      }
    }

    // Priority flood: raise every closed basin to its spill point.
    const filled = Float32Array.from(elev);
    const visited = new Uint8Array(total);
    const heap = new MinHeap();
    for (let index = 0; index < total; index += 1) {
      if (!land[index]) {
        visited[index] = 1;
        heap.push(0, index);
      }
    }
    while (heap.size) {
      const id = heap.pop();
      const gx = id % n;
      const gy = Math.floor(id / n);
      for (const [dx, dy] of around) {
        const x = gx + dx;
        const y = gy + dy;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        const next = y * n + x;
        if (!land[next] || visited[next]) continue;
        // The lowest spill point reaches this cell first. Mark on enqueue
        // to avoid duplicate heap entries and higher neighbours raising it.
        visited[next] = 1;
        filled[next] = Math.max(filled[next], filled[id] + 0.0006);
        heap.push(filled[next], next);
      }
    }

    // D8 flow: every cell drains to its steepest lower neighbour.
    const flow = new Int32Array(total).fill(-1);
    for (let gy = 0; gy < n; gy += 1) {
      for (let gx = 0; gx < n; gx += 1) {
        const id = gy * n + gx;
        if (!land[id]) continue;
        let best = -1;
        let steepest = 0;
        for (const [dx, dy, cost] of around) {
          const x = gx + dx;
          const y = gy + dy;
          if (x < 0 || y < 0 || x >= n || y >= n) continue;
          const next = y * n + x;
          const drop = filled[id] - filled[next];
          if (drop <= 0) continue;
          const slope = drop / cost;
          if (slope > steepest) {
            steepest = slope;
            best = next;
          }
        }
        flow[id] = best;
      }
    }

    // Rain: one unit per land cell, accumulated downstream.
    const rain = new Float32Array(total);
    const order = [];
    for (let index = 0; index < total; index += 1) {
      if (!land[index]) continue;
      rain[index] = 1;
      order.push(index);
    }
    order.sort((a, b) => filled[b] - filled[a]);
    for (const id of order) {
      const next = flow[id];
      if (next >= 0) rain[next] += rain[id];
    }

    const threshold = 50;
    const bands = new Map();
    const riverSegments = [];
    const lakes = [];
    const addSegment = (a, b, width) => {
      const key = Math.round(width * 4) / 4;
      let path = bands.get(key);
      if (!path) {
        path = new Path2D();
        bands.set(key, path);
      }
      path.moveTo(a[0], a[1]);
      path.lineTo(b[0], b[1]);
      riverSegments.push({
        ax: a[0],
        ay: a[1],
        bx: b[0],
        by: b[1],
        minX: Math.min(a[0], b[0]),
        maxX: Math.max(a[0], b[0]),
        minY: Math.min(a[1], b[1]),
        maxY: Math.max(a[1], b[1]),
        width,
      });
    };
    const hasUpstream = (id, gx, gy) => {
      for (const [dx, dy] of around) {
        const x = gx + dx;
        const y = gy + dy;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        const next = y * n + x;
        if (land[next] && flow[next] === id && rain[next] >= threshold) return true;
      }
      return false;
    };

    for (let gy = 0; gy < n; gy += 1) {
      for (let gx = 0; gx < n; gx += 1) {
        const id = gy * n + gx;
        if (!land[id] || rain[id] < threshold || filled[id] < 0.2) continue;
        if (hasUpstream(id, gx, gy)) continue;
        const raw = [];
        let cursor = id;
        for (let step = 0; step < 600; step += 1) {
          const width = 0.45 + Math.min(2.0, Math.sqrt(rain[cursor] / threshold) * 0.34);
          raw.push([(cursor % n + 0.5) * CELL, (Math.floor(cursor / n) + 0.5) * CELL, width]);
          const next = flow[cursor];
          if (next < 0) break;
          if (!land[next]) {
            raw.push([(next % n + 0.5) * CELL, (Math.floor(next / n) + 0.5) * CELL, width]);
            break;
          }
          cursor = next;
        }
        if (raw.length < 7) continue;
        const points = meanderLine(chaikin(raw, 2));
        for (let index = 1; index < points.length; index += 1) {
          const a = points[index - 1];
          const b = points[index];
          addSegment([a[0], a[1]], [b[0], b[1]], (a[2] + b[2]) / 2);
        }
      }
    }

    // Lakes: basins that never found a lower neighbour but gather real water.
    for (let gy = 0; gy < n; gy += 1) {
      for (let gx = 0; gx < n; gx += 1) {
        const id = gy * n + gx;
        if (!land[id] || flow[id] !== -1 || rain[id] < 90) continue;
        const x = (gx + 0.5) * CELL;
        const y = (gy + 0.5) * CELL;
        if (lakes.some((lake) => Math.hypot(lake.x - x, lake.y - y) < CELL * 2.5)) continue;
        lakes.push({ x, y, r: clamp(Math.sqrt(rain[id] / 48) * CELL * 0.55, 3.5, 13) });
      }
    }

    // Compute per-country average elevation and wetness to classify biomes.
    const elevSums = new Float32Array(this.countries.length);
    const wetCounts = new Uint32Array(this.countries.length);
    const cellCounts = new Uint32Array(this.countries.length);
    for (let id = 0; id < total; id += 1) {
      const c = owner[id];
      if (!land[id] || c < 0) continue;
      elevSums[c] += filled[id];
      if (rain[id] >= threshold * 0.65) wetCounts[c] += 1;
      cellCounts[c] += 1;
    }
    this.countries.forEach((country, idx) => {
      const cnt = Math.max(1, cellCounts[idx]);
      const avgElev = elevSums[idx] / cnt;
      const wetness = wetCounts[idx] / cnt;
      const biomeId = classifyCountryBiome(country, idx, avgElev, wetness);
      country.biome = biomeId;
      country.biomeDef = BIOMES[biomeId] || BIOMES.forest;
    });

    this.riverBands = [...bands].map(([width, path]) => ({ width, path }));
    this.riverSegments = riverSegments;
    this.lakes = lakes;
    this.terrain = { land, owner, elev: filled, mountains: [], forests: [] };
    if (!this.reliefCanvas) {
      this.reliefCanvas = document.createElement('canvas');
      this.reliefCanvas.width = this.reliefCanvas.height = GRID * 5;
    }
    try {
      this.terrain.relief = bakeRelief(this.reliefCanvas, filled, GRID);
    } catch (error) {
      console.warn('Using Canvas hillshade', error);
    }
    this.terrain.gpu = !!this.terrain.relief;
    this.terrain.relief ??= this.buildRelief(filled, land);
    this.terrain.contours = this.buildContours(filled, land);
    this.buildTerrainMarks();
  }

  /** A soft height wash with a north-west light, drawn under the map marks. */
  buildRelief(filled, land) {
    const n = GRID;
    const canvas = document.createElement('canvas');
    canvas.width = n;
    canvas.height = n;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(n, n);
    for (let gy = 0; gy < n; gy += 1) {
      for (let gx = 0; gx < n; gx += 1) {
        const id = gy * n + gx;
        if (!land[id]) continue;
        const height = clamp(filled[id], 0, 1.05);
        const left = gx > 0 ? filled[id - 1] : height;
        const right = gx < n - 1 ? filled[id + 1] : height;
        const up = gy > 0 ? filled[id - n] : height;
        const down = gy < n - 1 ? filled[id + n] : height;
        const slope = (right - left) * 13 + (down - up) * 13;
        const shade = clamp(0.92 - slope, 0.66, 1.18);
        let red = 168;
        let green = 160;
        let blue = 112;
        if (height > 0.4) {
          const t = clamp((height - 0.4) / 0.32, 0, 1);
          red = 168 - 12 * t;
          green = 160 - 16 * t;
          blue = 112 + 3 * t;
        }
        if (height > 0.72) {
          const t = clamp((height - 0.72) / 0.3, 0, 1);
          red += 10 * t;
          green += 13 * t;
          blue += 22 * t;
        }
        const offset = id * 4;
        image.data[offset] = clamp(red * shade, 0, 255);
        image.data[offset + 1] = clamp(green * shade, 0, 255);
        image.data[offset + 2] = clamp(blue * shade, 0, 255);
        image.data[offset + 3] = 235;
      }
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  /** Iso-hypsometric lines: the engraved contour layer under the relief. */
  buildContours(filled, land) {
    const n = GRID;
    const path = new Path2D();
    const levelAt = (a, b, level) => (level - a) / (b - a || 1e-6);
    for (let level = 0.18; level < 0.98; level += 0.09) {
      for (let gy = 0; gy < n - 1; gy += 1) {
        for (let gx = 0; gx < n - 1; gx += 1) {
          const id = gy * n + gx;
          if (!land[id] || !land[id + 1] || !land[id + n] || !land[id + n + 1]) continue;
          const v00 = filled[id];
          const v10 = filled[id + 1];
          const v01 = filled[id + n];
          const v11 = filled[id + n + 1];
          if (level < Math.min(v00, v10, v01, v11) || level > Math.max(v00, v10, v01, v11)) continue;
          const x0 = (gx + 0.5) * CELL;
          const y0 = (gy + 0.5) * CELL;
          const points = [];
          if ((v00 < level) !== (v10 < level)) points.push([x0 + levelAt(v00, v10, level) * CELL, y0]);
          if ((v10 < level) !== (v11 < level)) points.push([x0 + CELL, y0 + levelAt(v10, v11, level) * CELL]);
          if ((v01 < level) !== (v11 < level)) points.push([x0 + levelAt(v01, v11, level) * CELL, y0 + CELL]);
          if ((v00 < level) !== (v01 < level)) points.push([x0, y0 + levelAt(v00, v01, level) * CELL]);
          if (points.length < 2) continue;
          path.moveTo(points[0][0], points[0][1]);
          path.lineTo(points[1][0], points[1][1]);
          if (points.length === 4) {
            path.moveTo(points[2][0], points[2][1]);
            path.lineTo(points[3][0], points[3][1]);
          }
        }
      }
    }
    return path;
  }

  /** Mountains, forests, dunes, mesas, and marshes tailored to each country's biome. */
  buildTerrainMarks() {
    const n = GRID;
    const { elev, land, owner, mountains, forests } = this.terrain;
    for (const country of this.countries) {
      country.mountains = [];
      country.forests = [];
      country.dunes = [];
      country.mesas = [];
      country.marshes = [];
    }
    const nearPlace = (x, y) => {
      for (let row = Math.floor((y - 24) / BIN); row <= Math.floor((y + 24) / BIN); row++) {
        for (let col = Math.floor((x - 24) / BIN); col <= Math.floor((x + 24) / BIN); col++) {
          const bin = this.bins.get(row * STRIDE + col);
          if (bin?.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < 576)) return true;
        }
      }
      return false;
    };
    for (let gy = 2; gy < n - 2; gy += 2) {
      for (let gx = 2; gx < n - 2; gx += 2) {
        const id = gy * n + gx;
        const cIdx = owner[id];
        if (!land[id] || cIdx < 0) continue;
        const country = this.countries[cIdx];
        if (!country) continue;
        const biome = country.biome || 'forest';
        const x = (gx + 0.5) * CELL + (noise2(gx, gy, 17) - 0.5) * CELL * 1.6;
        const y = (gy + 0.5) * CELL + (noise2(gx, gy, 29) - 0.5) * CELL * 1.6;
        if (nearPlace(x, y)) continue;
        const height = elev[id];
        const minMountainElev = biome === 'highlands' || biome === 'tundra' ? 0.39 : 0.46;

        if (height > minMountainElev
          && height >= elev[id - 1] && height >= elev[id + 1]
          && height >= elev[id - n] && height >= elev[id + n]
          && noise2(gx, gy, 41) > (biome === 'highlands' ? 0.05 : 0.12)
          && mountains.length < (this.overview ? 160 : 300)) {
          if (biome === 'wastes' && noise2(gx, gy, 59) > 0.38) {
            country.mesas.push({
              x,
              y,
              s: 11 + height * 12,
              tilt: (noise2(gx, gy, 53) - 0.5) * 0.18,
            });
          } else {
            const mark = {
              x,
              y,
              s: 10 + height * 14,
              tilt: (noise2(gx, gy, 53) - 0.5) * 0.35,
              snow: biome === 'tundra' || height > 0.64,
              craggy: biome === 'highlands',
              country: cIdx,
            };
            mountains.push(mark);
            country.mountains.push(mark);
          }
          continue;
        }

        if (this.overview) continue;

        if (biome === 'wastes') {
          if (height > 0.08 && height < 0.44 && noise2(gx, gy, 73) > 0.32 && country.dunes.length < 36) {
            country.dunes.push({
              x,
              y,
              s: 7.5 + noise2(gx, gy, 79) * 5.5,
              tilt: (noise2(gx, gy, 89) - 0.5) * 0.45,
            });
          }
        } else if (biome === 'wetlands') {
          if (height > 0.06 && height < 0.38 && noise2(gx, gy, 77) > 0.28 && country.marshes.length < 38) {
            country.marshes.push({
              x,
              y,
              s: 5.5 + noise2(gx, gy, 81) * 3.8,
            });
          } else if (height >= 0.24 && height < 0.46 && noise2(gx, gy, 67) > 0.45 && country.forests.length < 22) {
            const tree = { x, y, s: 4.8 + noise2(gx, gy, 71) * 3.2, conifer: false, country: cIdx };
            forests.push(tree);
            country.forests.push(tree);
          }
        } else if (biome === 'tundra') {
          if (height > 0.12 && height < 0.46 && noise2(gx, gy, 67) > 0.34 && country.forests.length < 32) {
            const tree = {
              x,
              y,
              s: 4.8 + noise2(gx, gy, 71) * 3.4,
              conifer: true,
              frost: true,
              country: cIdx,
            };
            forests.push(tree);
            country.forests.push(tree);
          }
        } else {
          const densityThresh = biome === 'forest' ? 0.34 : biome === 'steppe' ? 0.58 : 0.48;
          if (height > 0.12 && height < 0.46
            && fbm(x * 0.02, y * 0.02, 211, 3) > densityThresh
            && noise2(gx, gy, 67) > (biome === 'forest' ? 0.12 : 0.26)
            && forests.length < 380) {
            const tree = {
              x,
              y,
              s: 4.6 + noise2(gx, gy, 71) * 3.6,
              conifer: biome === 'highlands' || noise2(gx, gy, 83) > 0.45,
              country: cIdx,
            };
            forests.push(tree);
            country.forests.push(tree);
          }
        }
      }
    }
  }

  drawRelief(clipPath) {
    const relief = this.terrain?.relief;
    if (!relief || !clipPath) return;
    const { ctx } = this;
    ctx.save();
    ctx.clip(clipPath);
    ctx.globalAlpha = this.terrain.gpu ? 1 : 0.24;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(relief, 0, 0, WORLD, WORLD);
    const contours = this.terrain.contours;
    if (contours) {
      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = rgba(INK, 0.7);
      ctx.lineWidth = 0.55;
      ctx.stroke(contours);
    }
    ctx.restore();
  }

  isBiomeActive(country) {
    return this.showBiomes && !this.disabledBiomes.has(country.biome);
  }

  drawTerrainMarks(country) {
    const biomeActive = this.isBiomeActive(country);
    if (country.mountains) {
      for (const mountain of country.mountains) this.drawMountain(mountain, biomeActive);
    }
    if (!biomeActive) return;
    if (country.mesas) {
      for (const mesa of country.mesas) this.drawMesa(mesa);
    }
    if (country.dunes) {
      for (const dune of country.dunes) this.drawDune(dune);
    }
    if (country.marshes) {
      for (const marsh of country.marshes) this.drawMarsh(marsh);
    }
    if (country.forests) {
      for (const forest of country.forests) this.drawTree(forest);
    }
  }

  /** A peak with two smaller shoulders, plus optional snow caps or craggy ridgelines. */
  drawMountain({ x, y, s, tilt, snow, craggy }, biomeActive = true) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.strokeStyle = rgba(INK, craggy && biomeActive ? 0.62 : 0.5);
    ctx.lineWidth = craggy && biomeActive ? 0.78 : 0.65;
    const shoulder = (cx, cy, size, flip) => {
      const w = size * 0.56;
      ctx.beginPath();
      ctx.moveTo(cx - w * flip, cy + size * 0.42);
      ctx.lineTo(cx, cy - size * 0.55);
      ctx.lineTo(cx + w * flip, cy + size * 0.42);
      ctx.closePath();
      ctx.fillStyle = snow && biomeActive
        ? 'rgba(246, 250, 254, 0.76)'
        : 'rgba(247, 238, 216, 0.5)';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - size * 0.55);
      ctx.lineTo(cx + w * flip, cy + size * 0.42);
      ctx.lineTo(cx + w * 0.08, cy + size * 0.42);
      ctx.closePath();
      ctx.fillStyle = rgba(INK, snow && biomeActive ? 0.28 : 0.22);
      ctx.fill();
    };
    shoulder(-s * 0.46, s * 0.06, s * 0.62, 1);
    shoulder(s * 0.5, s * 0.1, s * 0.52, 1);
    shoulder(0, 0, s, 1);
    ctx.restore();
  }

  /** Flat-topped desert mesa / butte for Arid Wastes biome. */
  drawMesa({ x, y, s, tilt }) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt || 0);
    const w = s * 0.68;
    const topW = s * 0.36;
    const h = s * 0.38;
    ctx.beginPath();
    ctx.moveTo(-w, h);
    ctx.lineTo(-topW, -h);
    ctx.lineTo(topW, -h);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = 'rgba(224, 174, 118, 0.48)';
    ctx.fill();
    ctx.strokeStyle = rgba(INK, 0.52);
    ctx.lineWidth = 0.68;
    ctx.stroke();
    // Cliff striations on the shaded eastern escarpment
    ctx.beginPath();
    ctx.moveTo(topW * 0.2, -h);
    ctx.lineTo(w * 0.32, h);
    ctx.moveTo(topW * 0.7, -h);
    ctx.lineTo(w * 0.75, h);
    ctx.strokeStyle = rgba(INK, 0.32);
    ctx.lineWidth = 0.5;
    ctx.stroke();
    ctx.restore();
  }

  /** Crescent barchan sand dune for Arid Wastes biome. */
  drawDune({ x, y, s, tilt }) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt || 0);
    ctx.beginPath();
    ctx.moveTo(-s, s * 0.28);
    ctx.quadraticCurveTo(0, -s * 0.55, s, s * 0.24);
    ctx.quadraticCurveTo(0, -s * 0.12, -s, s * 0.28);
    ctx.closePath();
    ctx.fillStyle = 'rgba(182, 118, 56, 0.28)';
    ctx.fill();
    ctx.strokeStyle = rgba(INK, 0.38);
    ctx.lineWidth = 0.55;
    ctx.stroke();
    ctx.restore();
  }

  /** Cattail reed tuft over water ripples for Marsh & Fen biome. */
  drawMarsh({ x, y, s }) {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = rgba(RIVER, 0.52);
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.85, y + 1.5);
    ctx.lineTo(x + s * 0.85, y + 1.5);
    ctx.moveTo(x - s * 0.5, y + 3.3);
    ctx.lineTo(x + s * 0.55, y + 3.3);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(54, 88, 72, 0.56)';
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.moveTo(x - s * 0.32, y + 1.2);
    ctx.lineTo(x - s * 0.52, y - s * 0.72);
    ctx.moveTo(x, y + 1.2);
    ctx.lineTo(x + 0.3, y - s * 0.92);
    ctx.moveTo(x + s * 0.34, y + 1.2);
    ctx.lineTo(x + s * 0.56, y - s * 0.68);
    ctx.stroke();
    ctx.restore();
  }

  drawTree({ x, y, s, conifer, frost }) {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = rgba(INK, 0.36);
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.6);
    ctx.lineTo(x, y - s * 0.5);
    ctx.stroke();
    if (conifer) {
      for (let tier = 0; tier < 3; tier += 1) {
        const top = y - s * 0.9 + tier * s * 0.42;
        ctx.beginPath();
        ctx.moveTo(x - s * (0.55 - tier * 0.12), top + s * 0.5);
        ctx.lineTo(x, top);
        ctx.lineTo(x + s * (0.55 - tier * 0.12), top + s * 0.5);
        if (frost) {
          ctx.fillStyle = 'rgba(226, 238, 246, 0.42)';
          ctx.fill();
        }
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = 'rgba(92, 124, 66, 0.26)';
      ctx.beginPath();
      ctx.arc(x, y - s * 0.62, s * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x - s * 0.36, y - s * 0.34, s * 0.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x + s * 0.36, y - s * 0.3, s * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y - s * 0.62, s * 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  setHidden(hidden) {
    const next = new Set(hidden);
    if (sameSet(this.hidden, next)) return;
    this.hidden = next;
    if (this.hover != null && next.has(this.position?.get(this.hover)?.folder)) {
      this.hover = null;
      this.handlers.onHover?.(null, 0, 0);
      this.canvas.style.cursor = 'grab';
    }
    if (this.position) this.layoutRoads();
    this.worldDirty = true;
    this.dirty = true;
  }

  setRoads(show) {
    if (this.showRoads === Boolean(show)) return;
    this.showRoads = Boolean(show);
    this.worldDirty = true;
    this.dirty = true;
  }

  setRoutes(show) {
    if (this.showRoutes === Boolean(show)) return;
    this.showRoutes = Boolean(show);
    this.worldDirty = true;
    this.dirty = true;
  }

  setBiomes(show) {
    if (this.showBiomes === Boolean(show)) return;
    this.showBiomes = Boolean(show);
    this.worldDirty = true;
    this.dirty = true;
  }

  setDisabledBiomes(disabled) {
    const next = new Set(disabled);
    if (sameSet(this.disabledBiomes, next)) return;
    this.disabledBiomes = next;
    this.worldDirty = true;
    this.dirty = true;
  }

  setFocus(index) {
    if (this.focus === index) return;
    this.focus = index;
    this.dirty = true;
  }

  setSelection(indices) {
    const next = new Set(indices);
    if (sameSet(this.selection, next)) return;
    this.selection = next;
    this.dirty = true;
  }

  /* ---------- geometry ---------- */

  baseScale() {
    return (Math.min(this.width, this.height) / WORLD) * 0.97;
  }

  scale() {
    return this.baseScale() * this.view.k;
  }

  toScreen(x, y) {
    const scale = this.scale();
    return [
      this.width / 2 + this.view.x + (x - WORLD / 2) * scale,
      this.height / 2 + this.view.y + (y - WORLD / 2) * scale,
    ];
  }

  toWorld(sx, sy) {
    const scale = this.scale();
    return [
      (sx - this.width / 2 - this.view.x) / scale + WORLD / 2,
      (sy - this.height / 2 - this.view.y) / scale + WORLD / 2,
    ];
  }

  reset() {
    this.zoomTarget = null;
    this.view = { x: 0, y: 0, k: 1 };
    this.dirty = true;
  }

  zoom(factor, sx = this.width / 2, sy = this.height / 2) {
    if (this.reduced) return this.zoomAt(factor, sx, sy);
    const k = clamp((this.zoomTarget?.k ?? this.view.k) * factor, 0.65, 6);
    this.zoomTarget = { k, sx, sy, last: this.zoomTarget?.last };
    this.dirty = true;
  }

  zoomAt(factor, sx, sy) {
    const before = this.toWorld(sx, sy);
    this.view.k = clamp(this.view.k * factor, 0.65, 6);
    const after = this.toWorld(sx, sy);
    const scale = this.scale();
    this.view.x += (after[0] - before[0]) * scale;
    this.view.y += (after[1] - before[1]) * scale;
    this.dirty = true;
  }

  centreOn(index) {
    this.zoomTarget = null;
    const place = this.position?.get(index);
    if (!place) return;
    const scale = this.scale();
    this.view.x = -(place.x - WORLD / 2) * scale;
    this.view.y = -(place.y - WORLD / 2) * scale;
    this.dirty = true;
  }

  /* ---------- input ---------- */

  bind() {
    const fingers = new Map();
    let start;
    let moved = false;
    const gesture = () => {
      const [a, b = a] = fingers.values();
      return {
        x: (a.clientX + b.clientX) / 2,
        y: (a.clientY + b.clientY) / 2,
        distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
        view: { ...this.view },
      };
    };
    const clearHover = () => {
      if (this.hover == null) return;
      this.hover = null;
      this.dirty = true;
      this.handlers.onHover?.(null, 0, 0);
    };
    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || fingers.size >= 2) return;
      this.zoomTarget = null;
      fingers.set(event.pointerId, event);
      moved = fingers.size > 1;
      start = gesture();
      try {
        this.canvas.setPointerCapture(event.pointerId);
      } catch {
        // The pointer can already be gone (or synthetic).
      }
      this.canvas.focus({ preventScroll: true });
    });

    this.canvas.addEventListener('pointermove', (event) => {
      if (fingers.size) {
        if (!fingers.has(event.pointerId)) return;
        fingers.set(event.pointerId, event);
        const current = gesture();
        const dx = current.x - start.x;
        const dy = current.y - start.y;
        if (!moved && Math.abs(dx) + Math.abs(dy) <= 3) return;
        moved = true;
        clearHover();
        this.canvas.style.cursor = 'grabbing';
        this.view = { ...start.view };
        if (fingers.size === 2) {
          const bounds = this.canvas.getBoundingClientRect();
          this.zoomAt(current.distance / start.distance, start.x - bounds.left, start.y - bounds.top);
        }
        this.view.x += dx;
        this.view.y += dy;
        this.dirty = true;
        return;
      }
      const rect = this.canvas.getBoundingClientRect();
      const place = this.pick(event.clientX - rect.left, event.clientY - rect.top);
      const index = place ? place.index : null;
      if (index !== this.hover) {
        this.hover = index;
        this.dirty = true;
        this.canvas.style.cursor = index == null ? 'grab' : 'pointer';
      }
      this.handlers.onHover?.(index, event.clientX, event.clientY);
    });

    const finish = (event) => {
      if (!fingers.delete(event.pointerId)) return;
      if (fingers.size) {
        start = gesture();
        return;
      }
      this.canvas.style.cursor = this.hover == null ? 'grab' : 'pointer';
      if (moved || event.type !== 'pointerup') return;
      const rect = this.canvas.getBoundingClientRect();
      const place = this.pick(event.clientX - rect.left, event.clientY - rect.top);
      if (place) {
        const additive = event.metaKey || event.ctrlKey || event.shiftKey;
        this.handlers.onSelect?.(place.index, additive);
      } else {
        this.handlers.onBackground?.();
      }
    };
    this.canvas.addEventListener('pointerup', finish);
    this.canvas.addEventListener('pointercancel', finish);
    this.canvas.addEventListener('lostpointercapture', finish);
    this.canvas.addEventListener('pointerleave', clearHover);

    this.canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        if (fingers.size) return;
        clearHover();
        const rect = this.canvas.getBoundingClientRect();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.height : 1;
        const factor = Math.exp(-event.deltaY * unit * 0.0015);
        this.zoom(factor, event.clientX - rect.left, event.clientY - rect.top);
      },
      { passive: false },
    );

    this.canvas.addEventListener('keydown', (event) => {
      const step = 40;
      if (event.key === 'ArrowLeft') this.view.x += step;
      else if (event.key === 'ArrowRight') this.view.x -= step;
      else if (event.key === 'ArrowUp') this.view.y += step;
      else if (event.key === 'ArrowDown') this.view.y -= step;
      else if (event.key === '+' || event.key === '=') {
        this.zoom(1.18);
      } else if (event.key === '-' || event.key === '_') {
        this.zoom(1 / 1.18);
      } else if (event.key === '0') this.reset();
      else if (event.key === 'Enter' && this.hover != null) {
        this.handlers.onSelect?.(this.hover, false);
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.dirty = true;
    });
  }

  indexPlaces() {
    this.bins = new Map();
    this.pickRadius = 0;
    for (const place of this.places) {
      const key = Math.floor(place.y / BIN) * STRIDE + Math.floor(place.x / BIN);
      if (!this.bins.has(key)) this.bins.set(key, []);
      this.bins.get(key).push(place);
      this.pickRadius = Math.max(this.pickRadius, 9 + place.r);
    }
  }

  pick(sx, sy) {
    if (!this.bins) return null;
    const scale = this.scale();
    const [x, y] = this.toWorld(sx, sy);
    const reach = this.pickRadius / scale;
    const x0 = Math.max(0, Math.floor((x - reach) / BIN));
    const x1 = Math.min(STRIDE - 1, Math.floor((x + reach) / BIN));
    const y0 = Math.max(0, Math.floor((y - reach) / BIN));
    const y1 = Math.min(STRIDE - 1, Math.floor((y + reach) / BIN));
    let best = null;
    let bestD2 = Infinity;
    for (let row = y0; row <= y1; row++) {
      for (let col = x0; col <= x1; col++) {
        const bin = this.bins.get(row * STRIDE + col);
        if (!bin) continue;
        for (const place of bin) {
          const d2 = ((place.x - x) ** 2 + (place.y - y) ** 2) * scale ** 2;
          if (d2 >= (9 + place.r) ** 2 || d2 >= bestD2 || this.hidden.has(place.folder)) continue;
          bestD2 = d2;
          best = place;
        }
      }
    }
    return best;
  }

  /* ---------- render ---------- */

  resize() {
    const width = this.canvas.clientWidth || 1;
    const height = this.canvas.clientHeight || 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (width === this.width && height === this.height && dpr === this.dpr) return;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.paperDirty = true;
    this.dirty = true;
  }

  tick(now) {
    if (!this.width) this.resize();
    if (!this.dirty) return;
    if (!this.started) this.started = now;
    const target = this.zoomTarget;
    if (target) {
      const dt = target.last == null ? 16 : now - target.last;
      target.last = now;
      const delta = Math.log(target.k / this.view.k);
      if (Math.abs(delta) < 0.001) {
        this.zoomAt(target.k / this.view.k, target.sx, target.sy);
        this.zoomTarget = null;
      } else {
        this.zoomAt(Math.exp(delta * (1 - Math.exp(-dt / 52))), target.sx, target.sy);
      }
    }
    this.draw(now);
    const fade = this.reduced ? 1 : clamp((now - this.started) / 320, 0, 1);
    this.dirty = fade < 1 || !!this.zoomTarget;
  }

  ensurePaperLayer() {
    const { width, height, dpr } = this;
    const pw = Math.max(1, Math.round(width * dpr));
    const ph = Math.max(1, Math.round(height * dpr));
    if (!this.paperCanvas) {
      this.paperCanvas = document.createElement('canvas');
    }
    if (this.paperCanvas.width !== pw || this.paperCanvas.height !== ph) {
      this.paperCanvas.width = pw;
      this.paperCanvas.height = ph;
      this.paperDirty = true;
    }
    if (!this.paperDirty) return;
    this.paperDirty = false;

    const pctx = this.paperCanvas.getContext('2d');
    pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    pctx.fillStyle = '#71aeb6';
    pctx.fillRect(0, 0, width, height);
    if (this.paper && this.paper.complete && this.paper.naturalWidth) {
      const scale = Math.max(width / this.paper.naturalWidth, height / this.paper.naturalHeight);
      const w = this.paper.naturalWidth * scale;
      const h = this.paper.naturalHeight * scale;
      pctx.globalAlpha = 0.26;
      pctx.drawImage(this.paper, (width - w) / 2, (height - h) / 2, w, h);
      pctx.globalAlpha = 1;
      pctx.fillStyle = 'rgba(230, 243, 220, 0.18)';
      pctx.fillRect(0, 0, width, height);
    }
    if (!this.fibres) this.fibres = this.makeFibres();
    if (this.fibres && !this.fibresPattern) {
      this.fibresPattern = pctx.createPattern(this.fibres, 'repeat');
    }
    if (this.fibresPattern) {
      pctx.globalAlpha = 0.05;
      pctx.fillStyle = this.fibresPattern;
      pctx.fillRect(0, 0, width, height);
      pctx.globalAlpha = 1;
    }
    // Fine engraved water lines with a wider chart grid on the paper.
    pctx.lineWidth = 0.65;
    pctx.strokeStyle = 'rgba(29, 82, 90, 0.14)';
    pctx.beginPath();
    for (let y = height / 2 % 5; y < height; y += 5) {
      pctx.moveTo(0, y);
      pctx.lineTo(width, y);
    }
    pctx.stroke();
    pctx.strokeStyle = 'rgba(29, 72, 80, 0.21)';
    pctx.beginPath();
    for (let x = width / 2 % 100; x < width; x += 100) {
      pctx.moveTo(x, 0);
      pctx.lineTo(x, height);
    }
    for (let y = height / 2 % 100; y < height; y += 100) {
      pctx.moveTo(0, y);
      pctx.lineTo(width, y);
    }
    pctx.stroke();
    const vignette = pctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.34,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.74,
    );
    vignette.addColorStop(0, 'rgba(92, 66, 34, 0)');
    vignette.addColorStop(1, 'rgba(14, 53, 65, 0.32)');
    pctx.fillStyle = vignette;
    pctx.fillRect(0, 0, width, height);
  }

  ensureWorldLayer() {
    const texScale = 2;
    const size = WORLD * texScale;
    if (!this.worldCanvas) {
      this.worldCanvas = document.createElement('canvas');
      this.worldCanvas.width = size;
      this.worldCanvas.height = size;
      this.worldDirty = true;
    }
    if (!this.worldDirty) return;
    this.worldDirty = false;

    const wctx = this.worldCanvas.getContext('2d');
    wctx.setTransform(texScale, 0, 0, texScale, 0, 0);
    wctx.clearRect(0, 0, WORLD, WORLD);

    const savedCtx = this.ctx;
    this.ctx = wctx;
    try {
      this.drawSea();
      this.drawIslets();
      this.drawCountries();
      this.drawLakes();
      this.drawRivers();
      this.drawRoutes();
      this.drawRoads();
      this.drawStaticPlaces();
    } finally {
      this.ctx = savedCtx;
    }
  }

  draw(now) {
    const { ctx, width, height, dpr } = this;
    if (!width || !height) return;
    this.ensurePaperLayer();
    this.ensureWorldLayer();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(this.paperCanvas, 0, 0, width, height);

    const fade = this.reduced ? 1 : clamp((now - this.started) / 320, 0, 1);
    ctx.save();
    ctx.globalAlpha = 0.15 + fade * 0.85;

    const scale = this.scale();
    ctx.save();
    ctx.translate(width / 2 + this.view.x, height / 2 + this.view.y);
    ctx.scale(scale, scale);
    ctx.translate(-WORLD / 2, -WORLD / 2);

    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.worldCanvas, 0, 0, WORLD, WORLD);
    this.drawPlaceOverlays();

    ctx.restore();

    // Labels are laid out in screen pixels so they stay a readable size at any
    // zoom; drawing them inside the map transform would scale them twice.
    ctx.globalAlpha = 0.15 + fade * 0.85;
    this.drawPlaceLabels();
    ctx.globalAlpha = 1;

    ctx.restore();

    this.drawFrame();
    this.drawCartouche();
    this.drawCompass();
    this.drawScale();
  }

  makeFibres() {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(size, size);
    const random = mulberry(20261117);
    for (let i = 0; i < image.data.length; i += 4) {
      const value = 90 + random() * 120;
      image.data[i] = value;
      image.data[i + 1] = value * 0.86;
      image.data[i + 2] = value * 0.62;
      image.data[i + 3] = random() * 60;
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  // Print the shallows behind an opaque land mask. Interior borders vanish
  // under the mask, leaving thin soundings around the coast and islets.
  drawSea() {
    const { ctx } = this;
    const coast = new Path2D();
    for (const country of this.countries) {
      if (country.path) coast.addPath(country.path);
      if (!this.hidden.has(country.name)) {
        for (const island of country.islets) coast.addPath(island);
      }
    }
    ctx.save();
    ctx.lineJoin = 'round';
    for (const width of [46, 28, 14, 6]) {
      ctx.lineWidth = width;
      ctx.strokeStyle = 'rgba(38, 91, 94, 0.35)';
      ctx.stroke(coast);
      ctx.lineWidth = width - 1.8;
      ctx.strokeStyle = 'rgba(226, 242, 211, 0.48)';
      ctx.stroke(coast);
    }
    ctx.fillStyle = '#f6e8c3';
    ctx.fill(coast);
    ctx.restore();
  }

  drawIslets() {
    const { ctx } = this;
    ctx.save();
    ctx.lineJoin = 'round';
    for (const country of this.countries) {
      if (this.hidden.has(country.name)) continue;
      const fillRgb = this.isBiomeActive(country) && country.biomeDef
        ? country.biomeDef.wash
        : country.ink;
      for (const islet of country.islets) {
        ctx.fillStyle = rgba(fillRgb, 0.42);
        ctx.fill(islet);
        ctx.strokeStyle = rgba(INK, 0.68);
        ctx.lineWidth = 1.1;
        ctx.stroke(islet);
      }
    }
    ctx.restore();
  }

  drawCountries() {
    const { ctx } = this;
    const visibleLand = new Path2D();
    let hasVisibleLand = false;

    for (const country of this.countries) {
      if (!country.path) continue;
      const dim = this.hidden.has(country.name);
      const biomeActive = this.isBiomeActive(country);
      const fillRgb = biomeActive && country.biomeDef ? country.biomeDef.wash : country.ink;
      const hatchRgb = biomeActive && country.biomeDef ? country.biomeDef.ink : country.ink;
      ctx.save();
      ctx.fillStyle = rgba(fillRgb, dim ? 0.06 : (biomeActive ? 0.34 : 0.32));
      ctx.fill(country.path);

      if (!dim) {
        visibleLand.addPath(country.path);
        hasVisibleLand = true;
        // Hatching, angled per country so neighbours read as different lands.
        ctx.save();
        ctx.clip(country.path);
        ctx.translate(country.capital.x, country.capital.y);
        ctx.rotate(country.hatch);
        ctx.strokeStyle = rgba(hatchRgb, biomeActive ? 0.11 : 0.075);
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        const reach = WORLD;
        for (let offset = -reach; offset < reach; offset += 12) {
          ctx.moveTo(offset, -reach);
          ctx.lineTo(offset, reach);
        }
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    // Draw relief and contours ONCE across all visible countries instead of per-country.
    if (hasVisibleLand) {
      this.drawRelief(visibleLand);
    }

    for (const country of this.countries) {
      if (!country.path) continue;
      const dim = this.hidden.has(country.name);
      const biomeActive = this.isBiomeActive(country);
      ctx.save();
      if (!dim) {
        this.drawTerrainMarks(country);

        // Wilderness fills the land nobody settled (skip in arid wastes if biome active).
        if (country.wilderness && (!biomeActive || country.biome !== 'wastes')) {
          ctx.save();
          ctx.clip(country.path);
          ctx.strokeStyle = rgba(INK, biomeActive && country.biome === 'steppe' ? 0.34 : 0.24);
          ctx.lineWidth = 0.8;
          ctx.stroke(country.wilderness);
          ctx.restore();
        }

        // Walls around the settled ground: cleared land inside a dashed ring.
        for (const wall of country.walls) {
          ctx.save();
          ctx.clip(country.path);
          ctx.fillStyle = `rgba(243, 232, 205, ${country.count > 64 ? 0.16 : 0.4})`;
          ctx.fill(wall);
          // Ploughed fields: fine furrows inside the walls, so a settlement
          // reads as worked land instead of a blank chip.
          ctx.save();
          ctx.clip(wall);
          ctx.strokeStyle = rgba(INK, 0.075);
          ctx.lineWidth = 0.55;
          ctx.beginPath();
          for (let row = -220; row < 220; row += 4.5) {
            ctx.moveTo(row, -220);
            ctx.lineTo(row + 150, 220);
          }
          ctx.stroke();
          ctx.restore();
          ctx.strokeStyle = rgba(INK, 0.5);
          ctx.lineWidth = 0.9;
          ctx.setLineDash([3.5, 2.4]);
          ctx.stroke(wall);
          ctx.restore();
        }
      }

      ctx.lineJoin = 'round';
      ctx.strokeStyle = rgba(INK, dim ? 0.12 : 0.21);
      ctx.lineWidth = 4.2;
      ctx.stroke(country.path);
      ctx.strokeStyle = rgba(INK, dim ? 0.3 : 0.86);
      ctx.lineWidth = 1.15;
      ctx.stroke(country.path);
      ctx.restore();
    }
  }

  drawLakes() {
    if (!this.lakes.length) return;
    const { ctx } = this;
    for (const lake of this.lakes) {
      ctx.beginPath();
      ctx.arc(lake.x, lake.y, lake.r, 0, Math.PI * 2);
      ctx.fillStyle = rgba(RIVER, 0.22);
      ctx.fill();
      ctx.strokeStyle = rgba(RIVER, 0.5);
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  }

  /** Water first a pale casing, then the river itself, then a highlight. */
  drawRivers() {
    if (!this.riverBands.length) return;
    const { ctx } = this;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(247, 238, 216, 0.34)';
    for (const band of this.riverBands) {
      ctx.lineWidth = band.width + 1.2;
      ctx.stroke(band.path);
    }
    ctx.strokeStyle = rgba(RIVER, 0.68);
    for (const band of this.riverBands) {
      ctx.lineWidth = band.width * 1.1;
      ctx.stroke(band.path);
    }
    ctx.strokeStyle = 'rgba(154, 180, 190, 0.42)';
    for (const band of this.riverBands) {
      ctx.lineWidth = Math.max(0.35, band.width * 0.32);
      ctx.stroke(band.path);
    }
    ctx.restore();
  }

  drawRoutes() {
    if (!this.showRoutes || !this.routeBands?.length) return;
    const { ctx } = this;
    ctx.save();
    ctx.setLineDash([2.5, 6]);
    ctx.lineCap = 'round';
    ctx.strokeStyle = rgba(INK, 0.26);
    for (const band of this.routeBands) {
      ctx.lineWidth = band.width;
      ctx.stroke(band.path);
    }
    ctx.restore();
  }

  drawRoads() {
    if (!this.showRoads || (!this.roadSegments?.length && !this.tunnels?.length)) return;
    const { ctx } = this;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Subterranean mountain tunnels (dashed underground passage + masonry portals).
    if (this.tunnels?.length) {
      for (const tunnel of this.tunnels) {
        ctx.save();
        ctx.setLineDash([2.6, 3.2]);
        ctx.strokeStyle = 'rgba(244, 234, 210, 0.48)';
        ctx.lineWidth = tunnel.width + 1.4;
        ctx.stroke(tunnel.path);
        ctx.strokeStyle = rgba(RUBRIC, 0.72);
        ctx.lineWidth = Math.max(1.1, tunnel.width * 0.78);
        ctx.stroke(tunnel.path);
        ctx.restore();
      }
    }

    // 2. Surface medieval roads (Tier 1 parish tracks, Tier 2 county roads, Tier 3 King's Highways).
    if (this.roadSegments?.length) {
      // Pale clearing halo so roads cut cleanly through hatching and grass tufts.
      ctx.strokeStyle = 'rgba(244, 234, 210, 0.76)';
      for (const seg of this.roadSegments) {
        ctx.lineWidth = seg.width + 1.7;
        ctx.stroke(seg.path);
      }

      for (const seg of this.roadSegments) {
        if (seg.tier === 1) {
          // Tier 1: Parish cart track (1–2 links)
          ctx.save();
          ctx.setLineDash([6.5, 2.2]);
          ctx.strokeStyle = 'rgba(108, 61, 31, 0.72)';
          ctx.lineWidth = seg.width;
          ctx.stroke(seg.path);
          ctx.restore();
        } else if (seg.tier === 2) {
          // Tier 2: Cased medieval cobblestone county road (3–11 links)
          ctx.strokeStyle = 'rgba(46, 32, 18, 0.88)';
          ctx.lineWidth = seg.width + 1.4;
          ctx.stroke(seg.path);
          ctx.strokeStyle = '#efe0be';
          ctx.lineWidth = seg.width * 0.92;
          ctx.stroke(seg.path);
        } else {
          // Tier 3: King's Highway / Royal Via (12+ links, double-cased with stone paving ticks)
          ctx.strokeStyle = 'rgba(36, 24, 12, 0.94)';
          ctx.lineWidth = seg.width + 1.9;
          ctx.stroke(seg.path);
          ctx.strokeStyle = '#edbe78';
          ctx.lineWidth = seg.width * 1.04;
          ctx.stroke(seg.path);
          ctx.save();
          ctx.setLineDash([1.6, 4.2]);
          ctx.strokeStyle = rgba(RUBRIC, 0.52);
          ctx.lineWidth = Math.max(1.0, seg.width * 0.48);
          ctx.stroke(seg.path);
          ctx.restore();
        }
      }
    }

    // 3. Draw stone tunnel portals at mountain entrances/exits.
    if (this.tunnels?.length) {
      for (const tunnel of this.tunnels) {
        this.drawTunnelPortal(tunnel.entry[0], tunnel.entry[1], tunnel.entryAngle, tunnel.width);
        this.drawTunnelPortal(tunnel.exit[0], tunnel.exit[1], tunnel.exitAngle, tunnel.width);
      }
    }

    // 4. Draw stone river bridges where roads cross rivers.
    if (this.bridges?.length) {
      for (const bridge of this.bridges) {
        this.drawBridge(bridge);
      }
    }

    ctx.restore();
  }

  /** Draws a medieval masonry tunnel portal arch at the base of a mountain. */
  drawTunnelPortal(x, y, angle, roadWidth) {
    const { ctx } = this;
    const r = Math.max(2.6, roadWidth * 0.82 + 1.1);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    // Dark tunnel mouth shadow facing into the mountain
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.88, -Math.PI * 0.55, Math.PI * 0.55);
    ctx.closePath();
    ctx.fillStyle = 'rgba(28, 18, 10, 0.9)';
    ctx.fill();

    // Stone masonry horseshoe arch collar & wing buttresses
    ctx.strokeStyle = '#edbe78';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(-2.6, -r * 1.28);
    ctx.lineTo(0, -r);
    ctx.arc(0, 0, r, -Math.PI * 0.5, Math.PI * 0.5);
    ctx.lineTo(-2.6, r * 1.28);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(34, 22, 12, 0.96)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(-2.6, -r * 1.28);
    ctx.lineTo(0, -r);
    ctx.arc(0, 0, r, -Math.PI * 0.5, Math.PI * 0.5);
    ctx.lineTo(-2.6, r * 1.28);
    ctx.stroke();

    ctx.restore();
  }

  /** Draws a medieval stone bridge with flared wing-walls over a river crossing. */
  drawBridge({ x, y, angle, width, riverWidth }) {
    const { ctx } = this;
    const halfSpan = Math.max(4.4, (riverWidth || 1.2) * 1.7 + 3.2);
    const halfDeck = Math.max(1.85, width * 0.66 + 0.7);
    const flare = 2.2;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    // Stone cutwater pier shadow in the river
    ctx.fillStyle = 'rgba(36, 24, 14, 0.34)';
    ctx.fillRect(-halfSpan * 0.65, -halfDeck - 1.1, halfSpan * 1.3, (halfDeck + 1.1) * 2);

    // Bridge roadbed deck
    ctx.fillStyle = '#f4e5c3';
    ctx.fillRect(-halfSpan, -halfDeck, halfSpan * 2, halfDeck * 2);

    // Cobble arch joints across deck
    ctx.strokeStyle = 'rgba(52, 40, 24, 0.35)';
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.moveTo(0, -halfDeck);
    ctx.lineTo(0, halfDeck);
    ctx.moveTo(-halfSpan * 0.5, -halfDeck);
    ctx.lineTo(-halfSpan * 0.5, halfDeck);
    ctx.moveTo(halfSpan * 0.5, -halfDeck);
    ctx.lineTo(halfSpan * 0.5, halfDeck);
    ctx.stroke();

    // Heavy stone parapets with flared medieval wing-walls (>===<)
    ctx.strokeStyle = 'rgba(32, 20, 10, 0.96)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    // Top parapet
    ctx.moveTo(-halfSpan - flare, -halfDeck - flare * 0.75);
    ctx.lineTo(-halfSpan, -halfDeck);
    ctx.lineTo(halfSpan, -halfDeck);
    ctx.lineTo(halfSpan + flare, -halfDeck - flare * 0.75);
    // Bottom parapet
    ctx.moveTo(-halfSpan - flare, halfDeck + flare * 0.75);
    ctx.lineTo(-halfSpan, halfDeck);
    ctx.lineTo(halfSpan, halfDeck);
    ctx.lineTo(halfSpan + flare, halfDeck + flare * 0.75);
    ctx.stroke();

    ctx.restore();
  }

  drawStaticPlaces() {
    const { ctx } = this;
    for (const place of this.places) {
      const dim = this.hidden.has(place.folder);
      const alpha = dim ? 0.18 : 1;

      ctx.save();
      ctx.globalAlpha = alpha;

      if (place.stipple) {
        ctx.beginPath();
        ctx.arc(
          place.x,
          place.y,
          this.overview ? clamp(place.r * 0.38, 0.85, 1.65) : Math.max(1.1, place.r * 0.84),
          0,
          Math.PI * 2,
        );
        ctx.fillStyle = rgba(INK, this.overview ? 0.44 : 0.87);
        ctx.fill();
        ctx.restore();
        continue;
      }

      ctx.beginPath();
      ctx.arc(place.x, place.y, place.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(247, 238, 216, 0.92)';
      ctx.fill();
      ctx.strokeStyle = rgba(INK, 0.92);
      ctx.lineWidth = 1.15;
      ctx.stroke();

      if (place.r > 4.6) {
        ctx.beginPath();
        ctx.arc(place.x, place.y, place.r * 0.54, 0, Math.PI * 2);
        ctx.fillStyle = rgba(RUBRIC, 0.9);
        ctx.fill();
        ctx.strokeStyle = rgba(INK, 0.8);
        ctx.lineWidth = 1;
        for (let k = 0; k < 4; k++) {
          const angle = (Math.PI / 4) * (k * 2 + 1);
          ctx.beginPath();
          ctx.moveTo(
            place.x + Math.cos(angle) * place.r,
            place.y + Math.sin(angle) * place.r,
          );
          ctx.lineTo(
            place.x + Math.cos(angle) * (place.r + 2.6),
            place.y + Math.sin(angle) * (place.r + 2.6),
          );
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  /** Fast dynamic pass: only draws rings for hovered, focused, or collected places. */
  drawPlaceOverlays() {
    const { ctx } = this;
    const drawOverlay = (place, selected, hovered, collected) => {
      if (!place) return;
      const dim = this.hidden.has(place.folder);
      ctx.save();
      ctx.globalAlpha = dim ? 0.18 : 1;
      if (selected || hovered) {
        ctx.beginPath();
        ctx.arc(place.x, place.y, place.r + 6, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(RUBRIC, selected ? 0.9 : 0.45);
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      if (collected) {
        ctx.beginPath();
        ctx.arc(place.x, place.y, place.r, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(RUBRIC, 0.92);
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(place.x, place.y, Math.max(1.4, place.r * 0.34), 0, Math.PI * 2);
        ctx.fillStyle = rgba(RUBRIC, 0.9);
        ctx.fill();
      }
      ctx.restore();
    };

    const visited = new Set();
    if (this.focus != null) {
      visited.add(this.focus);
      drawOverlay(
        this.position?.get(this.focus),
        true,
        this.hover === this.focus,
        this.selection.has(this.focus),
      );
    }
    if (this.hover != null && !visited.has(this.hover)) {
      visited.add(this.hover);
      drawOverlay(
        this.position?.get(this.hover),
        false,
        true,
        this.selection.has(this.hover),
      );
    }
    for (const idx of this.selection) {
      if (visited.has(idx)) continue;
      drawOverlay(this.position?.get(idx), false, false, true);
    }
  }

  drawPlaceLabels() {
    const { ctx, width, height } = this;
    const scale = this.scale();
    const compact = width < 750;
    const placed = [
      { x: (width - (compact ? 294 : 456)) / 2, y: 0, w: compact ? 294 : 456, h: compact ? 78 : 64 },
      { x: width - 146, y: height - 76, w: 146, h: 76 },
      { x: 0, y: height - 72, w: 158, h: 72 },
    ];
    const plaque = this.plaque();
    if (plaque) placed.push(plaque);
    if (height >= 390) placed.push({ x: width - 124, y: height - 188, w: 124, h: 112 });

    // Try nearby positions in a stable order. Test in screen space so zoom
    // reveals smaller settlements without shrinking the type.
    const fits = (box) => box.x > 14 && box.y > 14 && box.x + box.w < width - 14
      && box.y + box.h < height - 14 && !placed.some((other) => overlaps(box, other));
    const labelPlace = (place, priority) => {
      if (!place || this.hidden.has(place.folder)) return false;
      const [x, y] = this.toScreen(place.x, place.y);
      if (x < 0 || x > width || y < 0 || y > height) return false;
      if (place.titleWidth == null) {
        place.caption = abbreviate(place.title, 32);
        place.titleWidth = ctx.measureText(place.caption).width;
      }
      const w = place.titleWidth + 10;
      const gap = Math.max(10, (place.r + 2) * scale);
      for (const [cx, cy] of [[x, y + gap + 7], [x, y - gap - 7], [x + gap + w / 2, y], [x - gap - w / 2, y]]) {
        const box = { x: cx - w / 2, y: cy - 10, w, h: 20 };
        if (!fits(box)) continue;
        placed.push(box);
        this.inkedText(place.caption, cx, cy, priority ? RUBRIC : INK);
        return true;
      }
      return false;
    };

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const noteFont = `13px ${SERIF}`;
    ctx.font = noteFont;
    labelPlace(this.position?.get(this.hover), true);
    if (this.focus !== this.hover) labelPlace(this.position?.get(this.focus), true);

    const dense = this.overview && scale < 1.15;
    const size = Math.round(clamp(10 + scale * (dense ? 3 : 6), 11, 19));
    ctx.font = `600 ${size}px ${SERIF}`;
    ctx.letterSpacing = '1px';
    let countriesLeft = Math.min(60, Math.max(8, Math.floor(width * height / 22000)));
    for (const country of this.namedCountries || []) {
      if (!countriesLeft) break;
      if (!country.polygon.length || !country.label || this.hidden.has(country.name)) continue;
      const [x, y] = this.toScreen(country.label.x, country.label.y);
      if (x < 0 || x > width || y < 0 || y > height) continue;
      if (country.cachedFontSize !== size) {
        country.upperName = abbreviate(country.name.toUpperCase(), 24);
        country.cachedFontSize = size;
        country.cachedWidth = ctx.measureText(country.upperName).width;
      }
      const w = country.cachedWidth + 12;
      const h = size + 8;
      // Prefer the side of the label point facing away from the capital.
      const dir = country.label.y < country.capital.y ? -1 : 1;
      for (const shift of [0, dir, -dir, dir * 2, -dir * 2]) {
        const cy = y + shift * h;
        const box = { x: x - w / 2, y: cy - h / 2, w, h };
        if (!fits(box)) continue;
        const crowded = country.places.some((p) =>
          Math.abs((p.x - country.label.x) * scale) < w / 2
          && Math.abs((p.y - country.label.y) * scale - shift * h) < h / 2 + 2);
        if (crowded && (dense || Math.abs(shift) !== 2)) continue;
        placed.push(box);
        this.inkedText(country.upperName, x, cy);
        countriesLeft--;
        break;
      }
    }
    ctx.font = noteFont;
    ctx.letterSpacing = '0px';
    // At overview scale the country names carry the map. Stop after a bounded
    // number of visible candidates so a dense town can't monopolise a frame.
    const namedTowns = new Set();
    let budget = Math.min(32, Math.floor(width * height / 115000 * Math.min(scale, 3)));
    let attempts = budget * 4;
    const candidates = dense ? [] : scale < 1.15 ? this.hubs : this.rankedPlaces;
    for (const place of candidates || []) {
      if (budget <= 0 || attempts <= 0) break;
      if (scale < 1.15 && namedTowns.has(place.country)) continue;
      if (place.index === this.hover || place.index === this.focus || this.hidden.has(place.folder)) continue;
      const [x, y] = this.toScreen(place.x, place.y);
      if (x < 0 || x > width || y < 0 || y > height) continue;
      attempts--;
      if (labelPlace(place, false)) {
        namedTowns.add(place.country);
        budget--;
      }
    }
    ctx.restore();
  }

  /** Paper-coloured halo, then ink: keeps labels legible over hatching. */
  inkedText(text, x, y, colour = INK) {
    const { ctx } = this;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(247, 238, 216, 0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = rgba(colour, 0.96);
    ctx.fillText(text, x, y);
  }

  drawFrame() {
    const { ctx, width, height } = this;
    ctx.save();
    ctx.strokeStyle = rgba(INK, 0.6);
    ctx.lineWidth = 1;
    ctx.strokeRect(8.5, 8.5, width - 17, height - 17);
    ctx.strokeStyle = 'rgba(255, 243, 211, 0.64)';
    ctx.strokeRect(11.5, 11.5, width - 23, height - 23);
    ctx.restore();
  }

  plaque() {
    if (!this.graph || this.height < 330) return null;
    if (this.width >= 970) return { x: 26, y: 26, w: 216, h: 84 };
    if (this.height < this.width + 210 || this.width < 260) return null;
    return { x: (this.width - 216) / 2, y: 89, w: 216, h: 76 };
  }

  drawCartouche() {
    const box = this.plaque();
    if (!box) return;
    const { ctx, graph } = this;
    const { x, y, w, h } = box;
    const cx = x + w / 2;
    const year = this.chronicle?.replace('Chronicle ', '');
    ctx.save();
    ctx.fillStyle = 'rgba(252, 243, 218, 0.93)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = rgba(INK, 0.62);
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.strokeStyle = rgba(INK, 0.29);
    ctx.strokeRect(x + 4.5, y + 4.5, w - 9, h - 9);
    ctx.textAlign = 'center';
    ctx.fillStyle = rgba(RUBRIC, 1);
    ctx.font = `600 10px ${SERIF}`;
    ctx.letterSpacing = '1.8px';
    ctx.fillText(year ? `ATLAS  ·  ${year}` : 'ATLAS', cx, y + 19);
    ctx.letterSpacing = '0px';
    ctx.font = `italic 25px ${SERIF}`;
    ctx.fillStyle = rgba(INK, 1);
    ctx.fillText(abbreviate(graph.meta.title || 'Vault', 23), cx, y + h / 2 + 7, w - 26);
    ctx.font = `12px ${SERIF}`;
    const count = this.countries.length;
    ctx.fillText(`${graph.meta.note_count} notes  ·  ${graph.meta.link_count} links  ·  ${count} ${count === 1 ? 'country' : 'countries'}`,
      cx, y + h - 14, w - 24);
    ctx.restore();
  }

  dateSpan() {
    let first = '';
    let last = '';
    for (const { created } of this.graph.nodes) {
      if (typeof created !== 'string' || created.length < 4) continue;
      const year = created.slice(0, 4);
      if (!first || year < first) first = year;
      if (year > last) last = year;
    }
    if (!first) return null;
    return first === last ? `Chronicle ${first}` : `Chronicle ${first}–${last}`;
  }

  drawCompass() {
    const { ctx, width, height } = this;
    if (height < 390) return;
    ctx.save();
    ctx.translate(width - 72, height - 126);
    const tau = Math.PI * 2;
    ctx.lineWidth = 1;
    ctx.fillStyle = 'rgba(249, 235, 197, 0.76)';
    ctx.strokeStyle = rgba(INK, 0.73);
    ctx.beginPath();
    ctx.arc(0, 0, 38, 0, tau);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 30, 0, tau);
    ctx.stroke();
    for (let i = 0; i < 32; i++) {
      ctx.beginPath();
      ctx.moveTo(0, -37);
      ctx.lineTo(0, i % 4 === 0 ? -30 : -34);
      ctx.stroke();
      ctx.rotate(tau / 32);
    }
    for (let point = 0; point < 8; point++) {
      const length = point === 0 ? 34 : point % 2 ? 18 : 28;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(side * 4, -5);
        ctx.lineTo(0, -length);
        ctx.closePath();
        ctx.fillStyle = side < 0 ? '#fff1cb' : rgba(point ? INK : RUBRIC, 1);
        ctx.fill();
        ctx.stroke();
      }
      ctx.rotate(tau / 8);
    }
    ctx.beginPath();
    ctx.arc(0, 0, 4, 0, tau);
    ctx.fillStyle = rgba(RUBRIC, 1);
    ctx.fill();
    ctx.stroke();
    ctx.font = `bold 14px ${SERIF}`;
    ctx.textAlign = 'center';
    this.inkedText('N', 0, -42, RUBRIC);
    ctx.restore();
  }

  drawScale() {
    const { ctx, height, width } = this;
    if (width < 310) return;
    // One league is ten world units. Choose a readable 1/2/5 interval.
    const unit = this.scale() * 10;
    const power = 10 ** Math.floor(Math.log10(118 / unit));
    const leagues = [5, 2, 1].find((n) => n * power * unit <= 118) * power;
    const length = leagues * unit;
    ctx.save();
    ctx.translate(28, height - 32);
    ctx.fillStyle = '#fff1cb';
    ctx.fillRect(0, 0, length, 5);
    ctx.fillStyle = rgba(INK, 0.88);
    ctx.fillRect(0, 0, length / 4, 5);
    ctx.fillRect(length / 2, 0, length / 4, 5);
    ctx.strokeStyle = rgba(INK, 0.88);
    ctx.strokeRect(0, 0, length, 5);
    ctx.font = `italic 14px ${SERIF}`;
    this.inkedText(`${leagues} ${leagues === 1 ? 'league' : 'leagues'}`, 0, -7);
    ctx.restore();
  }
}

/** The emptiest well-inside spot in a country: label there, not on the seed,
 *  because Voronoi seeds bunch near the middle of the map while land spreads. */
function labelPoint(country) {
  const { polygon, places } = country;
  if (!polygon.length) return { x: 0, y: 0 };
  const centre = centroid(polygon);
  const reach = Math.max(26, edgeDistance(centre[0], centre[1], polygon) * 0.74);
  let best = { x: centre[0], y: centre[1], score: -Infinity };
  for (let step = 0; step < 24; step += 1) {
    const angle = step * GOLDEN;
    const radius = reach * Math.sqrt((step + 0.6) / 24);
    const x = centre[0] + Math.cos(angle) * radius;
    const y = centre[1] + Math.sin(angle) * radius;
    if (edgeDistance(x, y, polygon) < 20) continue;
    let clearance = 90;
    for (const place of places) {
      clearance = Math.min(clearance, Math.hypot(place.x - x, place.y - y));
    }
    if (clearance > best.score) best = { x, y, score: clearance };
  }
  return best;
}

function edgeDistance(px, py, polygon) {
  let best = Infinity;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    best = Math.min(best, segmentDistance(px, py, a[0], a[1], b[0], b[1]));
  }
  return best;
}

function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? clamp(((px - ax) * dx + (py - ay) * dy) / length, 0, 1) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function overlaps(a, b) {
  return !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
}
