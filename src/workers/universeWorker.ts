import { ALL_FORMATIONS, buildUniverseGeometry } from '../graphics/universeLayouts';
import type { VaultEdge, VaultFolderInfo, VaultNoteSummary } from '../types/ipc';

interface WorkerRequest {
  notes: VaultNoteSummary[];
  edges: VaultEdge[];
  folders: VaultFolderInfo[];
  particleCount: number;
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const { notes, edges, folders, particleCount } = ev.data;
  const payload = buildUniverseGeometry(notes, edges, folders, particleCount);

  const transferables: Transferable[] = [
    payload.colors.buffer,
    payload.seeds.buffer,
    payload.elevations.buffer,
    payload.appear.buffer,
    payload.heroColors.buffer,
    payload.heroAppear.buffer,
    payload.routePairs.buffer,
    payload.folderHalos.buffer,
  ];

  for (const mode of ALL_FORMATIONS) {
    transferables.push(payload.positionsByMode[mode].buffer);
    transferables.push(payload.heroPositionsByMode[mode].buffer);
  }

  (self as unknown as { postMessage: (msg: unknown, transfer: Transferable[]) => void }).postMessage(
    payload,
    transferables,
  );
};
