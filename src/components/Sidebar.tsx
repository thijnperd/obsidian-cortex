import React from 'react';
import {
  Sparkles,
  Network,
  FileText,
  Bot,
  Mail,
  Calendar,
  SunMedium,
  Inbox,
  MessageSquare,
  Search,
  Pin,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import type { PrimaryView, VaultSnapshot } from '../types/ipc';

interface SidebarProps {
  activeView: PrimaryView;
  onSelectView: (view: PrimaryView) => void;
  snapshot: VaultSnapshot | null;
  selectedFolder: string | null;
  onSelectFolder: (folder: string | null) => void;
  onOpenNote: (noteId: string) => void;
  onOpenPalette: () => void;
  onOpenVaultDialog: () => void;
  onCreateNewNote: () => void;
  onToggleCustomize: () => void;
}

const PRIMARY_VIEWS: Array<{ id: PrimaryView; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'universe', label: 'Universe', icon: Sparkles },
  { id: 'brain', label: 'Brain', icon: Network },
  { id: 'notes', label: 'Notes', icon: FileText },
  { id: 'ai', label: 'AI', icon: Bot },
  { id: 'mail', label: 'Mail', icon: Mail },
  { id: 'calendar', label: 'Calendar', icon: Calendar },
  { id: 'today', label: 'Today', icon: SunMedium },
  { id: 'inbox', label: 'Inbox', icon: Inbox },
  { id: 'ask', label: 'Ask', icon: MessageSquare },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  snapshot,
  selectedFolder,
  onSelectFolder,
  onOpenNote,
  onOpenPalette,
  onOpenVaultDialog,
  onCreateNewNote,
  onToggleCustomize,
}) => {
  const pinnedNotes = (snapshot?.notes ?? []).filter((n) => snapshot?.pinnedIds.includes(n.id));

  return (
    <aside className="astro-sidebar" aria-label="Primary navigation">
      <div className="sidebar-brand">
        <div className="sidebar-brand-title">
          <span className="sidebar-brand-dot" />
          <span>Astrocortex</span>
        </div>
        <button
          type="button"
          className="sidebar-vault-pill"
          onClick={onOpenVaultDialog}
          title={snapshot ? `Vault: ${snapshot.vaultPath}` : 'Open Obsidian Vault'}
        >
          {snapshot?.vaultName ?? 'Open Vault'}
        </button>
      </div>

      <button type="button" className="sidebar-search-btn" onClick={onOpenPalette}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
          <Search size={13} />
          <span>Search</span>
        </span>
        <span className="kbd-chip">Ctrl+K</span>
      </button>

      <div className="sidebar-scroll">
        <div className="sidebar-section-label">Workspace</div>
        {PRIMARY_VIEWS.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${isActive ? 'is-active' : ''}`}
              onClick={() => onSelectView(item.id)}
            >
              <Icon size={15} />
              <span>{item.label}</span>
            </button>
          );
        })}

        {pinnedNotes.length > 0 && (
          <>
            <div className="sidebar-section-label">Pinned</div>
            {pinnedNotes.map((note) => (
              <button
                key={note.id}
                type="button"
                className="folder-item"
                onClick={() => onOpenNote(note.id)}
                title={note.id}
              >
                <span className="folder-left">
                  <Pin size={12} style={{ color: '#FBBF24', flexShrink: 0 }} />
                  <span className="folder-name">{note.title}</span>
                </span>
              </button>
            ))}
          </>
        )}

        <div className="sidebar-section-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Folders</span>
          {selectedFolder && (
            <button
              type="button"
              onClick={() => onSelectFolder(null)}
              style={{
                background: 'none',
                border: 'none',
                color: '#A1A1AA',
                fontSize: 10,
                cursor: 'pointer',
                padding: 0,
              }}
            >
              All
            </button>
          )}
        </div>

        {(snapshot?.folders ?? []).map((folder) => (
          <button
            key={folder.name}
            type="button"
            className={`folder-item ${selectedFolder === folder.name ? 'is-selected' : ''}`}
            onClick={() => {
              onSelectFolder(selectedFolder === folder.name ? null : folder.name);
              if (activeView !== 'universe' && activeView !== 'brain' && activeView !== 'notes') {
                onSelectView('notes');
              }
            }}
          >
            <span className="folder-left">
              <span className="folder-dot" style={{ background: folder.color, boxShadow: `0 0 8px ${folder.color}88` }} />
              <span className="folder-name">{folder.name}</span>
            </span>
            <span className="folder-count">{folder.count}</span>
          </button>
        ))}
      </div>

      <div className="sidebar-footer">
        <button type="button" className="btn-glass" style={{ flex: 1 }} onClick={onCreateNewNote}>
          <Plus size={13} />
          <span>New note</span>
        </button>
        <button type="button" className="btn-glass" onClick={onToggleCustomize} title="Customize">
          <SlidersHorizontal size={13} />
          <span>Customize</span>
        </button>
      </div>
    </aside>
  );
};
