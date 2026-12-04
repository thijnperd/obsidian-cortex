import React, { useEffect, useState } from 'react';
import { CheckCircle2, CircleDashed, Download, ExternalLink, Loader2, Trash2, X } from 'lucide-react';
import type { OptionalDownloadId, OptionalDownloadItem } from '../types/ipc';

export const OptionalDownloadsPanel: React.FC = () => {
  const [items, setItems] = useState<OptionalDownloadItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    void window.cortex.downloads.list().then((list) => {
      if (mounted) {
        setItems(list);
        setLoading(false);
      }
    });

    const unsub = window.cortex.downloads.onProgress((ev) => {
      setItems((prev) =>
        prev.map((item) =>
          item.id === ev.id
            ? {
                ...item,
                progress: ev.progress,
                downloading: ev.downloading,
                installed: ev.installed,
                statusText: ev.statusText,
              }
            : item,
        ),
      );
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  const handleStart = async (id: OptionalDownloadId) => {
    const updated = await window.cortex.downloads.start(id);
    setItems((prev) => prev.map((it) => (it.id === id ? updated : it)));
  };

  const handleCancel = async (id: OptionalDownloadId) => {
    const updated = await window.cortex.downloads.cancel(id);
    setItems((prev) => prev.map((it) => (it.id === id ? updated : it)));
  };

  const handleRemove = async (id: OptionalDownloadId) => {
    const updated = await window.cortex.downloads.remove(id);
    setItems((prev) => prev.map((it) => (it.id === id ? updated : it)));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
            Optional Local AI &amp; Voice Downloads
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
            Nothing downloads automatically. Browser STT, Windows SAPI TTS, and Local Tool Router work immediately.
          </div>
        </div>
        <button
          type="button"
          className="btn-glass"
          style={{ fontSize: 11.5, padding: '5px 10px', flexShrink: 0 }}
          onClick={() => void window.cortex.downloads.openOllamaPage()}
        >
          <span>Get Ollama</span>
          <ExternalLink size={11} aria-hidden="true" />
        </button>
      </div>

      {loading ? (
        <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: 12 }}>Checking optional packages…</div>
      ) : (
        items.map((item) => (
          <div
            key={item.id}
            className="glass-card"
            style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 600 }}>
                  <span>{item.name}</span>
                  <span className="badge-mono" style={{ fontSize: 10.5 }}>
                    {item.category.toUpperCase()} · {item.sizeLabel}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                  {item.description}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {item.installed ? (
                  <>
                    <span
                      className="badge-mono"
                      style={{
                        color: 'var(--accent-emerald)',
                        borderColor: 'rgba(52,211,153,0.35)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <CheckCircle2 size={11} aria-hidden="true" />
                      <span>Installed</span>
                    </span>
                    <button
                      type="button"
                      className="btn-icon"
                      style={{ width: 26, height: 26 }}
                      onClick={() => void handleRemove(item.id)}
                      aria-label={`Remove ${item.name}`}
                      title="Remove downloaded model"
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  </>
                ) : item.downloading ? (
                  <button
                    type="button"
                    className="btn-glass"
                    style={{ padding: '4px 10px', fontSize: 11.5 }}
                    onClick={() => void handleCancel(item.id)}
                  >
                    <X size={12} aria-hidden="true" />
                    <span>Cancel</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-pill-white"
                    style={{ padding: '5px 12px', fontSize: 11.5 }}
                    onClick={() => void handleStart(item.id)}
                  >
                    <Download size={12} aria-hidden="true" />
                    <span>Download</span>
                  </button>
                )}
              </div>
            </div>

            {item.downloading && (
              <div
                role="progressbar"
                aria-valuenow={item.progress}
                aria-valuemin={0}
                aria-valuemax={100}
                style={{
                  width: '100%',
                  height: 4,
                  borderRadius: 99,
                  background: 'rgba(255,255,255,0.08)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${item.progress}%`,
                    height: '100%',
                    background: '#FFFFFF',
                    transition: 'width 150ms linear',
                  }}
                />
              </div>
            )}

            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
              {item.downloading ? (
                <Loader2 size={11} className="spin" aria-hidden="true" />
              ) : item.installed ? (
                <CheckCircle2 size={11} style={{ color: 'var(--accent-emerald)' }} aria-hidden="true" />
              ) : (
                <CircleDashed size={11} aria-hidden="true" />
              )}
              <span>{item.statusText}</span>
            </div>
          </div>
        ))
      )}
    </div>
  );
};
