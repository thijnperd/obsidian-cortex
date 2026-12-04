import React, { useState } from 'react';
import { X } from 'lucide-react';
import type {
  AIProviderMode,
  AppSettings,
  BrainRenderStyle,
  StarStyle,
  UniverseShapeMode,
  UniverseSettings,
  VaultSnapshot,
} from '../types/ipc';
import { OptionalDownloadsPanel } from './OptionalDownloadsPanel';

interface CustomizeDrawerProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  snapshot: VaultSnapshot | null;
  onOpenVaultDialog: () => void;
  onSeedDemo: () => void;
}

export const SHAPE_MODES: Array<{ id: UniverseShapeMode; label: string; subtitle: string }> = [
  { id: 'galaxy', label: 'Galaxy', subtitle: 'Classic folder nebula clusters' },
  { id: 'planet', label: 'Planet', subtitle: 'Orbital sphere & flight routes' },
  { id: 'time-spiral', label: 'Time Spiral', subtitle: 'Chronological vortex funnel' },
  { id: 'writing-city', label: 'Writing City', subtitle: '3D density skyline towers' },
  { id: 'tree', label: 'Tree', subtitle: 'Organic branching canopy' },
  { id: 'mountains', label: 'Mountains', subtitle: 'Topographic ridge terrain' },
  { id: 'orbits', label: 'Orbits', subtitle: 'Concentric planetary rings' },
  { id: 'morning-star', label: 'Morning Star', subtitle: 'Spiky radial star-burst' },
  { id: 'network-ring', label: 'Network Ring', subtitle: 'Interconnected torus loop' },
  { id: 'celtic', label: 'Celtic', subtitle: 'Symmetrical braided knot' },
  { id: 'near-rings', label: 'Near Rings', subtitle: 'Close-set luminous arcs' },
];

type DrawerTab = 'view' | 'notes' | 'ai' | 'general';

export const CustomizeDrawer: React.FC<CustomizeDrawerProps> = ({
  open,
  onClose,
  settings,
  onUpdateSettings,
  snapshot,
  onOpenVaultDialog,
  onSeedDemo,
}) => {
  const [tab, setTab] = useState<DrawerTab>('view');
  const [reindexMsg, setReindexMsg] = useState('');

  if (!open) return null;

  const updateUniverse = (patch: Partial<UniverseSettings>) => {
    void onUpdateSettings({
      universe: {
        ...settings.universe,
        ...patch,
      },
    });
  };

  return (
    <aside className="customize-drawer" aria-label="Customize workspace">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 16px',
          borderBottom: '1px solid var(--glass-border)',
        }}
      >
        <span style={{ fontWeight: 600, fontSize: 13.5 }}>Customize</span>
        <button
          type="button"
          className="btn-icon"
          style={{ width: 26, height: 26 }}
          onClick={onClose}
          aria-label="Close customize drawer"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      <div
        role="tablist"
        aria-label="Customize sections"
        style={{
          display: 'flex',
          gap: 4,
          padding: '10px 14px',
          borderBottom: '1px solid var(--glass-border)',
        }}
      >
        {(['view', 'notes', 'ai', 'general'] as DrawerTab[]).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className={`pill-tab ${tab === t ? 'is-active' : ''}`}
            style={{ textTransform: 'capitalize', flex: 1 }}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {tab === 'view' && (
          <>
            <div>
              <div className="sidebar-section-label" style={{ padding: '0 0 8px' }}>
                Universe Shape Modes
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {SHAPE_MODES.map((m) => {
                  const active = settings.universe.shapeMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateUniverse({ shapeMode: m.id })}
                      style={{
                        padding: '9px 10px',
                        borderRadius: 'var(--radius-md)',
                        border: active ? '1px solid #FFFFFF' : '1px solid var(--glass-border)',
                        background: active ? '#FFFFFF' : 'rgba(255,255,255,0.03)',
                        color: active ? '#09090B' : 'var(--text-primary)',
                        textAlign: 'left',
                        cursor: 'pointer',
                        transition: 'background 140ms ease, border-color 140ms ease, scale 120ms ease',
                      }}
                    >
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>{m.label}</div>
                      <div style={{ fontSize: 10.5, opacity: active ? 0.72 : 0.65 }}>{m.subtitle}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="glass-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Star Look</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {(
                    [
                      { id: 'glow', label: 'Glow' },
                      { id: 'anime', label: 'Anime impact' },
                      { id: 'dots', label: 'Dots' },
                    ] as Array<{ id: StarStyle; label: string }>
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      className={`pill-tab ${settings.universe.starStyle === st.id ? 'is-active' : ''}`}
                      style={{ flex: 1, fontSize: 11.5, border: '1px solid var(--glass-border)' }}
                      onClick={() => updateUniverse({ starStyle: st.id })}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Brain Representation</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {(
                    [
                      { id: 'shell', label: 'Cortical shell' },
                      { id: 'notes', label: 'Notes form brain' },
                      { id: 'force', label: 'Force graph' },
                    ] as Array<{ id: BrainRenderStyle; label: string }>
                  ).map((br) => (
                    <button
                      key={br.id}
                      type="button"
                      className={`pill-tab ${settings.universe.brainStyle === br.id ? 'is-active' : ''}`}
                      style={{ flex: 1, fontSize: 11, padding: '5px 6px', border: '1px solid var(--glass-border)' }}
                      onClick={() => updateUniverse({ brainStyle: br.id })}
                    >
                      {br.label}
                    </button>
                  ))}
                </div>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, cursor: 'pointer' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Deep-space nebula backdrop</span>
                <input
                  type="checkbox"
                  checked={settings.universe.showNebula}
                  onChange={(e) => updateUniverse({ showNebula: e.target.checked })}
                />
              </label>
            </div>

            <div className="glass-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <SliderRow
                label="Movements"
                value={settings.universe.movements}
                min={0}
                max={1.5}
                step={0.05}
                onChange={(v) => updateUniverse({ movements: v })}
              />
              <SliderRow
                label="Mountains"
                value={settings.universe.mountains}
                min={0}
                max={1.6}
                step={0.05}
                onChange={(v) => updateUniverse({ mountains: v })}
              />
              <SliderRow
                label="Route opacity"
                value={settings.universe.routeOpacity}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => updateUniverse({ routeOpacity: v })}
              />
              <SliderRow
                label="Route height"
                value={settings.universe.routeHeight}
                min={0.05}
                max={1.2}
                step={0.05}
                onChange={(v) => updateUniverse({ routeHeight: v })}
              />
              <SliderRow
                label="Particle size"
                value={settings.universe.particleSize}
                min={0.4}
                max={2.4}
                step={0.05}
                onChange={(v) => updateUniverse({ particleSize: v })}
              />
              <SliderRow
                label="Bloom intensity"
                value={settings.universe.bloomIntensity}
                min={0}
                max={2}
                step={0.05}
                onChange={(v) => updateUniverse({ bloomIntensity: v })}
              />
            </div>
          </>
        )}

        {tab === 'notes' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="glass-card" style={{ padding: 14 }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>Active Vault</div>
              <div style={{ fontWeight: 600, fontSize: 14, marginTop: 4 }}>{snapshot?.vaultName ?? 'None'}</div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4, wordBreak: 'break-all' }}>
                {snapshot?.vaultPath ?? ''}
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button type="button" className="btn-pill-white" style={{ flex: 1 }} onClick={onOpenVaultDialog}>
                  Switch Vault…
                </button>
                <button type="button" className="btn-glass" onClick={onSeedDemo}>
                  Demo Vault
                </button>
              </div>
            </div>

            <div className="glass-card" style={{ padding: 14 }}>
              <div style={{ fontWeight: 600, fontSize: 12.5 }}>SQLite FTS5 + Vector Index</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
                sqlite-vec extension: {snapshot?.hasSqliteVec ? 'Active (vec0)' : 'Float32 Cosine Fallback'}
              </div>
              <button
                type="button"
                className="btn-glass"
                style={{ marginTop: 12, width: '100%' }}
                onClick={() => {
                  setReindexMsg('Indexing embeddings…');
                  void window.cortex.search.reindexEmbeddings().then((r) => setReindexMsg(r.message));
                }}
              >
                Build Vector Embeddings (Optional Ollama)
              </button>
              {reindexMsg && (
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 8 }}>
                  {reindexMsg}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'ai' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="glass-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label htmlFor="ai-provider-select" style={{ fontSize: 12, fontWeight: 600 }}>
                AI Provider
              </label>
              <select
                id="ai-provider-select"
                className="input-dark"
                value={settings.aiProvider}
                onChange={(e) => void onUpdateSettings({ aiProvider: e.target.value as AIProviderMode })}
              >
                <option value="local-router">Zero-Download Local Tool Router (Free Default)</option>
                <option value="ollama">Local Ollama (Requires Optional Download)</option>
                <option value="anthropic">Anthropic Claude (Optional BYOK)</option>
                <option value="openai">OpenAI (Optional BYOK)</option>
                <option value="openrouter">OpenRouter (Optional BYOK)</option>
              </select>

              <label htmlFor="ai-model-input" style={{ fontSize: 12, fontWeight: 600, marginTop: 4 }}>
                Model
              </label>
              <input
                id="ai-model-input"
                className="input-dark"
                value={settings.aiModel}
                onChange={(e) => void onUpdateSettings({ aiModel: e.target.value })}
              />

              {settings.aiProvider === 'ollama' && (
                <>
                  <label htmlFor="ollama-url-input" style={{ fontSize: 12, fontWeight: 600 }}>
                    Ollama Endpoint
                  </label>
                  <input
                    id="ollama-url-input"
                    className="input-dark"
                    value={settings.ollamaUrl}
                    onChange={(e) => void onUpdateSettings({ ollamaUrl: e.target.value })}
                  />
                </>
              )}

              {settings.aiProvider === 'anthropic' && (
                <>
                  <label htmlFor="anthropic-key-input" style={{ fontSize: 12, fontWeight: 600 }}>
                    Anthropic API Key
                  </label>
                  <input
                    id="anthropic-key-input"
                    type="password"
                    className="input-dark"
                    value={settings.anthropicKey}
                    onChange={(e) => void onUpdateSettings({ anthropicKey: e.target.value })}
                    placeholder="sk-ant-..."
                  />
                </>
              )}

              {settings.aiProvider === 'openai' && (
                <>
                  <label htmlFor="openai-key-input" style={{ fontSize: 12, fontWeight: 600 }}>
                    OpenAI API Key
                  </label>
                  <input
                    id="openai-key-input"
                    type="password"
                    className="input-dark"
                    value={settings.openaiKey}
                    onChange={(e) => void onUpdateSettings({ openaiKey: e.target.value })}
                    placeholder="sk-..."
                  />
                </>
              )}

              {settings.aiProvider === 'openrouter' && (
                <>
                  <label htmlFor="openrouter-key-input" style={{ fontSize: 12, fontWeight: 600 }}>
                    OpenRouter API Key
                  </label>
                  <input
                    id="openrouter-key-input"
                    type="password"
                    className="input-dark"
                    value={settings.openrouterKey}
                    onChange={(e) => void onUpdateSettings({ openrouterKey: e.target.value })}
                    placeholder="sk-or-..."
                  />
                </>
              )}
            </div>

            <OptionalDownloadsPanel />
          </div>
        )}

        {tab === 'general' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="glass-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 600, fontSize: 12.5 }}>Keyboard Shortcuts</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Global Voice Capture</span>
                  <span className="kbd-chip">Ctrl+Shift+Space</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Search &amp; Commands</span>
                  <span className="kbd-chip">Ctrl+K</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Toggle Sidebar</span>
                  <span className="kbd-chip">Ctrl+B</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Switch Views</span>
                  <span className="kbd-chip">Alt+1…9</span>
                </div>
              </div>
            </div>

            <div className="glass-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label htmlFor="weather-city-input" style={{ fontWeight: 600, fontSize: 12.5 }}>
                Open-Meteo Weather Location
              </label>
              <input
                id="weather-city-input"
                className="input-dark"
                value={settings.weatherCity}
                onChange={(e) => void onUpdateSettings({ weatherCity: e.target.value })}
                placeholder="City (e.g. Amsterdam)"
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <input
                  type="number"
                  step="0.01"
                  aria-label="Latitude"
                  className="input-dark"
                  value={settings.weatherLat}
                  onChange={(e) => void onUpdateSettings({ weatherLat: Number(e.target.value) })}
                  placeholder="Lat"
                />
                <input
                  type="number"
                  step="0.01"
                  aria-label="Longitude"
                  className="input-dark"
                  value={settings.weatherLon}
                  onChange={(e) => void onUpdateSettings({ weatherLon: Number(e.target.value) })}
                  placeholder="Lon"
                />
              </div>
            </div>

            <div className="glass-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label htmlFor="caldav-url-input" style={{ fontWeight: 600, fontSize: 12.5 }}>
                CalDAV / .ics Feed URL
              </label>
              <input
                id="caldav-url-input"
                className="input-dark"
                value={settings.caldavUrl}
                onChange={(e) => void onUpdateSettings({ caldavUrl: e.target.value })}
                placeholder="https://.../calendar.ics"
              />
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};

const SliderRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (val: number) => void;
}> = ({ label, value, min, max, step, onChange }) => {
  const id = `slider-${label.toLowerCase().replace(/\s+/g, '-')}`;
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, marginBottom: 4 }}>
        <label htmlFor={id} style={{ color: 'var(--text-secondary)' }}>{label}</label>
        <span className="badge-mono" style={{ padding: '1px 7px', fontSize: 10.5 }}>{value.toFixed(2)}</span>
      </div>
      <input
        id={id}
        type="range"
        className="slider-dark"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
};
