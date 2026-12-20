// Book helpers: build new book notes and update frontmatter in place without
// touching the body or unrelated properties.

const BOOK_KEYS = ['type', 'title', 'author', 'status', 'pages', 'current_page', 'progress'];

/** URL/path-safe file stem for a book title. */
export function slugifyBookTitle(title) {
  const slug = String(title ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'book';
}

function yamlScalar(value) {
  const text = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (!text) return '';
  if (/^[\w ./@+-]+$/.test(text) && !/^(true|false|null|yes|no|on|off)$/i.test(text) && !/^[.\d+-]/.test(text)) {
    return text;
  }
  if (/^\d+(\.\d+)?$/.test(text)) return text;
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function cleanCount(value, { min = 0, max = 1_000_000 } = {}) {
  if (value === '' || value === null || value === undefined) return null;
  const num = Number.parseInt(String(value).replace(/[^\d]/g, ''), 10);
  if (!Number.isFinite(num)) return null;
  return Math.max(min, Math.min(max, num));
}

function cleanProgress(value, pages, currentPage) {
  if (value !== '' && value !== null && value !== undefined) {
    const raw = String(value).trim();
    const num = Number.parseFloat(raw.replace('%', '').replace(',', '.'));
    if (Number.isFinite(num)) {
      const pct = raw.includes('%') || num > 1 ? num : num * 100;
      return `${Math.max(0, Math.min(100, Math.round(pct)))}%`;
    }
  }
  if (pages && currentPage && currentPage > 0) {
    return `${Math.max(0, Math.min(100, Math.round((currentPage / pages) * 100)))}%`;
  }
  return '';
}

/** Normalised form fields from the Book modal. */
export function normalizeBookFields(input = {}) {
  const title = String(input.title ?? '').trim().slice(0, 160);
  const author = String(input.author ?? '').trim().slice(0, 160);
  const statusRaw = String(input.status ?? 'to-read').trim().toLowerCase();
  const status = ['reading', 'finished', 'to-read'].includes(statusRaw) ? statusRaw : 'to-read';
  const pages = cleanCount(input.pages);
  let currentPage = cleanCount(input.currentPage ?? input.current_page);
  if (pages && currentPage !== null) currentPage = Math.min(pages, currentPage);
  if (status === 'finished' && currentPage === null && pages) currentPage = pages;
  const progress = cleanProgress(input.progress, pages, currentPage);
  return { title, author, status, pages, currentPage, progress };
}

function bookFrontmatterLines(fields, { created = '' } = {}) {
  const lines = ['---', 'type: book'];
  if (fields.title) lines.push(`title: ${yamlScalar(fields.title)}`);
  if (fields.author) lines.push(`author: ${yamlScalar(fields.author)}`);
  lines.push(`status: ${fields.status}`);
  if (fields.pages) lines.push(`pages: ${fields.pages}`);
  if (fields.currentPage !== null && fields.currentPage !== undefined) {
    lines.push(`current_page: ${fields.currentPage}`);
  }
  if (fields.progress) lines.push(`progress: ${fields.progress}`);
  if (created) lines.push(`created: ${created}`);
  lines.push('tags: [book]', '---');
  return lines.join('\n');
}

/** Complete Markdown for a newly created book note. */
export function buildBookMarkdown(input = {}, { created = new Date().toISOString().slice(0, 10) } = {}) {
  const fields = normalizeBookFields(input);
  const title = fields.title || 'Untitled book';
  return `${bookFrontmatterLines({ ...fields, title }, { created })}\n# ${title}\n\n## Reading notes\n`;
}

/**
 * Rewrite managed book properties in an existing note. Lines outside the
 * frontmatter block, the body and unrelated properties are preserved.
 * `existingRaw` is used to carry over the created date and unknown keys.
 */
export function updateBookMarkdown(existingRaw, input = {}) {
  const raw = String(existingRaw ?? '').replace(/\r\n?/g, '\n');
  const fields = normalizeBookFields({ ...input, title: input.title || 'Untitled book' });
  const match = /^---\n([\s\S]*?)\n(?:---|\.\.\.)(?:\n|$)/.exec(raw);
  if (!match) {
    const heading = /^\s*#\s+(.+)\r?\n?/.exec(raw);
    const titleLine = heading ? `# ${heading[1].trim()}` : `# ${fields.title}`;
    const body = heading ? raw.slice(heading[0].length).replace(/^\n+/, '') : raw.trimStart();
    return `${bookFrontmatterLines(fields)}\n${titleLine}\n\n${body}`;
  }
  const existingLines = match[1].split('\n');
  const consumed = new Set();
  const out = [];
  for (const line of existingLines) {
    const keyMatch = /^([A-Za-z0-9_.-]+)[ \t]*:/.exec(line);
    const key = keyMatch ? keyMatch[1].toLowerCase() : '';
    if (!key || !BOOK_KEYS.includes(key)) {
      out.push(line);
      continue;
    }
    if (consumed.has(key)) continue;
    consumed.add(key);
    if (key === 'type') out.push('type: book');
    else if (key === 'title') out.push(`title: ${yamlScalar(fields.title)}`);
    else if (key === 'author') {
      if (fields.author) out.push(`author: ${yamlScalar(fields.author)}`);
    } else if (key === 'status') out.push(`status: ${fields.status}`);
    else if (key === 'pages') {
      if (fields.pages) out.push(`pages: ${fields.pages}`);
    } else if (key === 'current_page') {
      if (fields.currentPage !== null) out.push(`current_page: ${fields.currentPage}`);
    } else if (key === 'progress') {
      if (fields.progress) out.push(`progress: ${fields.progress}`);
    }
  }
  // Ensure type: book exists even when the note was promoted to a book by a tag.
  if (!consumed.has('type')) out.unshift('type: book');
  const additions = [];
  if (!consumed.has('author') && fields.author) additions.push(`author: ${yamlScalar(fields.author)}`);
  if (!consumed.has('status')) additions.push(`status: ${fields.status}`);
  if (!consumed.has('pages') && fields.pages) additions.push(`pages: ${fields.pages}`);
  if (!consumed.has('current_page') && fields.currentPage !== null) additions.push(`current_page: ${fields.currentPage}`);
  if (!consumed.has('progress') && fields.progress) additions.push(`progress: ${fields.progress}`);
  if (!consumed.has('title')) additions.push(`title: ${yamlScalar(fields.title)}`);
  out.push(...additions);
  const frontmatter = `---\n${out.join('\n')}\n---\n`;
  return frontmatter + raw.slice(match[0].length);
}

/** Read form defaults from an existing book node/detail. */
export function bookFormValues(detail = {}) {
  const props = detail.properties || {};
  const statusRaw = String(props.status || '').trim().toLowerCase();
  const status = ['reading', 'finished'].includes(statusRaw) ? statusRaw : 'to-read';
  return {
    title: detail.title || props.title || '',
    author: props.author || '',
    status,
    pages: props.pages || '',
    currentPage: props.current_page ?? props.page ?? '',
    progress: props.progress || '',
  };
}

/** Filename/title cleanup shared by PDF import. */
export function cleanPdfTitle(filename) {
  return String(filename ?? '')
    .split(/[\\/]/).pop()
    .replace(/\.pdf$/i, '')
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim()
    .slice(0, 100) || 'document';
}
