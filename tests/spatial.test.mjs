import test from 'node:test';
import assert from 'node:assert/strict';
import { buildParticles, spatialLayout, orbitRadius, galaxyPoint } from '../web/js/spatial.js';
import { buildAppearValues } from '../web/js/morph.js';

const nodes = Array.from({ length: 240 }, (_, i) => ({
  id: 'Folder ' + (i % 7) + '/Note ' + i, folder: 'Folder ' + (i % 7), created: '2026-01-02'
}));

test('orbital tracks group notes by folder and position them reproducibly', () => {
  const pos = spatialLayout(nodes, 'orbits');
  assert.deepEqual(spatialLayout(nodes, 'orbits'), pos);
  const radii = new Set();
  for (let i = 0; i < nodes.length; i++) {
    const radius = Math.hypot(pos[i * 3], pos[i * 3 + 2]);
    assert.ok(Math.abs(radius - orbitRadius(i % 7, 7)) < 1e-6);
    radii.add(radius.toFixed(5));
  }
  assert.equal(radii.size, 7);
  assert.deepEqual(spatialLayout([], 'orbits'), new Float32Array());
});

test('galaxy placement keeps every note outside the accretion disk and visible at full reveal', () => {
  const pos = spatialLayout(nodes, 'universe');
  assert.deepEqual(spatialLayout(nodes.slice().reverse(), 'universe').slice(-3), pos.slice(0, 3));
  assert.ok(buildAppearValues(nodes).every(t => t <= 0.95));
  assert.ok(galaxyPoint(.6, 1, 0).every(Number.isFinite));
  for (let i = 0; i < nodes.length; i++) {
    const r = Math.hypot(pos[3*i], pos[3*i+2]);
    assert.ok(r > .23 && r < 1.21);
  }
});

test('Rho orbits have reproducible depth, bounded particle counts and stable note IDs', () => {
  const pos = spatialLayout(nodes, 'rho');
  const reversed = spatialLayout([...nodes].reverse(), 'rho');
  assert.ok(pos.some((value, i) => i % 3 === 1 && Math.abs(value) > .14));
  for (let i = 0; i < nodes.length; i++) {
    const j = nodes.length - i - 1;
    assert.deepEqual(pos.slice(i * 3, i * 3 + 3), reversed.slice(j * 3, j * 3 + 3));
  }
  const particles = () => buildParticles('universe:rho', [], [], Array(80), []);
  const data = particles();
  assert.ok(data.length <= 52000 * 8 && data.every(Number.isFinite));
  assert.deepEqual(particles(), data);
});
