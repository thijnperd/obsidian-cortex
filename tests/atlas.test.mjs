import test from 'node:test';
import assert from 'node:assert/strict';
import { Atlas } from '../web/js/atlas.js';
import { bakeRelief } from '../web/js/atlas-relief.js';

function map() {
  const atlas = Object.create(Atlas.prototype);
  Object.assign(atlas, {
    width: 900, height: 600, hidden: new Set(), disabledBiomes: new Set(),
    selection: new Set(), showRoads: true, showRoutes: true, showBiomes: true,
    position: new Map(), worldDirty: false, dirty: false,
    view: { x: 30, y: -50, k: 1 },
  });
  return atlas;
}

test('reapplying Atlas preferences keeps cached layers and detects in-place folder changes', () => {
  const a = map();
  let layouts = 0;
  a.layoutRoads = () => { layouts++; };
  const hidden = new Set();
  a.setHidden(hidden);
  a.setRoads(true);
  a.setRoutes(true);
  a.setBiomes(true);
  a.setDisabledBiomes([]);
  a.setSelection([]);
  assert.equal(layouts, 0);
  assert.equal(a.worldDirty || a.dirty, false);
  hidden.add('Drafts');
  a.setHidden(hidden);
  a.setHidden(hidden);
  assert.equal(layouts, 1);
  assert.ok(a.worldDirty);
  hidden.clear();
  a.setHidden(hidden);
  assert.equal(layouts, 2);
});

test('indexed picking matches closest visible note across pan, zoom and grid boundaries', () => {
  const a = map();
  a.places = Array.from({ length: 720 }, (_, index) => ({
    index, x: (index * 71) % 991, y: (index * 19) % 973, r: 1 + index % 7,
    folder: index % 3 ? 'Notes' : 'Drafts',
  }));
  a.hidden.add('Drafts');
  a.indexPlaces();
  for (const zoom of [0.65, 1, 2.4, 6]) {
    a.view.k = zoom;
    for (let i = 0; i < 160; i++) {
      const px = i * 57 % 900;
      const py = i * 41 % 600;
      let expected = null;
      let distance = Infinity;
      for (const p of a.places) {
        if (a.hidden.has(p.folder)) continue;
        const [x, y] = a.toScreen(p.x, p.y);
        const d = Math.hypot(x - px, y - py);
        if (d < distance && d < 9 + p.r) {
          expected = p;
          distance = d;
        }
      }
      assert.equal(a.pick(px, py), expected);
    }
  }
});

test('zoom accumulates around the pointer, settles, respects reduced motion and resets', () => {
  const a = map();
  a.draw = () => {};
  const anchor = a.toWorld(120, 74);
  a.zoom(2, 120, 74);
  a.zoom(1.5, 120, 74);
  for (let i = 1; i < 80; i++) {
    a.tick(16 * i);
    const [x, y] = a.toScreen(...anchor);
    assert.ok(Math.hypot(x - 120, y - 74) < 1e-6);
  }
  assert.ok(Math.abs(a.view.k - 3) < 1e-10);
  assert.equal(a.dirty, false);
  a.zoom(2);
  a.reset();
  a.tick(2000);
  assert.deepEqual(a.view, { x: 0, y: 0, k: 1 });
  a.reduced = true;
  a.zoom(10);
  assert.equal(a.view.k, 6);
});

test('a lopsided vault keeps every note and has repeatable terrain inputs', (t) => {
  const original = globalThis.Path2D;
  t.after(() => { globalThis.Path2D = original; });
  globalThis.Path2D = class {
    moveTo() {}
    lineTo() {}
    quadraticCurveTo() {}
    closePath() {}
  };
  const folders = [16, 21, 244, 8, 19, 8, 16].map((count, i) => ({ name: String(i), count }));
  const nodes = folders.flatMap(({ name, count }) => Array.from({ length: count }, () => ({ folder: name })));
  const build = () => {
    const a = map();
    a.buildTerrain = () => {};
    a.layoutRoads = () => {};
    a.setGraph({ nodes, edges: [], meta: { folders } });
    assert.equal(a.position.size, nodes.length);
    assert.ok(a.places.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)));
    return a.places.map(({ x, y }) => [x, y]);
  };
  assert.deepEqual(build(), build());
});

test('pinching anchors the map to both fingers and never opens a note on release', () => {
  const a = map();
  const events = {};
  a.canvas = {
    addEventListener: (key, fn) => { events[key] = fn; },
    focus() {}, setPointerCapture() {}, style: {},
    getBoundingClientRect: () => ({ left: 40, top: 50 }),
  };
  a.handlers = { onBackground: () => assert.fail('tap after pinch') };
  a.hover = null;
  a.bind();
  const finger = (pointerId, clientX) => ({ pointerId, button: 0, clientX, clientY: 210 });
  const point = a.toWorld(160, 160);
  events.pointerdown(finger(1, 150));
  events.pointerdown(finger(2, 250));
  events.pointermove(finger(2, 350));
  assert.equal(a.view.k, 2);
  assert.deepEqual(a.toScreen(...point).map(Math.round), [210, 160]);
  events.pointerup(finger(2, 350));
  events.pointermove(finger(1, 170));
  events.pointerup(finger(1, 170));
  assert.deepEqual(a.toScreen(...point).map(Math.round), [230, 160]);
});

test('missing or lost WebGL contexts select the Canvas relief path', () => {
  for (const context of [null, { isContextLost: () => true }]) {
    assert.equal(bakeRelief({ getContext: () => context }, new Float32Array(4), 2), null);
  }
});
