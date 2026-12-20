// Cortex 3.0.1 landing page controller — theme toggle, accessible 6-view tabs,
// OS-aware download highlight, clipboard helpers, and the WebGPU observatory hero.

import { createWebGLHero } from './hero-fallback.js';

const THEME_KEY = 'cortex.theme';
const systemLight = window.matchMedia
  ? window.matchMedia('(prefers-color-scheme: light)')
  : null;
const systemReducedMotion = window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

function readTheme() {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    const parsed = raw ? JSON.parse(raw) : 'dark';
    return parsed === 'light' || parsed === 'dark' || parsed === 'system' ? parsed : 'dark';
  } catch {
    return 'dark';
  }
}

function effectiveTheme(pref) {
  if (pref === 'light' || pref === 'dark') return pref;
  return systemLight?.matches ? 'light' : 'dark';
}

function applyTheme(pref, { persist = true } = {}) {
  document.documentElement.dataset.theme = pref;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = pref === 'system' ? 'light dark' : pref;
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, JSON.stringify(pref));
    } catch {
      /* storage blocked */
    }
  }
  const toggle = document.getElementById('theme-toggle');
  if (toggle) {
    const label = effectiveTheme(pref) === 'dark'
      ? 'Switch to Warm Light theme'
      : 'Switch to Dark theme';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
  }
}

function wireTheme() {
  applyTheme(readTheme(), { persist: false });
  const toggle = document.getElementById('theme-toggle');
  if (toggle) {
    toggle.addEventListener('click', () => {
      const next = effectiveTheme(readTheme()) === 'dark' ? 'light' : 'dark';
      applyTheme(next);
    });
  }
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_KEY) applyTheme(readTheme(), { persist: false });
  });
}

function wireHeader() {
  const header = document.querySelector('.site-header');
  if (!header) return;
  const update = () => header.classList.toggle('is-scrolled', window.scrollY > 24);
  update();
  window.addEventListener('scroll', update, { passive: true });
}

function wireViewTabs() {
  const tabs = [...document.querySelectorAll('[data-view-tab]')];
  const panels = [...document.querySelectorAll('[data-view-panel]')];
  if (!tabs.length) return;

  const activate = (id, { focus = false } = {}) => {
    for (const tab of tabs) {
      const selected = tab.dataset.viewTab === id;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected) {
        tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        if (focus) tab.focus();
      }
    }
    for (const panel of panels) {
      const selected = panel.dataset.viewPanel === id;
      if (selected) panel.removeAttribute('hidden');
      else panel.hidden = 'until-found';
    }
  };

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activate(tab.dataset.viewTab));
    tab.addEventListener('keydown', (event) => {
      let next = null;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      if (next !== null) {
        event.preventDefault();
        activate(tabs[next].dataset.viewTab, { focus: true });
      }
    });
  });

  panels.forEach((panel) => {
    panel.addEventListener('beforematch', () => activate(panel.dataset.viewPanel));
  });
}

function highlightPlatform() {
  const ua = `${navigator.userAgentData?.platform || ''} ${navigator.platform || ''} ${navigator.userAgent || ''}`.toLowerCase();
  let os = null;
  let label = 'Download v3.0.1';
  if (ua.includes('win')) {
    os = 'windows';
    label = 'Download for Windows';
  } else if (ua.includes('mac')) {
    os = 'macos';
    label = 'Download for macOS';
  } else if (ua.includes('linux')) {
    os = 'linux';
    label = 'Download for Linux';
  }
  const heroLabel = document.getElementById('hero-download-label');
  if (heroLabel) heroLabel.textContent = label;
  if (os) {
    const card = document.querySelector(`[data-platform="${os}"]`);
    if (card) card.classList.add('is-detected');
  }
}

function wireCopyButtons() {
  document.querySelectorAll('[data-copy-target]').forEach((button) => {
    button.addEventListener('click', async () => {
      const target = document.getElementById(button.dataset.copyTarget);
      if (!target || !navigator.clipboard) return;
      try {
        await navigator.clipboard.writeText(target.textContent || '');
        const label = button.querySelector('span');
        const use = button.querySelector('use');
        if (label) label.textContent = 'Copied';
        if (use) use.setAttribute('href', '#i-check');
        setTimeout(() => {
          if (label) label.textContent = 'Copy';
          if (use) use.setAttribute('href', '#i-copy');
        }, 1600);
      } catch {
        /* clipboard denied */
      }
    });
  });
}

/* ---------- Hero observatory (Shaders engine on WebGPU) ---------- */

function heroComponents(trackWidth) {
  // Phones get lighter particle counts and fewer strands; the composition is the same.
  const lean = trackWidth < 720;
  return [
    {
      type: 'MeshGradient',
      props: {
        stops: [
          { color: '#03050c', position: 0 },
          { color: '#081332', position: 0.2 },
          { color: '#1b2c72', position: 0.4 },
          { color: '#32216b', position: 0.58 },
          { color: '#7a3f6e', position: 0.74 },
          { color: '#e6a25c', position: 0.9 },
          { color: '#ffd89a', position: 1 },
        ],
        colorSpace: 'oklab',
        count: 6,
        smoothness: 2.6,
        variation: 0.42,
        swirl: 0.55,
        drift: 0.62,
        speed: lean ? 0.26 : 0.34,
        seed: 14,
      },
    },
    {
      type: 'Swirl',
      props: {
        colorA: '#0d1b4a',
        colorB: '#ffc98a',
        speed: 0.36,
        detail: 2.2,
        blend: 62,
        colorSpace: 'oklab',
        opacity: 0.4,
        blendMode: 'softLight',
      },
    },
    {
      type: 'Aurora',
      props: {
        colorA: '#5b4bff',
        colorB: '#ffcf8a',
        colorC: '#3ec8ff',
        colorSpace: 'oklab',
        balance: 46,
        intensity: 82,
        curtainCount: 3,
        speed: 1.8,
        waviness: 95,
        rayDensity: 44,
        height: 140,
        center: { x: 0.7, y: -0.08 },
        seed: 22,
        blendMode: 'screen',
        opacity: 0.82,
      },
    },
    {
      type: 'Strands',
      props: {
        speed: 0.42,
        amplitude: 2.6,
        frequency: 0.28,
        lineCount: lean ? 5 : 7,
        lineWidth: 0.05,
        softness: 0.22,
        spread: 0.5,
        pinEdges: false,
        colorSpace: 'oklab',
        stops: [
          { color: '#ffd9a0', position: 0 },
          { color: '#ffb86b', position: 0.34 },
          { color: '#8a7dff', position: 0.68 },
          { color: '#58d6ff', position: 1 },
        ],
        colorScale: 1,
        colorVariance: 0.8,
        colorSpeed: 0.55,
        start: { x: -0.05, y: 0.64 },
        end: { x: 1.05, y: 0.36 },
        blendMode: 'screen',
        opacity: lean ? 0.68 : 0.85,
      },
    },
    {
      type: 'Grid',
      props: {
        color: '#bcd1ff',
        cellColor: '#ffffff',
        cells: 22,
        thickness: 0.4,
        rotation: 0,
        softness: 0.55,
        colorSpace: 'linear',
        blendMode: 'screen',
        opacity: 0.085,
      },
    },
    {
      type: 'FloatingParticles',
      props: {
        particleColor: '#fff3dd',
        shape: 'glow',
        count: lean ? 800 : 1700,
        particleSize: 1.55,
        softness: 0.55,
        speed: 0.16,
        angle: 105,
        speedVariance: 0.4,
        angleVariance: 38,
        randomness: 0.45,
        twinkle: 0.85,
        cursorStrength: 0.32,
        blendMode: 'screen',
        opacity: 0.95,
      },
    },
    {
      type: 'SimplexNoise',
      props: {
        colorA: '#000000',
        colorB: '#ffffff',
        stops: null,
        colorSpace: 'linear',
        scale: 3.2,
        balance: 0,
        contrast: 0,
        seed: 5,
        speed: 0.3,
        blendMode: 'softLight',
        opacity: 0.1,
      },
    },
    {
      type: 'Vignette',
      props: {
        color: '#02030a',
        center: { x: 0.7, y: 0.48 },
        radius: 0.5,
        falloff: 0.75,
        intensity: 0.6,
      },
    },
  ];
}

function wireHeroShader() {
  const canvas = document.getElementById('hero-shader');
  const fallbackCanvas = document.getElementById('hero-fallback-shader');
  const stage = canvas?.closest('.hero-stage');
  if (!canvas || !stage) return;

  let instance = null;
  let disposed = false;
  let loading = false;
  let webgl = null;
  let visible = true;

  const stopWebGL = () => {
    if (webgl) {
      try {
        webgl.destroy();
      } catch {
        /* already gone */
      }
      webgl = null;
    }
    stage.classList.remove('is-webgl-live');
  };

  const startWebGL = () => {
    if (disposed || webgl || systemReducedMotion?.matches || !fallbackCanvas) return;
    webgl = createWebGLHero(fallbackCanvas);
    if (webgl) {
      webgl.setVisible(visible);
      stage.classList.add('is-webgl-live');
    }
  };

  const teardownWebGPU = () => {
    if (instance) {
      try {
        instance.destroy();
      } catch {
        /* already torn down */
      }
      instance = null;
    }
    stage.classList.remove('is-shader-live');
    canvas.hidden = true;
  };

  // A canvas can be "live" on a device that never presents WebGPU frames
  // (software adapters, broken drivers). Snapshot it once to check.
  const canvasPresents = (cv) => {
    try {
      const probe = document.createElement('canvas');
      probe.width = 8;
      probe.height = 8;
      const ctx = probe.getContext('2d', { willReadFrequently: true });
      if (!ctx) return true;
      ctx.drawImage(cv, 0, 0, 8, 8);
      const data = ctx.getImageData(0, 0, 8, 8).data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] + data[i + 1] + data[i + 2] > 9) return true;
      }
      return false;
    } catch {
      return true;
    }
  };

  const mount = async () => {
    if (disposed || loading || instance || webgl) return;
    if (systemReducedMotion?.matches) {
      teardownWebGPU();
      stopWebGL();
      return;
    }
    if (!('gpu' in navigator)) {
      teardownWebGPU();
      startWebGL();
      return;
    }
    loading = true;
    let probes = 0;
    let scheduled = false;
    try {
      const { createShader } = await import('./vendor/shaders.bundle.js');
      if (disposed || systemReducedMotion?.matches) {
        startWebGL();
        return;
      }
      canvas.hidden = false;
      const created = await createShader(
        canvas,
        { components: heroComponents(window.innerWidth) },
        {
          disableTelemetry: true,
          onReady: () => {
            if (!disposed) stage.classList.add('is-shader-live');
          },
          onError: () => {
            if (instance) {
              teardownWebGPU();
              startWebGL();
            }
          },
        }
      );
      if (disposed || systemReducedMotion?.matches) {
        created.destroy();
        startWebGL();
        return;
      }
      instance = created;
      stage.classList.add('is-shader-live');

      const checkPresentation = () => {
        if (disposed || !instance) return;
        requestAnimationFrame(() => {
          if (disposed || !instance) return;
          if (canvasPresents(canvas) || systemReducedMotion?.matches) return;
          probes += 1;
          if (probes < 3) {
            setTimeout(checkPresentation, 320);
          } else {
            // WebGPU is not presenting here: show the WebGL observatory instead.
            teardownWebGPU();
            startWebGL();
          }
        });
      };
      if (!scheduled) {
        scheduled = true;
        setTimeout(checkPresentation, 520);
      }
    } catch {
      // No adapter, blocked context, or CSP: layered CSS + WebGL fallback stay.
      stage.classList.remove('is-shader-live');
      canvas.hidden = true;
      startWebGL();
    } finally {
      loading = false;
    }
  };

  if (systemReducedMotion) {
    const onChange = () => {
      if (systemReducedMotion.matches) {
        disposed = true;
        teardownWebGPU();
        stopWebGL();
      } else if (!instance && !webgl && !loading) {
        disposed = false;
        mount();
      }
    };
    systemReducedMotion.addEventListener?.('change', onChange);
  }

  const syncPlayback = () => {
    if (webgl) webgl.setVisible(visible && !document.hidden);
    if (!instance) return;
    try {
      if (visible && !document.hidden) instance.resume?.();
      else instance.pause?.();
    } catch {
      /* pause/resume unsupported */
    }
  };
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      syncPlayback();
    }, { threshold: 0.02 });
    observer.observe(stage);
  }
  document.addEventListener('visibilitychange', syncPlayback);

  mount();
}

wireTheme();
wireHeader();
wireViewTabs();
highlightPlatform();
wireCopyButtons();
wireHeroShader();
