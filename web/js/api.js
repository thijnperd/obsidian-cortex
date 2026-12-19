// Thin API client. The same UI runs live (Rust server) or static (graph.json).

import { loadLocalGraph } from './localvault.js';

function withVault(path, vault) {
  if (!vault) return path;
  return `${path}${path.includes('?') ? '&' : '?'}vault=${encodeURIComponent(vault)}`;
}

async function readJson(response) {
  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (body && body.error) detail = body.error;
    } catch {
      /* non-JSON error */
    }
    const error = new Error(detail);
    error.status = response.status;
    error.code = undefined;
    throw error;
  }
  return response.json();
}

const WRITE_HEADERS = { 'content-type': 'application/json', 'x-cortex': 'write' };

/** Vault list, or null when this build is a static export. */
export async function listVaults() {
  try {
    const response = await fetch('./api/vaults', {
      cache: 'no-store',
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

export async function fetchGraph(vault) {
  const response = await fetch(withVault('./api/graph', vault), {
    cache: 'no-store',
    headers: { accept: 'application/json' },
  });
  const graph = await readJson(response);
  return { graph, version: response.headers.get('x-cortex-version') || null };
}

/** Only for a static export: the Pages demo has no server behind it. */
export async function loadStaticGraph() {
  // A vault opened on this device wins over the bundled demo, so the installed
  // web app reopens your own notes on launch without asking again.
  const local = await loadLocalGraph();
  if (local) return local;
  const response = await fetch('./graph.json', { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error('No folder is open. Choose one to get started.');
  return response.json();
}

export async function addVault(path) {
  const response = await fetch('./api/vaults', {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: JSON.stringify({ path }),
  });
  return readJson(response);
}

/// Creates (or reopens) the generated vault used by the guided tour.
export async function tutorialVault() {
  const response = await fetch('./api/tutorial', {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: '{}',
  });
  return readJson(response);
}

export async function forgetVault(id) {
  const response = await fetch('./api/vaults/forget', {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: JSON.stringify({ id }),
  });
  return readJson(response);
}

export async function fetchNote(id, vault) {
  const response = await fetch(withVault(`./api/note?id=${encodeURIComponent(id)}`, vault));
  return readJson(response);
}

export async function searchNotes(query, vault, limit = 20) {
  const response = await fetch(
    withVault(`./api/search?q=${encodeURIComponent(query)}&limit=${limit}`, vault),
  );
  return readJson(response);
}

export async function saveNote(payload, vault) {
  const response = await fetch(withVault('./api/note', vault), {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: JSON.stringify(payload),
  });
  return readJson(response);
}

/** Opens today's note, creating Journal/YYYY-MM-DD.md when it is missing. */
export async function openDaily(vault) {
  const response = await fetch(withVault('./api/daily', vault), {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: '{}',
  });
  return readJson(response);
}

export async function synthesize(payload, vault) {
  const response = await fetch(withVault('./api/synthesize', vault), {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: JSON.stringify(payload),
  });
  return readJson(response);
}

/** Asks the server to show the vault folder, or one note, in the file manager. */
export async function revealInFolder(payload, vault) {
  const response = await fetch(withVault('./api/reveal', vault), {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: JSON.stringify(payload),
  });
  return readJson(response);
}

/** The MCP switch for one vault, stored beside the vault list on the server. */
export async function setAgentAccess(id, enabled) {
  const response = await fetch('./api/vaults/agents', {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: JSON.stringify({ id, enabled }),
  });
  return readJson(response);
}

/** The platform folder dialog. `path` is null when it was cancelled. */
export async function pickFolder() {
  const response = await fetch('./api/pick-folder', {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: '{}',
  });
  return readJson(response);
}

/** The MCP switch, the snippet, and which client configs already name it. */
export async function mcpStatus() {
  const response = await fetch('./api/mcp/status', { cache: 'no-store' });
  return readJson(response);
}

/** Starts `cortex mcp` and runs a real initialize + tools/list handshake. */
export async function testMcp() {
  const response = await fetch('./api/mcp/test', {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: '{}',
  });
  return readJson(response);
}

/** Version, build, port and the paths a bug report needs. */
export async function about() {
  const response = await fetch('./api/about', { cache: 'no-store' });
  return readJson(response);
}

/**
 * The newest release on one product line; the server asks GitHub and caches
 * the answer per channel. `classic` follows 2.x, `notebook` follows 3.x+.
 */
export async function updateInfo(channel = 'classic') {
  const response = await fetch(`./api/update?channel=${encodeURIComponent(channel)}`, {
    cache: 'no-store',
  });
  return readJson(response);
}

/** Download, verify and run the Windows installer for that same channel. */
export async function installUpdate(channel = 'classic') {
  const response = await fetch('./api/update', {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: JSON.stringify({ channel }),
  });
  return readJson(response);
}

/**
 * Long poll: resolves when the vault version differs from `version`, or after
 * the server's 25 s timeout. Rejects with AbortError when the caller cancels.
 */
export async function waitForChange(vault, version, signal) {
  const query = version ? `&since=${encodeURIComponent(version)}` : '';
  const response = await fetch(`${withVault('./api/events', vault)}${query}`, {
    cache: 'no-store',
    signal,
  });
  return readJson(response);
}

/** Delete a Markdown or PDF note. PDF marks are removed by the server too. */
export async function deleteNote(id, vault) {
  const response = await fetch(withVault(`./api/note?id=${encodeURIComponent(id)}`, vault), {
    method: 'DELETE',
    headers: { 'x-cortex': 'write' },
  });
  return readJson(response);
}

/** Upload raw PDF bytes with headers for file name and destination folder. */
export async function importPdf(file, folder, vault) {
  const response = await fetch(withVault('./api/pdf', vault), {
    method: 'POST',
    headers: {
      'content-type': 'application/pdf',
      'x-cortex': 'write',
      'x-cortex-filename': encodeURIComponent(file?.name || 'document.pdf'),
      'x-cortex-folder': encodeURIComponent(folder || 'Books'),
    },
    body: file,
  });
  return readJson(response);
}

/** Raw PDF bytes for the built-in pdf.js viewer. */
export async function fetchPdf(id, vault) {
  const response = await fetch(withVault(`./api/pdf?id=${encodeURIComponent(id)}`, vault), {
    cache: 'no-store',
  });
  if (!response.ok) {
    let detail = `Could not load PDF (${response.status})`;
    try {
      const body = await response.json();
      if (body?.error) detail = body.error;
    } catch {
      /* non-JSON error */
    }
    const error = new Error(detail);
    error.status = response.status;
    throw error;
  }
  return response.arrayBuffer();
}

/** Saved marks and page count for one PDF source. */
export async function fetchPdfMarks(id, vault) {
  const response = await fetch(withVault(`./api/pdf/marks?id=${encodeURIComponent(id)}`, vault), {
    cache: 'no-store',
    headers: { accept: 'application/json' },
  });
  return readJson(response);
}

export async function savePdfMarks(payload, vault) {
  const response = await fetch(withVault('./api/pdf/marks', vault), {
    method: 'POST',
    headers: WRITE_HEADERS,
    body: JSON.stringify(payload),
  });
  return readJson(response);
}
