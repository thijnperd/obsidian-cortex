import * as THREE from 'three';
import { BRAIN_MESH } from '../../web/js/brain-mesh.js';

export const BRAIN_SCALE = 44;

function decodeBase64Bytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface DecodedBrainMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array;
}

let cachedMesh: DecodedBrainMesh | null = null;

export function decodeBrainMesh(): DecodedBrainMesh {
  if (cachedMesh) return cachedMesh;

  const posBytes = decodeBase64Bytes(BRAIN_MESH.positions);
  const normBytes = decodeBase64Bytes(BRAIN_MESH.normals);
  const idxBytes = decodeBase64Bytes(BRAIN_MESH.indices);

  const rawPos = new Float32Array(posBytes.buffer, posBytes.byteOffset, Math.floor(posBytes.byteLength / 4));
  const positions = new Float32Array(rawPos.length);
  for (let i = 0; i < rawPos.length; i += 1) {
    positions[i] = (rawPos[i] ?? 0) * BRAIN_SCALE;
  }

  const normals = new Float32Array(
    normBytes.buffer.slice(normBytes.byteOffset, normBytes.byteOffset + normBytes.byteLength),
  );
  const indices = new Uint16Array(
    idxBytes.buffer.slice(idxBytes.byteOffset, idxBytes.byteOffset + idxBytes.byteLength),
  );

  cachedMesh = { positions, normals, indices };
  return cachedMesh;
}

export function buildBrainShellGeometry(): THREE.BufferGeometry {
  const { positions, normals, indices } = decodeBrainMesh();
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  geom.computeBoundingSphere();
  return geom;
}
