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

export const PRIMARY_VIEWS: Array<{
  id: PrimaryView;
  label: string;
  shortcut: string;
  icon: React.ComponentType<{ size?: number }>;
}> = [
  { id: 'universe', label: 'Universe', shortcut: '1', icon: Sparkles },
  { id: 'brain', label: 'Brain', shortcut: '2', icon: Network },
  { id: 'notes', label: 'Notes', shortcut: '3', icon: FileText },
  { id: 'ai', label: 'AI', shortcut: '4', icon: Bot },
  { id: 'mail', label: 'Mail', shortcut: '5', icon: Mail },
  { id: 'calendar', label: 'Calendar', shortcut: '6', icon: Calendar },
  { id: 'today', label: 'Today', shortcut: '7', icon: SunMedium },
  { id: 'inbox', label: 'Inbox', shortcut: '8', icon: Inbox },
  { id: 'ask', label: 'Ask', shortcut: '9', icon: MessageSquare },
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
          <span className="sidebar-brand-dot" aria-hidden="true" />
          <span>Astrocortex</span>
        </div>
        <button
          type="button"
          className="sidebar-vault-pill"
          onClick={onOpenVaultDialog}
          title={snapshot ? `Vault: ${snapshot.vaultPath}` : 'Open Obsidian Vault'}
          aria-label={snapshot ? `Switch vault (${snapshot.vaultName})` : 'Open Obsidian Vault'}
        >
          {snapshot?.vaultName ?? 'Open Vault'}
        </button>
      </div>

      <button type="button" className="sidebar-search-btn" onClick={onOpenPalette} aria-label="Search vault or run command">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Search size={13} aria-hidden="true" />
          <span>Search</span>
        </span>
        <span className="kbd-chip">Ctrl+K</span>
      </button>

      <div className="sidebar-scroll">
        <div className="sidebar-section-label">Workspace</div>
        <nav aria-label="Views">
          {PRIMARY_VIEWS.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${isActive ? 'is-active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectView(item.id)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
                  <Icon size={15} aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                <span
                  className="mono"
                  style={{
                    fontSize: 10,
                    opacity: isActive ? 0.6 : 0.4,
                  }}
                >
                  {item.shortcut}
                </span>
              </button>
            );
          })}
        </nav>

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
                  <Pin size={12} style={{ color: 'var(--accent-gold)', flexShrink: 0 }} aria-hidden="true" />
                  <span className="folder-name">{note.title}</span>
                </span>
              </button>
            ))}
          </>
        )}

        <div
          className="sidebar-section-label"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        >
          <span>Folders</span>
          {selectedFolder && (
            <button
              type="button"
              onClick={() => onSelectFolder(null)}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-secondary)',
                fontSize: 11,
                cursor: 'pointer',
                padding: '0 4px',
              }}
            >
              Show all
            </button>
          )}
        </div>

        {(snapshot?.folders ?? []).map((folder) => {
          const isSelected = selectedFolder === folder.name;
          return (
            <button
              key={folder.name}
              type="button"
              className={`folder-item ${isSelected ? 'is-selected' : ''}`}
              aria-pressed={isSelected}
              onClick={() => {
                onSelectFolder(isSelected ? null : folder.name);
                if (activeView !== 'universe' && activeView !== 'brain' && activeView !== 'notes') {
                  onSelectView('notes');
                }
              }}
            >
              <span className="folder-left">
                <span
                  className="folder-dot"
                  aria-hidden="true"
                  style={{ background: folder.color }}
                />
                <span className="folder-name">{folder.name}</span>
              </span>
              <span className="folder-count">{folder.count}</span>
            </button>
          );
        })}
      </div>

      <div className="sidebar-footer">
        <button type="button" className="btn-glass" style={{ flex: 1 }} onClick={onCreateNewNote}>
          <Plus size={13} aria-hidden="true" />
          <span>New note</span>
        </button>
        <button type="button" className="btn-glass" onClick={onToggleCustomize} aria-label="Customize workspace">
          <SlidersHorizontal size={13} aria-hidden="true" />
          <span>Customize</span>
        </button>
      </div>
    </aside>
  );
};
