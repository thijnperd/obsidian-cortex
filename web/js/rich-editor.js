// Tiptap rich-text editor mounted into Notes Studio Live mode. Markdown stays
// authoritative: we load an encoded body, then serialize back through
// rich-markdown.js so frontmatter, headings and [[wikilinks]] survive intact.

import {
  Editor,
  StarterKit,
  Markdown,
  Highlight,
  TaskList,
  TaskItem,
  TableKit,
  Placeholder,
  Typography,
} from '../vendor/tiptap.bundle.js';
import {
  documentToRichInput,
  richOutputToDocument,
  encodeWikilinkHref,
  wikilinkTargetFromHref,
} from './rich-markdown.js';
import { key } from './platform.js';

function el(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    node.setAttribute(name, value === true ? '' : String(value));
  }
  return node;
}

const SLASH_COMMANDS = [
  { id: 'h1', label: 'Heading 1', hint: '#', run: (c) => c.toggleHeading({ level: 1 }) },
  { id: 'h2', label: 'Heading 2', hint: '##', run: (c) => c.toggleHeading({ level: 2 }) },
  { id: 'h3', label: 'Heading 3', hint: '###', run: (c) => c.toggleHeading({ level: 3 }) },
  { id: 'bullet', label: 'Bullet list', hint: '•', run: (c) => c.toggleBulletList() },
  { id: 'ordered', label: 'Numbered list', hint: '1.', run: (c) => c.toggleOrderedList() },
  { id: 'task', label: 'Task list', hint: '☑', run: (c) => c.toggleTaskList() },
  { id: 'quote', label: 'Blockquote', hint: '❝', run: (c) => c.toggleBlockquote() },
  { id: 'callout', label: 'Callout', hint: '[!NOTE]', callout: true },
  { id: 'codeblock', label: 'Code block', hint: '```', run: (c) => c.toggleCodeBlock() },
  { id: 'math', label: 'Math block', hint: '$$', math: true },
  { id: 'table', label: 'Table', hint: '3×3', run: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  { id: 'divider', label: 'Divider', hint: '---', run: (c) => c.setHorizontalRule() },
  { id: 'wikilink', label: 'Link to note', hint: '[[', wikilink: true },
];

const TOOLBAR_COMMANDS = {
  bold: (editor) => editor.chain().focus().toggleBold().run(),
  italic: (editor) => editor.chain().focus().toggleItalic().run(),
  strike: (editor) => editor.chain().focus().toggleStrike().run(),
  highlight: (editor) => editor.chain().focus().toggleHighlight().run(),
  code: (editor) => editor.chain().focus().toggleCode().run(),
  heading: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run(),
  h1: (editor) => editor.chain().focus().toggleHeading({ level: 1 }).run(),
  h2: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run(),
  h3: (editor) => editor.chain().focus().toggleHeading({ level: 3 }).run(),
  bullet: (editor) => editor.chain().focus().toggleBulletList().run(),
  ordered: (editor) => editor.chain().focus().toggleOrderedList().run(),
  task: (editor) => editor.chain().focus().toggleTaskList().run(),
  quote: (editor) => editor.chain().focus().toggleBlockquote().run(),
  codeblock: (editor) => editor.chain().focus().toggleCodeBlock().run(),
  divider: (editor) => editor.chain().focus().setHorizontalRule().run(),
  table: (editor) => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
};

function activeForCommand(editor, cmd) {
  if (!editor) return false;
  switch (cmd) {
    case 'bold': return editor.isActive('bold');
    case 'italic': return editor.isActive('italic');
    case 'strike': return editor.isActive('strike');
    case 'highlight': return editor.isActive('highlight');
    case 'code': return editor.isActive('code');
    case 'heading': return editor.isActive('heading', { level: 2 });
    case 'h1': return editor.isActive('heading', { level: 1 });
    case 'h2': return editor.isActive('heading', { level: 2 });
    case 'h3': return editor.isActive('heading', { level: 3 });
    case 'bullet': return editor.isActive('bulletList');
    case 'ordered': return editor.isActive('orderedList');
    case 'task': return editor.isActive('taskList');
    case 'quote': return editor.isActive('blockquote');
    case 'callout': return editor.isActive('blockquote');
    case 'codeblock': return editor.isActive('codeBlock');
    case 'math': return editor.isActive('codeBlock', { language: 'cortex-math' });
    case 'table': return editor.isActive('table');
    default: return false;
  }
}

/**
 * Mount Tiptap into `host` and bind the existing Studio toolbar buttons.
 * Returns a controller compatible with the old live editor contract.
 */
export function mountRichEditor(host, {
  raw = '',
  detail = null,
  toolbarEl = null,
  onInput = () => {},
  onSave = () => {},
  onOpenLink = () => {},
  getNotes = () => [],
  getTags = () => [],
} = {}) {
  if (!host) return null;
  const { editorMarkdown } = documentToRichInput(raw);
  let controller = null;
  let popup = null; // { kind, query, from, to, items, active }
  let destroyed = false;

  host.textContent = '';
  const shell = el('div', 'rich-editor');
  const surface = el('div', 'rich-surface');
  const bubbleEl = el('div', 'rich-bubble', { hidden: true, role: 'toolbar', 'aria-label': 'Selection formatting' });
  const popupEl = el('div', 'rich-popup', { hidden: true, role: 'listbox', 'aria-label': 'Insert' });
  const hintEl = el('p', 'editor-hint rich-editor-hint');
  hintEl.innerHTML = `Auto-saving enabled · <code>[[</code> link note · <code>/</code> commands · ${key('L')} task · ${key('S')} save · ${key('E')} cycle mode`;
  shell.append(surface, bubbleEl, popupEl, hintEl);
  host.appendChild(shell);

  const editor = new Editor({
    element: surface,
    // The strict CSP forbids injected inline <style> tags; the base rules live in styles.css.
    injectCSS: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          protocols: ['wikilink', 'wikilink-embed'],
        },
      }),
      Markdown.configure({
        markedOptions: { gfm: true, breaks: false },
        indentation: { style: 'space', size: 2 },
      }),
      Highlight,
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: false } }),
      Placeholder.configure({
        placeholder: 'Start writing… Type / for commands, or [[ to link a note.',
      }),
      Typography,
    ],
    content: editorMarkdown,
    contentType: 'markdown',
    editorProps: {
      attributes: {
        class: 'rich-editor-content tiptap-prose',
        spellcheck: 'true',
        'aria-label': 'Note content',
      },
      handleKeyDown(view, event) {
        return handleEditorKeyDown(event);
      },
    },
    onUpdate() {
      if (destroyed || !controller) return;
      syncToolbarState();
      updateBubble();
      onInput(controller.getValue());
    },
    onSelectionUpdate() {
      if (destroyed) return;
      syncToolbarState();
      window.clearTimeout(selectionTimer);
      selectionTimer = window.setTimeout(() => {
        if (!destroyed) {
          updateTriggerFromSelection();
          updateBubble();
        }
      }, 30);
    },
    onBlur() {
      window.clearTimeout(selectionTimer);
      bubbleEl.hidden = true;
    },
  });

  let selectionTimer = 0;

  const BUBBLE_ACTIONS = {
    bold: { label: 'B', title: 'Bold', run: () => editor.chain().focus().toggleBold().run() },
    italic: { label: 'I', title: 'Italic', run: () => editor.chain().focus().toggleItalic().run() },
    strike: { label: 'S', title: 'Strikethrough', run: () => editor.chain().focus().toggleStrike().run() },
    code: { label: '</>', title: 'Inline code', run: () => editor.chain().focus().toggleCode().run() },
    highlight: { label: 'Mark', title: 'Highlight', run: () => editor.chain().focus().toggleHighlight().run() },
    wikilink: { label: '[[ ]]', title: 'Link to note' },
  };

  Object.entries(BUBBLE_ACTIONS).forEach(([cmd, action]) => {
    const button = el('button', 'rich-bubble-btn', {
      type: 'button',
      'data-bubble-cmd': cmd,
      title: action.title,
      'aria-label': action.title,
      'aria-pressed': 'false',
    });
    button.textContent = action.label;
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => {
      if (cmd === 'wikilink') {
        bubbleEl.hidden = true;
        insertEmptyWikilink();
        return;
      }
      action.run();
      updateBubble();
    });
    bubbleEl.appendChild(button);
  });

  function updateBubble() {
    if (destroyed || !editor || editor.state.selection.empty) {
      bubbleEl.hidden = true;
      return;
    }
    const { from, to } = editor.state.selection;
    let start = null;
    let end = null;
    try {
      start = editor.view.coordsAtPos(from);
      end = editor.view.coordsAtPos(to);
    } catch {
      start = null;
    }
    if (!start || !end || Math.abs(start.top - end.top) > 72) {
      bubbleEl.hidden = true;
      return;
    }
    const shellRect = shell.getBoundingClientRect();
    const assumedWidth = Math.min(236, Math.max(188, shellRect.width - 16));
    const center = (start.left + end.right) / 2 - shellRect.left;
    const left = Math.max(8, Math.min(shellRect.width - assumedWidth - 8, center - assumedWidth / 2));
    let top = start.top - shellRect.top - 46;
    if (top < 8) top = end.bottom - shellRect.top + 8;
    bubbleEl.style.setProperty('--bubble-left', `${Math.round(left)}px`);
    bubbleEl.style.setProperty('--bubble-top', `${Math.round(top)}px`);
    bubbleEl.querySelectorAll('[data-bubble-cmd]').forEach((button) => {
      const active = activeForCommand(editor, button.dataset.bubbleCmd);
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    bubbleEl.hidden = false;
  }

  function currentRaw() {
    return richOutputToDocument(raw, editor.getMarkdown());
  }

  function syncToolbarState() {
    if (!toolbarEl) return;
    toolbarEl.querySelectorAll('[data-edit-cmd]').forEach((button) => {
      const active = activeForCommand(editor, button.dataset.editCmd);
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function caretRect() {
    try {
      const coords = editor.view.coordsAtPos(editor.state.selection.from);
      return coords;
    } catch {
      return null;
    }
  }

  function positionPopup() {
    const shellRect = shell.getBoundingClientRect();
    const coords = caretRect();
    const width = Math.min(320, Math.max(220, shellRect.width - 24));
    let left = 16;
    let top = 64;
    if (coords) {
      left = Math.max(8, Math.min(shellRect.width - width - 8, coords.left - shellRect.left));
      top = coords.bottom - shellRect.top + 6;
      if (shellRect.bottom - coords.bottom < 260) {
        top = Math.max(8, coords.top - shellRect.top - 246);
      }
    }
    popupEl.style.setProperty('--popup-left', `${Math.round(left)}px`);
    popupEl.style.setProperty('--popup-top', `${Math.round(top)}px`);
    popupEl.style.setProperty('--popup-width', `${Math.round(width)}px`);
  }

  function closePopup() {
    popup = null;
    popupEl.hidden = true;
    popupEl.textContent = '';
  }

  function renderPopup() {
    if (!popup) {
      closePopup();
      return;
    }
    popupEl.textContent = '';
    if (!popup.items.length) {
      const empty = el('div', 'rich-popup-empty');
      empty.textContent = popup.kind === 'wikilink' ? 'No matching notes' : 'No matching commands';
      popupEl.appendChild(empty);
    } else {
      popup.items.forEach((item, index) => {
        const button = el('button', `rich-popup-item${index === popup.active ? ' is-active' : ''}`, {
          type: 'button',
          role: 'option',
          'aria-selected': index === popup.active ? 'true' : 'false',
        });
        const icon = el('span', 'rich-popup-icon');
        icon.textContent = popup.kind === 'wikilink' ? (item.kind === 'pdf' ? 'PDF' : '#') : (item.hint || '/');
        const label = el('span', 'rich-popup-label');
        label.textContent = popup.kind === 'wikilink' ? item.title : item.label;
        button.append(icon, label);
        if (popup.kind === 'wikilink' && item.folder) {
          const meta = el('span', 'rich-popup-meta');
          meta.textContent = item.folder;
          button.appendChild(meta);
        }
        button.addEventListener('mousedown', (event) => event.preventDefault());
        button.addEventListener('click', () => choosePopupItem(index));
        popupEl.appendChild(button);
      });
    }
    popupEl.hidden = false;
    popupEl.setAttribute('aria-label', popup.kind === 'wikilink' ? 'Link to note' : 'Insert block');
    positionPopup();
  }

  function openPopup(next) {
    popup = { ...next, active: 0 };
    bubbleEl.hidden = true;
    renderPopup();
  }

  function filterWikiItems(query) {
    const q = String(query || '').trim().toLowerCase();
    const notes = (getNotes() || [])
      .filter((note) => note && note.id && (!detail || note.id !== detail.id))
      .filter((note) => !q
        || note.title.toLowerCase().includes(q)
        || note.id.toLowerCase().includes(q)
        || (note.folder || '').toLowerCase().includes(q));
    return notes
      .sort((a, b) => {
        const aStarts = q && a.title.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = q && b.title.toLowerCase().startsWith(q) ? 0 : 1;
        return aStarts - bStarts || a.title.localeCompare(b.title);
      })
      .slice(0, 9);
  }

  function updateTriggerFromSelection({ force = false } = {}) {
    if (!editor || destroyed) return;
    const { from, to, empty, $from } = editor.state.selection;
    if (!empty) {
      closePopup();
      return;
    }
    let textBefore = '';
    try {
      textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
    } catch {
      closePopup();
      return;
    }
    const slash = /(?:^|\s)(\/([a-z0-9-]{0,18}))$/i.exec(textBefore);
    if (slash) {
      if (!force && !slash[1].length) {
        // A lone slash is still a valid trigger.
      }
      const token = slash[1];
      const query = slash[2].toLowerCase();
      const items = SLASH_COMMANDS.filter((cmd) =>
        !query || cmd.label.toLowerCase().includes(query) || cmd.id.startsWith(query));
      if (items.length) {
        const start = from - token.length;
        const same = popup && popup.kind === 'slash' && popup.from === start && popup.to === from;
        if (same) popup.items = items;
        else openPopup({ kind: 'slash', query, from: start, to: from, items });
        if (same && popup.active >= items.length) popup.active = 0;
        return;
      }
    }
    const openIdx = textBefore.lastIndexOf('[[');
    if (openIdx >= 0) {
      const after = textBefore.slice(openIdx + 2);
      if (!after.includes(']]') && after.length <= 64) {
        const query = after.split('|')[0];
        const items = filterWikiItems(query);
        const start = $from.start() + openIdx;
        const end = $from.start() + $from.parentOffset;
        const same = popup && popup.kind === 'wikilink' && popup.from === start && popup.to === end;
        if (same) popup.items = items;
        else openPopup({ kind: 'wikilink', query, from: start, to: end, items });
        if (same && popup.active >= items.length) popup.active = 0;
        return;
      }
    }
    if (popup) {
      closePopup();
    } else if (force) {
      closePopup();
    }
  }

  function wikiAlias(note) {
    const title = String(note.title || '').trim();
    const id = String(note.id || '').trim();
    const bare = id.replace(/\.pdf$/i, '');
    return title && title !== id && title !== bare ? title : '';
  }

  function insertRichWikilink(note, range = null) {
    if (!note) return;
    const alias = wikiAlias(note);
    const text = alias || note.id;
    const href = encodeWikilinkHref(note.id, false);
    let chain = editor.chain().focus();
    if (range) chain = chain.deleteRange({ from: range.from, to: range.to });
    chain.insertContent({
      type: 'text',
      text,
      marks: [{ type: 'link', attrs: { href, target: null, rel: null, class: null } }],
    }).run();
    closePopup();
    onInput(currentRaw());
  }

  function insertEmptyWikilink(range = null) {
    const { from, to } = editor.state.selection;
    const removeFrom = range ? range.from : from;
    const removeTo = range ? range.to : to;
    editor.chain().focus().deleteRange({ from: removeFrom, to: removeTo }).insertContent('[[]]').run();
    const inside = editor.state.selection.from - 2;
    editor.commands.setTextSelection(inside);
    updateTriggerFromSelection({ force: true });
  }

  function insertCallout(range = null) {
    let chain = editor.chain().focus();
    if (range) chain = chain.deleteRange({ from: range.from, to: range.to });
    if (!editor.isActive('blockquote')) chain = chain.toggleBlockquote();
    chain.insertContent('[!NOTE] ').run();
    closePopup();
    onInput(currentRaw());
  }

  function insertMath(range = null) {
    let chain = editor.chain().focus();
    if (range) chain = chain.deleteRange({ from: range.from, to: range.to });
    chain.insertContent({
      type: 'codeBlock',
      attrs: { language: 'cortex-math' },
      content: [{ type: 'text', text: 'E = mc^2' }],
    }).run();
    closePopup();
    onInput(currentRaw());
  }

  function choosePopupItem(index) {
    if (!popup) return;
    const item = popup.items[index];
    if (!item) return;
    if (popup.kind === 'wikilink') {
      insertRichWikilink(item, { from: popup.from, to: popup.to });
      return;
    }
    const range = { from: popup.from, to: popup.to };
    closePopup();
    if (item.wikilink) {
      insertEmptyWikilink(range);
      return;
    }
    if (item.callout) {
      insertCallout(range);
      return;
    }
    if (item.math) {
      insertMath(range);
      return;
    }
    editor.chain().focus().deleteRange(range).run();
    item.run(editor.chain().focus())?.run?.();
    onInput(currentRaw());
  }

  function handleEditorKeyDown(event) {
    const modKey = event.metaKey || event.ctrlKey;
    if (modKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      onSave();
      return true;
    }
    if (!popup) return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      closePopup();
      return true;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!popup.items.length) return false;
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      popup.active = (popup.active + delta + popup.items.length) % popup.items.length;
      renderPopup();
      return true;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      if (!popup.items.length) return false;
      event.preventDefault();
      choosePopupItem(popup.active);
      return true;
    }
    return false;
  }

  function runToolbarCommand(cmd) {
    if (!cmd || !editor) return;
    if (cmd === 'slash') {
      const { from, to } = editor.state.selection;
      editor.commands.focus();
      const start = editor.state.selection.from;
      closePopup();
      popup = { kind: 'slash', query: '', from: start, to: start, items: [...SLASH_COMMANDS], active: 0 };
      renderPopup();
      return;
    }
    if (cmd === 'wikilink') {
      insertEmptyWikilink();
      return;
    }
    if (cmd === 'math') {
      insertMath();
      return;
    }
    if (cmd === 'callout') {
      insertCallout();
      return;
    }
    if (TOOLBAR_COMMANDS[cmd]) {
      closePopup();
      TOOLBAR_COMMANDS[cmd](editor);
      syncToolbarState();
      return;
    }
    const { from, to } = editor.state.selection;
    if (cmd === 'today') {
      const today = new Date().toISOString().slice(0, 10);
      editor.chain().focus().deleteRange({ from, to }).insertContent(`[[${today}]]`).run();
    }
  }

  function onToolbarMouseDown(event) {
    if (event.target.closest('[data-edit-cmd]')) event.preventDefault();
  }

  function onToolbarClick(event) {
    const button = event.target.closest('[data-edit-cmd]');
    if (!button || !toolbarEl?.contains(button)) return;
    runToolbarCommand(button.dataset.editCmd);
  }

  if (toolbarEl) {
    toolbarEl.addEventListener('mousedown', onToolbarMouseDown);
    toolbarEl.addEventListener('click', onToolbarClick);
  }

  function onSurfaceClick(event) {
    const anchor = event.target.closest('a[href]');
    if (!anchor) return;
    const wiki = wikilinkTargetFromHref(anchor.getAttribute('href'));
    if (wiki) {
      event.preventDefault();
      onOpenLink(wiki.target, anchor);
      return;
    }
    const href = anchor.getAttribute('href') || '';
    if (/^https?:/i.test(href)) {
      event.preventDefault();
      window.open(href, '_blank', 'noopener,noreferrer');
    }
  }

  function onSurfaceInput() {
    updateTriggerFromSelection();
  }

  function onDocumentMouseDown(event) {
    if (popup && !shell.contains(event.target) && !(toolbarEl && toolbarEl.contains(event.target))) {
      closePopup();
    }
  }

  surface.addEventListener('click', onSurfaceClick);
  surface.addEventListener('input', onSurfaceInput);
  surface.addEventListener('keyup', (event) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) updateTriggerFromSelection();
  });
  document.addEventListener('mousedown', onDocumentMouseDown);

  controller = {
    editor,
    getValue: currentRaw,
    focus() {
      editor.commands.focus();
    },
    scrollToHeading(needle, headingIndex) {
      const targets = [...surface.querySelectorAll('h1, h2, h3, h4')];
      return targets[headingIndex] || null;
    },
    destroy() {
      destroyed = true;
      window.clearTimeout(selectionTimer);
      document.removeEventListener('mousedown', onDocumentMouseDown);
      if (toolbarEl) {
        toolbarEl.removeEventListener('mousedown', onToolbarMouseDown);
        toolbarEl.removeEventListener('click', onToolbarClick);
        toolbarEl.querySelectorAll('[data-edit-cmd]').forEach((button) => {
          button.classList.remove('is-active');
          button.setAttribute('aria-pressed', 'false');
        });
      }
      closePopup();
      bubbleEl.hidden = true;
      try {
        editor.destroy();
      } catch {
        /* ignore teardown error */
      }
    },
  };

  syncToolbarState();
  return controller;
}
