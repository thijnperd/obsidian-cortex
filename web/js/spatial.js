// The same coordinates drive GPU positions, picking, folder labels and local framing.
const TAU = Math.PI * 2;

function hash(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

export function orbitRadius(index, count) {
  return count === 1 ? .79 : .41 + .74 * index / (count - 1);
}

export function galaxyPoint(radius, phase, height) {
  const angle = phase + 4.12 * radius;
  return [Math.cos(angle) * radius, height, Math.sin(angle) * radius];
}

export function spatialLayout(nodes, mode) {
  const out = new Float32Array(nodes.length * 3);
  const groups = new Map();
  nodes.forEach((node, i) => {
    if (!groups.has(node.folder)) groups.set(node.folder, []);
    groups.get(node.folder).push(i);
  });
  [...groups.keys()].sort().forEach((folder, j) => {
    const ids = groups.get(folder);
    const offset = TAU * hash(folder);
    const radius = orbitRadius(j, groups.size);
    // Keep siblings separated on crowded tracks, with a stable angular origin.
    if (mode === 'orbits') ids.sort((a, b) => nodes[a].id < nodes[b].id ? -1 : 1);
    ids.forEach((i, k) => {
      const key = nodes[i].id;
      if (mode === 'orbits') {
        const a = offset + TAU * k / ids.length;
        const y = ids.length > 40 ? (hash(key) - .5) * .075 : 0;
        out.set([radius * Math.cos(a), y, radius * Math.sin(a)], 3 * i);
      } else {
        const r = .29 + .79 * hash(key);
        const phase = j % 4 * Math.PI / 2 - .45 + .43 * (hash(key + '#') - .5);
        out.set(galaxyPoint(r, phase, (hash(key + '!') - .5) * .15), 3 * i);
      }
    });
  });
  return out;
}

// Fixed seed, fixed budgets. Built once per view, never per frame or note.
export function buildParticles(mode, vertices, faces, folders, palette) {
  let seed = 12133;
  function sample() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const budget = mode === 'brain' ? 76000 : mode === 'orbits' ? 65000 : 116000;
  const data = new Float32Array(budget * 8);
  let cursor = 0;
  function put(x, y, z, color, size, light) {
    data[cursor++] = x;
    data[cursor++] = y;
    data[cursor++] = z;
    data[cursor++] = color[0] * light;
    data[cursor++] = color[1] * light;
    data[cursor++] = color[2] * light;
    data[cursor++] = size;
    data[cursor++] = size > 5 ? 1 : 0;
  }
  if (mode === 'brain') {
    // Uniform barycentric samples over the actual folds of the cortical mesh.
    const blue = [.41, .85, 1], violet = [.61, .64, 1];
    for (let i = 0; i < 74500; i++) {
      const f = (i * 3) % faces.length;
      const a = 3 * faces[f], b = 3 * faces[f+1], c = 3 * faces[f+2];
      let u = sample(), v = sample();
      if (u + v > 1) { u = 1-u; v = 1-v; }
      const w = 1 - u - v;
      const x = vertices[a]*w + vertices[b]*u + vertices[c]*v;
      const y = vertices[a+1]*w + vertices[b+1]*u + vertices[c+1]*v;
      const z = vertices[a+2]*w + vertices[b+2]*u + vertices[c+2]*v;
      put(x, y, z, z > .14 ? blue : violet, .66 + sample()**4 * 1.12, .16 + sample() * .46);
      if (i % 173 === 0) {
        const tint = palette[y < -.1 ? 3 : z > .27 ? 0 : z < -.24 ? 2 : 1];
        put(x,y,z,tint,2.7,.76);
        put(x,y,z,tint,24,.2);
      }
    }
  } else if (mode === 'orbits') {
    // Limit track decoration even when the vault has thousands of folders.
    const tracks = Math.min(folders.length, 32);
    for (let j = 0; j < tracks; j++) {
      const radius = orbitRadius(j, folders.length);
      const color = palette[folders[j].color % palette.length];
      const steps = Math.floor(20000 / tracks);
      for (let i = 0; i < steps; i++) {
        const a = TAU * i / steps;
        put(radius*Math.cos(a), 0, radius*Math.sin(a), color, 1.45, Math.min(.86, 1460 / steps));
      }
    }
    const gold = [1,.79,.54], dust = [.76,.78,.9];
    for (let i = 0; i < 44000; i++) {
      const ring = i < 37000;
      const r = ring ? .23 + .117 * sample() : .778 + (sample()+sample()-1)*.059;
      if (r > .307 && r < .321) continue;
      const a = sample() * TAU;
      const b = .33 + .24*Math.sin(r*510) + .15*Math.sin(r*1311);
      put(r*Math.cos(a), (sample()-.5)*(ring?.005:.043), r*Math.sin(a), ring ? gold : dust,
        ring ? 1.37 : .6 + sample()**5 * 1.85, ring ? b*(r>.33?.34:1) : .24+sample()*.42);
    }
  } else {
    const lilac = [.71,.48,1], cyan = [.27,.68,1], amber = [1,.52,.21];
    for (let i = 0; i < 100000; i++) {
      const r = .075 + sample()**1.2 * 1.12;
      const spread = (sample() + sample() + sample() - 1.5) * (.22 + .25*r);
      const angle = (i%4)*Math.PI/2 - .45 + spread + .074*Math.sin(r*24+i%4)
        + (i%6 === 0 ? sample()*2.1 : 0);
      const [x,y,z] = galaxyPoint(r, angle, (sample()+sample()-1)*(.027+.072*r));
      const fall = (1-r/1.26)**.7;
      const tint = r < .31 && sample() > r*3 ? amber : i%2 ? lilac : cyan;
      const bright = sample()**7;
      put(x,y,z,tint,.58+bright*1.41,(.11+.77*bright)*fall);
      if (i%11 === 0) put(x,y,z,tint,9+sample()*36,.027*fall);
      if (i%267 === 0) put(x,y,z,tint,3.7,.88);
    }
    for (let i = 0; i < 6000; i++) {
      const r = .088 + .26*sample()**2, a = TAU*sample();
      put(r*Math.cos(a), (sample()-.5)*.022, r*Math.sin(a), amber, .6+sample()*1.4, .32*(1-r/.36));
    }
  }
  return data.subarray(0, cursor);
}
