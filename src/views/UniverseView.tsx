import React from 'react';
import type { UniverseSettings, VaultSnapshot } from '../types/ipc';
import { SpatialWorkspaceView } from './SpatialWorkspaceView';

interface UniverseViewProps {
  snapshot: VaultSnapshot | null;
  settings: UniverseSettings;
  selectedFolder: string | null;
  onSelectShapeMode: (mode: UniverseSettings['shapeMode']) => void;
  onOpenNote: (noteId: string) => void;
}

export const UniverseView: React.FC<UniverseViewProps> = ({
  snapshot,
  settings,
  selectedFolder,
  onSelectShapeMode,
  onOpenNote,
}) => (
  <SpatialWorkspaceView
    mode="universe"
    snapshot={snapshot}
    settings={settings}
    selectedFolder={selectedFolder}
    onSelectFolder={() => {}}
    onUpdateUniverse={(patch) => {
      if (patch.shapeMode) onSelectShapeMode(patch.shapeMode);
    }}
    onOpenNote={onOpenNote}
  />
);
