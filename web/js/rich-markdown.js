// Lossless helpers between Cortex Markdown (with [[wikilinks]]) and the
// Tiptap Markdown editor. Wikilinks are carried as custom `wikilink:` URLs so
// Tiptap's official Markdown serializer keeps them as ordinary links.

import { splitDocument, joinDocument } from './live-editor.js';

function encodeBase64Url(text) {
  const bytes = new TextEncoder().encode(String(text));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(value) {
  try {
    const padded = String(value).replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

function escapeLinkText(text) {
  return String(text).replace(/([\\\[\]])/g, '\\$1');
}

function unescapeLinkText(text) {
  return String(text).replace(/\\([\\\[\]])/g, '$1');
}

function encodeWikiSegment(segment) {
  return String(segment).replace(/(!?)\[\[([^\]\n]+)\]\]/g, (whole, bang, inner) => {
    const pipe = inner.indexOf('|');
    const target = (pipe === -1 ? inner : inner.slice(0, pipe)).trim();
    if (!target) return whole;
    const alias = pipe === -1 ? inner : inner.slice(pipe + 1).trim();
    const shown = alias || inner;
    const scheme = bang ? 'wikilink-embed' : 'wikilink';
    return `[${escapeLinkText(shown)}](${scheme}:${encodeBase64Url(target)})`;
  });
}

function encodeLine(line) {
  // Leave inline code spans untouched so `[[literal]]` examples survive.
  return String(line)
    .split(/(`+[^`]*`+)/g)
    .map((part, index) => (index % 2 === 1 ? part : encodeWikiSegment(part)))
    .join('');
}

/** Wrap $$ math blocks in a fenced code language Tiptap preserves losslessly. */
export function protectMathBlocks(body) {
  const lines = String(body ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let fence = '';
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!fence && trimmed === '$$') {
      const inner = [];
      let end = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (lines[j].trim() === '$$') { end = j; break; }
        inner.push(lines[j]);
      }
      if (end !== -1) {
        out.push('```cortex-math', ...inner, '```');
        i = end;
        continue;
      }
    }
    const marker = trimmed.startsWith('```') ? '```' : trimmed.startsWith('~~~') ? '~~~' : '';
    if (marker) {
      if (!fence) fence = marker;
      else if (fence === marker) fence = '';
    }
    out.push(lines[i]);
  }
  return out.join('\n');
}

/** Turn preserved cortex-math fences back into $$ blocks for the vault. */
export function restoreMathBlocks(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (/^```cortex-math\s*$/.test(lines[i].trim())) {
      const inner = [];
      let end = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (/^```\s*$/.test(lines[j].trim())) { end = j; break; }
        inner.push(lines[j]);
      }
      if (end !== -1) {
        out.push('$$', ...inner, '$$');
        i = end;
        continue;
      }
    }
    out.push(lines[i]);
  }
  return out.join('\n');
}

/** Replace wikilinks/embeds with portable Markdown links for Tiptap. */
export function encodeWikiLinks(body) {
  let fence = '';
  return String(body ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      const trimmed = line.trimStart();
      const marker = trimmed.startsWith('```') ? '```' : trimmed.startsWith('~~~') ? '~~~' : '';
      if (marker) {
        if (!fence) fence = marker;
        else if (fence === marker) fence = '';
        return line;
      }
      return fence ? line : encodeLine(line);
    })
    .join('\n');
}

export function encodeWikilinkHref(target, embed = false) {
  const scheme = embed ? 'wikilink-embed' : 'wikilink';
  return `${scheme}:${encodeBase64Url(String(target ?? '').trim())}`;
}

/** Decode a custom link href back to { target, embed }, or null. */
export function wikilinkTargetFromHref(href) {
  const match = /^wikilink(?:(-embed))?:([A-Za-z0-9_-]+)$/.exec(String(href ?? ''));
  if (!match) return null;
  const target = decodeBase64Url(match[2]);
  if (!target) return null;
  return { target, embed: Boolean(match[1]) };
}

const WIKI_URL_RE = /\[((?:\\.|[^\]\\])*)\]\((wikilink(?:-embed)?):([A-Za-z0-9_-]+)\)/g;

/** Turn the editor's custom links back into [[wikilinks]] and ![[embeds]]. */
export function decodeWikiLinks(markdown) {
  return String(markdown ?? '').replace(WIKI_URL_RE, (whole, text, scheme, encoded) => {
    const target = decodeBase64Url(encoded);
    if (!target) return whole;
    const shown = unescapeLinkText(text);
    const bang = scheme === 'wikilink-embed' ? '!' : '';
    const inner = !shown || shown === target ? target : `${target}|${shown}`;
    return `${bang}[[${inner}]]`;
  });
}

/** Build the Markdown string handed to Tiptap, plus the preserved envelope. */
export function documentToRichInput(raw) {
  const parts = splitDocument(raw);
  return { parts, editorMarkdown: encodeWikiLinks(protectMathBlocks(parts.titleLine + parts.body)) };
}

function normalizeBodyEnding(nextBody, originalBody) {
  const original = String(originalBody ?? '');
  const hadTrailingNewline = /\n$/.test(original);
  const trimmed = String(nextBody ?? '').replace(/\n+$/, '');
  if (!trimmed) return hadTrailingNewline && original.trim() ? '\n' : '';
  return hadTrailingNewline ? `${trimmed}\n` : trimmed;
}

/** Keep the YAML envelope outside Tiptap. The leading H1 belongs to the page. */
export function richOutputToDocument(raw, editorMarkdown) {
  const { frontmatter, titleLine, body } = splitDocument(raw);
  const decoded = restoreMathBlocks(decodeWikiLinks(editorMarkdown));
  const content = normalizeBodyEnding(decoded, titleLine + body);
  const lineEnding = raw.includes('\r\n') ? '\r\n' : '\n';
  return joinDocument({ frontmatter, body: content.replace(/\r?\n/g, lineEnding) });
}

/** Plain text for slash-command filtering and outline scans. */
export function stripMarkdownForSearch(markdown) {
  return String(markdown ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~[\]()!-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
