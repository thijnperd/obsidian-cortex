import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, ExternalLink, Trash2, X } from 'lucide-react';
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
          <div style={{ fontSize: 12.5, fontWeight: 600, color: '#F4F4F5' }}>
            Optional Local AI &amp; Voice Downloads
          </div>
          <div style={{ fontSize: 11, color: '#A1A1AA' }}>
            Nothing is downloaded automatically. Browser STT, Windows SAPI TTS, and Local Tool Router work out of the box.
          </div>
        </div>
        <button
          type="button"
          className="btn-glass"
          style={{ fontSize: 11, padding: '4px 9px', flexShrink: 0 }}
          onClick={() => void window.cortex.downloads.openOllamaPage()}
        >
          <span>Get Ollama</span>
          <ExternalLink size={11} />
        </button>
      </div>

      {loading ? (
        <div style={{ fontSize: 12, color: '#71717A' }}>Checking optional packages…</div>
      ) : (
        items.map((item) => (
          <div
            key={item.id}
            className="glass-card"
            style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                  <span>{item.name}</span>
                  <span className="badge-mono" style={{ fontSize: 10 }}>
                    {item.category.toUpperCase()} · {item.sizeLabel}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: '#A1A1AA', marginTop: 2 }}>{item.description}</div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {item.installed ? (
                  <>
                    <span className="badge-mono" style={{ color: '#34D399', borderColor: 'rgba(52,211,153,0.35)' }}>
                      <CheckCircle2 size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                      Installed
                    </span>
                    <button
                      type="button"
                      className="btn-glass"
                      style={{ padding: '4px 8px' }}
                      onClick={() => void handleRemove(item.id)}
                      title="Remove downloaded model"
                    >
                      <Trash2 size={12} />
                    </button>
                  </>
                ) : item.downloading ? (
                  <button
                    type="button"
                    className="btn-glass"
                    style={{ padding: '4px 10px', fontSize: 11 }}
                    onClick={() => void handleCancel(item.id)}
                  >
                    <X size={12} />
                    <span>Cancel</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-pill-white"
                    style={{ padding: '5px 11px', fontSize: 11.5 }}
                    onClick={() => void handleStart(item.id)}
                  >
                    <Download size={12} />
                    <span>Download</span>
                  </button>
                )}
              </div>
            </div>

            {item.downloading && (
              <div style={{ width: '100%', height: 4, borderRadius: 99, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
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

            <div className="mono" style={{ fontSize: 10.5, color: '#71717A' }}>
              {item.statusText}
            </div>
          </div>
        ))
      )}
    </div>
  );
};
