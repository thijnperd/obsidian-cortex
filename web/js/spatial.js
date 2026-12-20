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

// Notes and particles share the same orbital plane, including during picking.
function rhoPoint(track, radius, angle, height) {
  const tilt = .24 * Math.sin(track * 2.4 + .4);
  const x = radius * Math.cos(angle);
  const z = radius * Math.sin(angle);
  return [x, z * Math.sin(tilt) + height, z * Math.cos(tilt)];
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
    if (mode === 'orbits' || mode === 'rho') ids.sort((a, b) => nodes[a].id < nodes[b].id ? -1 : 1);
    const rhoRadius = groups.size <= 1 ? .66 : .34 + .64 * j / (groups.size - 1);
    ids.forEach((i, k) => {
      const key = nodes[i].id;
      if (mode === 'orbits') {
        const a = offset + TAU * k / ids.length;
        const y = ids.length > 40 ? (hash(key) - .5) * .075 : 0;
        out.set([radius * Math.cos(a), y, radius * Math.sin(a)], 3 * i);
      } else if (mode === 'rho') {
        // Rho Network: one orbital ring per folder, evenly spaced notes,
        // a small deterministic jitter so the rings read as a system, not a rail.
        const a = offset + TAU * k / ids.length;
        const r = Math.min(.995, rhoRadius + (hash(key + '~') - .5) * .06);
        const y = (hash(key + '?') - .5) * .06;
        out.set(rhoPoint(j, r, a, y), 3 * i);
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
  const look = String(mode).startsWith('universe:') ? String(mode).slice('universe:'.length) : mode;
  let seed = 12133;
  function sample() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const budget = look === 'brain' ? 76000
    : look === 'orbits' ? 65000
      : look === 'rho' ? 52000
        : look === 'quasar' ? 122000 : 116000;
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
  if (look === 'brain') {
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
  } else if (look === 'orbits') {
    // Limit track decoration even when the vault has thousands of folders.
    const tracks = Math.min(folders.length, 64);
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
  } else if (look === 'rho') {
    // Rho Network: monochrome digital ring system. Each folder is a thin
    // silver orbit built from a crisp core strand and a wider dust strand,
    // with regular tick beads and a central wireframe globe drawn by RHO_FS.
    const white = [1, 1, 1], silver = [.88, .92, .98], steel = [.60, .66, .76], ash = [.4, .45, .54];
    const tracks = Math.min(folders.length, 64);
    // Outer halo: sparse digital dust filling the space between the rings.
    for (let i = 0; i < 9000; i++) {
      const r = .12 + sample() ** .8 * .99;
      const a = sample() * TAU;
      const y = (sample() + sample() + sample() - 1.5) * (.012 + .035 * r);
      const bright = sample() ** 5;
      put(r * Math.cos(a), y, r * Math.sin(a), i % 3 ? steel : silver,
        .5 + bright * 1.05, (.05 + bright * .44) * (1 - r / 1.28));
    }
    // A broad, sparse volume of distant stars gives the camera parallax.
    for (let i = 0; i < 3000; i++) {
      const r = 1.4 + sample() * 2.8;
      const a = sample() * TAU;
      const h = sample() * 2 - 1;
      const plane = r * Math.sqrt(1 - h * h);
      const bright = sample() ** 7;
      put(plane * Math.cos(a), r * h, plane * Math.sin(a), silver,
        .8 + bright * 2.4, .14 + bright * .6);
    }
    for (let track = 0; track < tracks; track++) {
      const j = Math.floor(track * folders.length / tracks);
      const radius = folders.length <= 1 ? .66 : .34 + .64 * j / (folders.length - 1);
      const tone = j % 3 === 0 ? white : j % 3 === 1 ? silver : steel;
      const steps = Math.floor(32000 / tracks);
      const phase = sample() * TAU;
      const tickEvery = Math.max(5, Math.round(steps / 36));
      for (let i = 0; i < steps; i++) {
        const a = phase + TAU * i / steps;
        const core = i % 3 !== 0;
        const r = radius + (core ? (sample() - .5) * .011 : (sample() - .5) * .05);
        const y = (sample() - .5) * (core ? .008 : .02);
        const bead = i % tickEvery === 0;
        const tick = i % tickEvery === 1 && j % 2 === 0;
        put(...rhoPoint(j, r, a, y),
          bead ? white : tick ? ash : tone,
          bead ? 2.1 + sample() : tick ? 3.2 : core ? .68 + sample() * .55 : 6 + sample() * 10,
          bead ? .95 : tick ? .34 : (core ? .38 + sample() * .28 : .014 + sample() * .023));
      }
    }
    // Inner data dust: tight beaded bands just outside the wireframe globe.
    for (let i = 0; i < 8000; i++) {
      const band = i % 3;
      const baseR = band === 0 ? .118 : band === 1 ? .168 : .232;
      const r = baseR + (sample() - .5) * (band === 2 ? .026 : .012);
      const a = sample() * TAU;
      const y = (sample() - .5) * .007;
      const bright = sample() ** 3;
      put(r * Math.cos(a), y, r * Math.sin(a), band === 2 ? steel : silver,
        .5 + bright * .85, (band === 2 ? .13 : .22) + bright * .42);
    }
  } else if (look === 'quasar') {
    // Quasar: a cool blue-white accretion disc, a hot white core and twin
    // particle jets along the disc normal. The hard core and jets themselves
    // are drawn by DISK_FS; these particles add the surrounding atmosphere.
    const white = [.88, .94, 1], cyan = [.4, .68, 1], blue = [.25, .48, 1];
    for (let i = 0; i < 100000; i++) {
      const r = .075 + sample() ** 1.2 * 1.12;
      const spread = (sample() + sample() + sample() - 1.5) * (.22 + .25 * r);
      const angle = (i % 4) * Math.PI / 2 - .45 + spread + .074 * Math.sin(r * 24 + i % 4)
        + (i % 6 === 0 ? sample() * 2.1 : 0);
      const [x, y, z] = galaxyPoint(r, angle, (sample() + sample() - 1) * (.027 + .072 * r));
      const fall = (1 - r / 1.26) ** .7;
      const tint = r < .3 && sample() > r * 3 ? white : i % 2 ? cyan : blue;
      const bright = sample() ** 6;
      put(x, y, z, tint, .58 + bright * 1.45, (.12 + .8 * bright) * fall);
      if (i % 11 === 0) put(x, y, z, tint, 9 + sample() * 38, .032 * fall);
      if (i % 263 === 0) put(x, y, z, white, 3.9, .92);
    }
    for (let i = 0; i < 2400; i++) {
      const r = .012 + .115 * sample() ** 2.1;
      const a = sample() * TAU;
      const y = (sample() - .5) * .028;
      const bright = sample() ** 3;
      put(r * Math.cos(a), y, r * Math.sin(a), i % 3 ? white : cyan,
        .72 + bright * 2.1, .34 + bright * .8);
      if (i % 19 === 0) put(r * Math.cos(a), y, r * Math.sin(a), cyan, 10 + sample() * 26, .08);
    }
    for (let i = 0; i < 9000; i++) {
      const dir = i % 2 ? 1 : -1;
      const u = sample();
      const y = dir * (0.035 + u ** 1.35 * 1.06);
      const reach = (1 - u) ** 1.3;
      const radius = (0.004 + reach * 0.038) * Math.sqrt(sample());
      const a = sample() * TAU;
      const bright = .3 + sample() * .6;
      const tint = i % 4 === 0 ? cyan : white;
      put(Math.cos(a) * radius, y, Math.sin(a) * radius, tint,
        .58 + sample() * 1.05, bright * (.9 - u * .35));
      if (i % 61 === 0) put(Math.cos(a) * radius, y, Math.sin(a) * radius, cyan, 5 + sample() * 11, .06);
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
