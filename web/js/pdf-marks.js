// Pure helpers for PDF marks and citations. Marks are tied to a PDF note id and
// may be linked to a Markdown note with a page citation.

export function clamp01(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(1, num));
}

/** Convert DOM client rects into page-normalised {x,y,w,h} boxes. */
export function rectsFromClientRects(clientRects, pageRect) {
  if (!pageRect || !(pageRect.width > 0) || !(pageRect.height > 0)) return [];
  return [...(clientRects || [])]
    .map((rect) => {
      const x = clamp01((rect.left - pageRect.left) / pageRect.width);
      const y = clamp01((rect.top - pageRect.top) / pageRect.height);
      const right = clamp01((rect.left + rect.width - pageRect.left) / pageRect.width);
      const bottom = clamp01((rect.top + rect.height - pageRect.top) / pageRect.height);
      return {
        x: Number(x.toFixed(4)),
        y: Number(y.toFixed(4)),
        w: Number(Math.max(0, right - x).toFixed(4)),
        h: Number(Math.max(0, bottom - y).toFixed(4)),
      };
    })
    .filter((rect) => rect.w > 0.001 && rect.h > 0.001);
}

/** Keep only well-formed marks so corrupt storage cannot break the viewer. */
export function normalizeMarks(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    const page = Number.parseInt(item.page, 10);
    if (!id || seen.has(id) || !Number.isFinite(page) || page < 1) continue;
    const rects = Array.isArray(item.rects)
      ? item.rects.slice(0, 80).map((rect) => ({
        x: clamp01(rect?.x),
        y: clamp01(rect?.y),
        w: clamp01(rect?.w),
        h: clamp01(rect?.h),
      })).filter((rect) => rect.w > 0.001 && rect.h > 0.001)
      : [];
    const wholePage = Boolean(item.wholePage);
    if (!wholePage && !rects.length) continue;
    seen.add(id);
    out.push({
      id,
      page,
      quote: String(item.quote ?? '').slice(0, 8000),
      rects,
      wholePage,
      noteId: item.noteId ? String(item.noteId) : null,
      createdAt: String(item.createdAt || new Date().toISOString()),
    });
  }
  return out.sort((a, b) => a.page - b.page || String(a.createdAt).localeCompare(String(b.createdAt)));
}

export function makeMarkId(page, existing = []) {
  const taken = new Set((existing || []).map((mark) => mark?.id));
  let serial = (existing || []).length + 1;
  let id = '';
  do {
    id = `p${page}-${Date.now().toString(36)}-${serial}`;
    serial += 1;
  } while (taken.has(id));
  return id;
}

export function wholePageMark(page, existing = []) {
  return {
    id: makeMarkId(page, existing),
    page,
    quote: '',
    rects: [],
    wholePage: true,
    noteId: null,
    createdAt: new Date().toISOString(),
  };
}

export function textMark(page, quote, rects, existing = []) {
  return {
    id: makeMarkId(page, existing),
    page,
    quote: String(quote || '').trim().slice(0, 8000),
    rects: Array.isArray(rects) ? rects.slice(0, 80) : [],
    wholePage: false,
    noteId: null,
    createdAt: new Date().toISOString(),
  };
}

/** `[[Book.pdf#page=4|Book, p. 4]]` — alias omits the extension. */
export function citationFor(pdfId, page) {
  const cleanId = String(pdfId || '').trim();
  const number = Math.max(1, Number.parseInt(page, 10) || 1);
  const base = cleanId.split('/').pop().replace(/\.pdf$/i, '');
  const alias = `${base}, p. ${number}`.replace(/[\[\]|]/g, ' ').trim();
  return `[[${cleanId}#page=${number}|${alias}]]`;
}

/** Append a citation idempotently, keeping a blank line before it. */
export function appendCitation(markdown, citation) {
  const source = String(markdown ?? '');
  if (!citation) return { markdown: source, added: false };
  if (source.includes(citation)) return { markdown: source, added: false };
  const trimmed = source.replace(/\s+$/, '');
  return {
    markdown: trimmed ? `${trimmed}\n\n${citation}\n` : `${citation}\n`,
    added: true,
  };
}

/** Open a page link from `Book.pdf#page=4`; returns null when no page anchor. */
export function pageFromTarget(rawTarget) {
  const match = /#page=(\d+)/i.exec(String(rawTarget || ''));
  if (!match) return null;
  const page = Number.parseInt(match[1], 10);
  return Number.isFinite(page) && page > 0 ? page : null;
}

/** Short label used on chips and sidebar rows. */
export function markLabel(mark) {
  if (!mark) return '';
  if (mark.wholePage) return `Page ${mark.page}`;
  const quote = String(mark.quote || '').replace(/\s+/g, ' ').trim();
  return quote ? (quote.length > 54 ? `${quote.slice(0, 51).trimEnd()}…` : quote) : `Page ${mark.page}`;
}
