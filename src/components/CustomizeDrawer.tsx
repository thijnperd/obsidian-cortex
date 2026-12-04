import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { AIProviderMode, AppSettings, UniverseShapeMode, UniverseSettings, VaultSnapshot } from '../types/ipc';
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
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
        <span style={{ fontWeight: 600, fontSize: 13.5 }}>Customize</span>
        <button
          type="button"
          onClick={onClose}
          style={{ background: 'none', border: 'none', color: '#A1A1AA', cursor: 'pointer', padding: 2 }}
          aria-label="Close drawer"
        >
          <X size={16} />
        </button>
      </div>

      <div style={{ display: 'flex', gap: 4, padding: '10px 14px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
        {(['view', 'notes', 'ai', 'general'] as DrawerTab[]).map((t) => (
          <button
            key={t}
            type="button"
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
              <div style={{ fontSize: 11, fontWeight: 600, color: '#71717A', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 8 }}>
                10 Universe Shape Modes
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
                {SHAPE_MODES.map((m) => {
                  const active = settings.universe.shapeMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => updateUniverse({ shapeMode: m.id })}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 10,
                        border: active ? '1px solid #FFFFFF' : '1px solid rgba(255,255,255,0.08)',
                        background: active ? '#FFFFFF' : 'rgba(255,255,255,0.03)',
                        color: active ? '#09090B' : '#F4F4F5',
                        textAlign: 'left',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 600 }}>{m.label}</div>
                      <div style={{ fontSize: 10, opacity: active ? 0.72 : 0.6 }}>{m.subtitle}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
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
            <div className="glass-card" style={{ padding: 12 }}>
              <div style={{ fontSize: 11, color: '#71717A', textTransform: 'uppercase' }}>Active Vault</div>
              <div style={{ fontWeight: 600, marginTop: 4 }}>{snapshot?.vaultName ?? 'None'}</div>
              <div className="mono" style={{ fontSize: 10.5, color: '#A1A1AA', marginTop: 4, wordBreak: 'break-all' }}>
                {snapshot?.vaultPath ?? ''}
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button type="button" className="btn-pill-white" style={{ flex: 1 }} onClick={onOpenVaultDialog}>
                  Switch Vault…
                </button>
                <button type="button" className="btn-glass" onClick={onSeedDemo}>
                  Demo Vault
                </button>
              </div>
            </div>

            <div className="glass-card" style={{ padding: 12 }}>
              <div style={{ fontWeight: 600, fontSize: 12.5 }}>SQLite FTS5 + Vector Index</div>
              <div style={{ fontSize: 11.5, color: '#A1A1AA', marginTop: 4 }}>
                sqlite-vec extension: {snapshot?.hasSqliteVec ? 'Active (vec0)' : 'Float32 Cosine Fallback'}
              </div>
              <button
                type="button"
                className="btn-glass"
                style={{ marginTop: 10, width: '100%' }}
                onClick={() => {
                  setReindexMsg('Indexing embeddings…');
                  void window.cortex.search.reindexEmbeddings().then((r) => setReindexMsg(r.message));
                }}
              >
                Build Vector Embeddings (Optional Ollama)
              </button>
              {reindexMsg && (
                <div className="mono" style={{ fontSize: 11, color: '#A1A1AA', marginTop: 6 }}>
                  {reindexMsg}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'ai' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="glass-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label style={{ fontSize: 11.5, fontWeight: 600 }}>AI Provider</label>
              <select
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

              <label style={{ fontSize: 11.5, fontWeight: 600, marginTop: 4 }}>Model</label>
              <input
                className="input-dark"
                value={settings.aiModel}
                onChange={(e) => void onUpdateSettings({ aiModel: e.target.value })}
              />

              {settings.aiProvider === 'ollama' && (
                <>
                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>Ollama Endpoint</label>
                  <input
                    className="input-dark"
                    value={settings.ollamaUrl}
                    onChange={(e) => void onUpdateSettings({ ollamaUrl: e.target.value })}
                  />
                </>
              )}

              {settings.aiProvider === 'anthropic' && (
                <>
                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>Anthropic API Key</label>
                  <input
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
                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>OpenAI API Key</label>
                  <input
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
                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>OpenRouter API Key</label>
                  <input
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
            <div className="glass-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 600, fontSize: 12.5 }}>Windows Global Hotkey</div>
              <div style={{ fontSize: 11.5, color: '#A1A1AA' }}>
                Press <span className="kbd-chip">Ctrl+Shift+Space</span> from any Windows app to focus Astrocortex and start voice capture.
              </div>
            </div>

            <div className="glass-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 600, fontSize: 12.5 }}>Open-Meteo Weather Location</div>
              <input
                className="input-dark"
                value={settings.weatherCity}
                onChange={(e) => void onUpdateSettings({ weatherCity: e.target.value })}
                placeholder="City (e.g. Amsterdam)"
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <input
                  type="number"
                  step="0.01"
                  className="input-dark"
                  value={settings.weatherLat}
                  onChange={(e) => void onUpdateSettings({ weatherLat: Number(e.target.value) })}
                  placeholder="Lat"
                />
                <input
                  type="number"
                  step="0.01"
                  className="input-dark"
                  value={settings.weatherLon}
                  onChange={(e) => void onUpdateSettings({ weatherLon: Number(e.target.value) })}
                  placeholder="Lon"
                />
              </div>
            </div>

            <div className="glass-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontWeight: 600, fontSize: 12.5 }}>CalDAV / .ics Feed URL</div>
              <input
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
}> = ({ label, value, min, max, step, onChange }) => (
  <div>
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
      <span style={{ color: '#D4D4D8' }}>{label}</span>
      <span className="mono" style={{ color: '#71717A', fontSize: 11 }}>{value.toFixed(2)}</span>
    </div>
    <input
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
