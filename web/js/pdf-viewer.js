// Native pdf.js viewer for Cortex PDF source notes: canvas pages, selectable
// text layer, passage/page marks, and links from marks to Markdown notes.

import { getDocument, GlobalWorkerOptions, TextLayer } from '../vendor/pdfjs/pdf.min.mjs';
import {
  normalizeMarks,
  rectsFromClientRects,
  textMark,
  wholePageMark,
  markLabel,
} from './pdf-marks.js';

GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const CMAP_URL = new URL('../vendor/pdfjs/cmaps/', import.meta.url).href;
const STANDARD_FONTS_URL = new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).href;

function h(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    node.setAttribute(name, value === true ? '' : String(value));
  }
  return node;
}

function setVar(node, name, value) {
  node.style.setProperty(name, value);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Mount the PDF.js reader. Returns immediately with a controller; `ready`
 * resolves after the document, marks and first pages are loaded.
 */
export function mountPdfViewer(container, {
  pdfId = '',
  loadBytes = async () => new ArrayBuffer(0),
  loadMarks = async () => ({ pages: null, marks: [] }),
  saveMarks = async () => {},
  getMarkdownNotes = () => [],
  linkMark = async () => ({}),
  onOpenNote = () => {},
  onToast = () => {},
} = {}) {
  if (!container) return { ready: Promise.resolve(), destroy() {}, goToPage() {} };

  let destroyed = false;
  let pdfDoc = null;
  let numPages = 0;
  let baseScale = 1;
  let fitWidthAtBase = 1;
  let zoom = 1;
  let currentPage = 1;
  let marks = [];
  let selectedMarkId = null;
  let pendingSelection = null;
  let openLinkForMark = null;
  let marksPaneOpen = false;
  let saveChain = Promise.resolve();
  let resizeTimer = 0;
  let selectionTimer = 0;
  const pageStates = new Map();
  let intersectionObserver = null;
  const cleanups = [];

  container.textContent = '';
  const viewer = h('div', 'pdf-viewer');
  const loading = h('div', 'pdf-loading');
  loading.textContent = 'Loading PDF source…';
  viewer.appendChild(loading);
  container.appendChild(viewer);

  const toolbar = h('div', 'pdf-toolbar', { role: 'toolbar', 'aria-label': 'PDF reader controls' });
  const pageGroup = h('div', 'pdf-tool-group');
  const prevBtn = h('button', 'pdf-tool-btn', { type: 'button', title: 'Previous page', 'aria-label': 'Previous page' });
  prevBtn.textContent = '‹';
  const pageInput = h('input', 'pdf-page-input', {
    type: 'number', min: '1', value: '1', inputmode: 'numeric', 'aria-label': 'Page number',
  });
  const pageTotal = h('span', 'pdf-page-total');
  pageTotal.textContent = '/ 0';
  const nextBtn = h('button', 'pdf-tool-btn', { type: 'button', title: 'Next page', 'aria-label': 'Next page' });
  nextBtn.textContent = '›';
  pageGroup.append(prevBtn, pageInput, pageTotal, nextBtn);

  const zoomGroup = h('div', 'pdf-tool-group');
  const zoomOutBtn = h('button', 'pdf-tool-btn', { type: 'button', title: 'Zoom out', 'aria-label': 'Zoom out' });
  zoomOutBtn.textContent = '−';
  const zoomLabel = h('span', 'pdf-zoom-label');
  zoomLabel.textContent = '100%';
  const zoomInBtn = h('button', 'pdf-tool-btn', { type: 'button', title: 'Zoom in', 'aria-label': 'Zoom in' });
  zoomInBtn.textContent = '+';
  const fitBtn = h('button', 'pdf-tool-btn pdf-tool-text', { type: 'button', title: 'Fit page width' });
  fitBtn.textContent = 'Fit';
  zoomGroup.append(zoomOutBtn, zoomLabel, zoomInBtn, fitBtn);

  const markGroup = h('div', 'pdf-tool-group');
  const markPageBtn = h('button', 'pdf-tool-btn pdf-tool-text', { type: 'button', title: 'Mark the current page' });
  markPageBtn.textContent = 'Mark page';
  const marksToggleBtn = h('button', 'pdf-tool-btn pdf-tool-text', { type: 'button', 'aria-expanded': 'false', title: 'Show marks and citations' });
  const marksBtnLabel = h('span');
  marksBtnLabel.textContent = 'Marks';
  const marksCountBadge = h('span', 'pdf-mark-count');
  marksCountBadge.textContent = '0';
  marksToggleBtn.append(marksBtnLabel, marksCountBadge);
  markGroup.append(markPageBtn, marksToggleBtn);

  toolbar.append(pageGroup, zoomGroup, markGroup);

  const body = h('div', 'pdf-body');
  const pagesHost = h('div', 'pdf-pages', { tabindex: '0', 'aria-label': 'PDF pages' });
  const marksPane = h('aside', 'pdf-marks-pane', { hidden: true, 'aria-label': 'PDF marks' });
  const marksHead = h('div', 'pdf-marks-head');
  const marksTitle = h('h3');
  marksTitle.textContent = 'Marks & citations';
  const marksClose = h('button', 'pdf-tool-btn', { type: 'button', 'aria-label': 'Close marks pane', title: 'Close marks' });
  marksClose.textContent = '×';
  marksHead.append(marksTitle, marksClose);
  const marksList = h('div', 'pdf-marks-list');
  marksPane.append(marksHead, marksList);
  body.append(pagesHost, marksPane);

  const selectionBar = h('div', 'pdf-selection-bar', { hidden: true, role: 'toolbar', 'aria-label': 'Passage actions' });
  const selectionLabel = h('span', 'pdf-selection-label');
  selectionLabel.textContent = 'Passage selected';
  const markSelectionBtn = h('button', 'btn btn-primary pdf-selection-btn', { type: 'button' });
  markSelectionBtn.textContent = 'Mark passage';
  const markCiteBtn = h('button', 'btn pdf-selection-btn', { type: 'button' });
  markCiteBtn.textContent = 'Mark & cite';
  const clearSelectionBtn = h('button', 'pdf-tool-btn', { type: 'button', 'aria-label': 'Clear selection', title: 'Clear selection' });
  clearSelectionBtn.textContent = '×';
  selectionBar.append(selectionLabel, markSelectionBtn, markCiteBtn, clearSelectionBtn);

  viewer.append(toolbar, body, selectionBar);

  function setLoading(text) {
    loading.textContent = text;
    loading.hidden = !text;
  }

  function showFatal(message) {
    setLoading('');
    const error = h('div', 'pdf-error', { role: 'alert' });
    const title = h('strong');
    title.textContent = 'Could not open this PDF';
    const detail = h('p');
    detail.textContent = message || 'The file may be missing or damaged.';
    error.append(title, detail);
    pagesHost.appendChild(error);
  }

  function effectiveScale() {
    return baseScale * zoom;
  }

  function updateToolbar() {
    pageInput.max = String(Math.max(1, numPages));
    pageInput.value = String(currentPage);
    pageTotal.textContent = `/ ${numPages}`;
    prevBtn.disabled = currentPage <= 1;
    nextBtn.disabled = currentPage >= numPages;
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    marksCountBadge.textContent = String(marks.length);
    marksToggleBtn.setAttribute('aria-expanded', String(marksPaneOpen));
    marksToggleBtn.classList.toggle('is-active', marksPaneOpen);
  }

  function persistMarks(nextMarks) {
    const snapshot = nextMarks.map((mark) => ({ ...mark, rects: (mark.rects || []).map((r) => ({ ...r })) }));
    saveChain = saveChain
      .catch(() => {})
      .then(async () => {
        await saveMarks(snapshot, numPages);
      })
      .catch((error) => {
        if (!destroyed) onToast(error?.message || 'Could not save PDF marks');
      });
    return saveChain;
  }

  function updateMarks(nextMarks, { persist = true } = {}) {
    marks = normalizeMarks(nextMarks);
    if (selectedMarkId && !marks.some((mark) => mark.id === selectedMarkId)) selectedMarkId = null;
    renderMarksOnPages();
    renderMarksPane();
    updateToolbar();
    if (persist) persistMarks(marks);
  }

  function pageStateList() {
    return [...pageStates.values()];
  }

  function clearMarkLayers() {
    for (const state of pageStates.values()) {
      state.markLayer.textContent = '';
    }
  }

  function renderMarksOnPages() {
    clearMarkLayers();
    for (const mark of marks) {
      const state = pageStates.get(mark.page);
      if (!state) continue;
      const selected = mark.id === selectedMarkId;
      if (mark.wholePage) {
        const pageMark = h('button', `pdf-mark-page${selected ? ' is-selected' : ''}`, {
          type: 'button',
          title: `Whole-page mark · page ${mark.page}`,
          'aria-label': `Whole-page mark on page ${mark.page}`,
        });
        const tag = h('span');
        tag.textContent = `Page ${mark.page} marked`;
        pageMark.appendChild(tag);
        pageMark.addEventListener('click', (event) => {
          event.stopPropagation();
          selectMark(mark.id, { openPane: true });
        });
        state.markLayer.appendChild(pageMark);
        continue;
      }
      for (const rect of mark.rects || []) {
        const box = h('button', `pdf-mark-rect${selected ? ' is-selected' : ''}`, {
          type: 'button',
          title: markLabel(mark),
          'aria-label': `Marked passage: ${markLabel(mark)}`,
        });
        setVar(box, '--mx', `${(rect.x * 100).toFixed(3)}%`);
        setVar(box, '--my', `${(rect.y * 100).toFixed(3)}%`);
        setVar(box, '--mw', `${(rect.w * 100).toFixed(3)}%`);
        setVar(box, '--mh', `${(rect.h * 100).toFixed(3)}%`);
        box.addEventListener('click', (event) => {
          event.stopPropagation();
          selectMark(mark.id, { openPane: true });
        });
        state.markLayer.appendChild(box);
      }
    }
  }

  function selectMark(id, { openPane = false, scroll = false } = {}) {
    selectedMarkId = id;
    if (openPane) setMarksPaneOpen(true);
    renderMarksOnPages();
    renderMarksPane();
    if (scroll) {
      marksList.querySelector(`[data-mark-card="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  }

  function setMarksPaneOpen(open) {
    marksPaneOpen = Boolean(open);
    marksPane.hidden = !marksPaneOpen;
    viewer.classList.toggle('has-marks-pane', marksPaneOpen);
    updateToolbar();
  }

  function findNoteTitle(id) {
    const note = (getMarkdownNotes() || []).find((item) => item.id === id);
    return note?.title || id;
  }

  function renderMarksPane() {
    marksList.textContent = '';
    if (!marks.length) {
      const empty = h('p', 'pdf-marks-empty');
      empty.textContent = 'No marks yet. Select a passage in the PDF and choose “Mark passage”, or mark a whole page.';
      marksList.appendChild(empty);
      return;
    }
    const ordered = [...marks].sort((a, b) => a.page - b.page || String(a.createdAt).localeCompare(String(b.createdAt)));
    for (const mark of ordered) {
      const card = h('article', `pdf-mark-card${mark.id === selectedMarkId ? ' is-selected' : ''}`, {
        'data-mark-card': mark.id,
      });
      const top = h('div', 'pdf-mark-card-top');
      const pageBtn = h('button', 'pdf-mark-page-chip', { type: 'button', title: `Go to page ${mark.page}` });
      pageBtn.textContent = `p. ${mark.page}`;
      pageBtn.addEventListener('click', () => goToPage(mark.page));
      top.appendChild(pageBtn);
      if (mark.wholePage) {
        const whole = h('span', 'pdf-mark-kind');
        whole.textContent = 'Whole page';
        top.appendChild(whole);
      }
      if (mark.noteId) {
        const linked = h('button', 'pdf-mark-note-chip', { type: 'button', title: `Open linked note ${findNoteTitle(mark.noteId)}` });
        linked.textContent = `↗ ${findNoteTitle(mark.noteId)}`;
        linked.addEventListener('click', () => onOpenNote(mark.noteId));
        top.appendChild(linked);
      }
      card.appendChild(top);

      if (mark.quote) {
        const quote = h('blockquote', 'pdf-mark-quote');
        quote.textContent = mark.quote;
        card.appendChild(quote);
      }

      const actions = h('div', 'pdf-mark-actions');
      const linkBtn = h('button', 'text-button pdf-mark-action', { type: 'button' });
      linkBtn.textContent = mark.noteId ? 'Cite in another note' : 'Link to note';
      linkBtn.addEventListener('click', () => {
        openLinkForMark = openLinkForMark === mark.id ? null : mark.id;
        renderMarksPane();
        if (openLinkForMark) {
          const form = marksList.querySelector(`[data-mark-card="${CSS.escape(mark.id)}"] .pdf-link-form`);
          form?.querySelector('select, input')?.focus();
        }
      });
      const removeBtn = h('button', 'text-button pdf-mark-action is-danger', { type: 'button' });
      removeBtn.textContent = 'Remove mark';
      removeBtn.addEventListener('click', () => {
        updateMarks(marks.filter((item) => item.id !== mark.id));
        if (openLinkForMark === mark.id) openLinkForMark = null;
        onToast('Mark removed');
      });
      actions.append(linkBtn, removeBtn);
      if (mark.noteId) {
        const unlinkBtn = h('button', 'text-button pdf-mark-action', { type: 'button' });
        unlinkBtn.textContent = 'Unlink';
        unlinkBtn.title = 'Remove the link from this mark; the citation in the note stays';
        unlinkBtn.addEventListener('click', () => {
          updateMarks(marks.map((item) => (item.id === mark.id ? { ...item, noteId: null } : item)));
          onToast('Mark unlinked');
        });
        actions.appendChild(unlinkBtn);
      }
      card.appendChild(actions);

      if (openLinkForMark === mark.id) {
        card.appendChild(buildLinkForm(mark));
      }
      marksList.appendChild(card);
    }
  }

  function buildLinkForm(mark) {
    const form = h('form', 'pdf-link-form');
    const noteOptions = (getMarkdownNotes() || [])
      .filter((note) => note && note.kind !== 'pdf')
      .sort((a, b) => String(a.title).localeCompare(String(b.title)));
    const select = h('select', 'pdf-link-select', { 'aria-label': 'Note to cite this mark in' });
    const newOption = h('option', '', { value: '__new__' });
    newOption.textContent = '+ New note from this mark';
    select.appendChild(newOption);
    for (const note of noteOptions) {
      const option = h('option', '', { value: note.id });
      option.textContent = `${note.title}${note.folder ? ` — ${note.folder}` : ''}`;
      select.appendChild(option);
    }
    if (mark.noteId && noteOptions.some((note) => note.id === mark.noteId)) select.value = mark.noteId;
    const titleInput = h('input', 'pdf-link-new-title', {
      type: 'text', placeholder: 'New note title', 'aria-label': 'New note title', maxlength: '120',
    });
    titleInput.hidden = select.value !== '__new__';
    const submit = h('button', 'btn btn-primary pdf-link-submit', { type: 'submit' });
    submit.textContent = 'Add citation';
    const cancel = h('button', 'btn pdf-link-cancel', { type: 'button' });
    cancel.textContent = 'Cancel';
    select.addEventListener('change', () => {
      titleInput.hidden = select.value !== '__new__';
      if (!titleInput.hidden) titleInput.focus();
    });
    cancel.addEventListener('click', () => {
      openLinkForMark = null;
      renderMarksPane();
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const isNew = select.value === '__new__';
      const newTitle = titleInput.value.trim();
      if (isNew && !newTitle) {
        titleInput.focus();
        onToast('Give the new note a title');
        return;
      }
      submit.disabled = true;
      submit.textContent = 'Linking…';
      try {
        const result = await linkMark(mark, isNew ? { newTitle } : { noteId: select.value });
        const linkedId = result?.noteId || (isNew ? null : select.value);
        if (linkedId) {
          updateMarks(marks.map((item) => (item.id === mark.id ? { ...item, noteId: linkedId } : item)));
        }
        openLinkForMark = null;
        renderMarksPane();
        renderMarksOnPages();
        if (result?.title) {
          onToast(result.added === false
            ? `Citation already present in “${result.title}”`
            : `Citation added to “${result.title}”`);
        }
      } catch (error) {
        onToast(error?.message || 'Could not link this mark to a note');
        submit.disabled = false;
        submit.textContent = 'Add citation';
      }
    });
    form.append(select, titleInput, submit, cancel);
    return form;
  }

  function clearPage(state) {
    if (state.task) {
      try { state.task.cancel(); } catch { /* ignore */ }
      state.task = null;
    }
    const ctx = state.canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, state.canvas.width, state.canvas.height);
    state.textLayerEl.textContent = '';
    state.renderedScale = 0;
    state.rendered = false;
  }

  async function renderPage(state) {
    if (destroyed || !pdfDoc) return;
    const scale = effectiveScale();
    if (state.rendered && Math.abs(state.renderedScale - scale) < 0.002) return;
    state.renderGen = (state.renderGen || 0) + 1;
    const gen = state.renderGen;
    clearPage(state);
    state.renderGen = gen;
    try {
      const page = await pdfDoc.getPage(state.number);
      if (destroyed || state.renderGen !== gen) return;
      const viewport = page.getViewport({ scale });
      const width = Math.max(1, Math.floor(viewport.width));
      const height = Math.max(1, Math.floor(viewport.height));
      const outputScale = Math.min(window.devicePixelRatio || 1, 2);
      setVar(state.el, '--page-w', `${width}px`);
      setVar(state.el, '--page-h', `${height}px`);
      state.canvas.width = Math.floor(width * outputScale);
      state.canvas.height = Math.floor(height * outputScale);
      state.canvas.style.width = `${width}px`;
      state.canvas.style.height = `${height}px`;
      const ctx = state.canvas.getContext('2d', { alpha: false });
      const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
      const task = page.render({ canvas: state.canvas, canvasContext: ctx, viewport, transform });
      state.task = task;
      await task.promise;
      if (state.task === task) state.task = null;
      if (destroyed || state.renderGen !== gen) return;

      const layer = state.textLayerEl;
      layer.textContent = '';
      layer.style.setProperty('--total-scale-factor', String(viewport.scale));
      layer.style.setProperty('--scale-round-x', '1px');
      layer.style.setProperty('--scale-round-y', '1px');
      layer.style.setProperty('--scale-factor', String(viewport.scale));
      const textLayer = new TextLayer({
        textContentSource: page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }),
        container: layer,
        viewport,
      });
      try {
        await textLayer.render();
      } catch (error) {
        if (error?.name !== 'AbortException') throw error;
      }
      state.rendered = true;
      state.renderedScale = scale;
      renderMarksOnPages();
    } catch (error) {
      if (state.renderGen === gen && error?.name !== 'RenderingCancelledException' && error?.name !== 'AbortException') {
        state.canvas.setAttribute('aria-label', `Page ${state.number} could not be rendered`);
      }
    } finally {
      if (state.renderGen === gen) state.task = null;
    }
  }

  function observePages() {
    if (intersectionObserver) intersectionObserver.disconnect();
    if (!('IntersectionObserver' in window)) {
      for (const state of pageStates.values()) renderPage(state);
      return;
    }
    intersectionObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const state = pageStates.get(Number(entry.target.dataset.page));
        if (!state) continue;
        if (entry.isIntersecting) renderPage(state);
      }
    }, { root: pagesHost, rootMargin: '600px 0px' });
    for (const state of pageStates.values()) intersectionObserver.observe(state.el);
  }

  function buildPageElements() {
    pagesHost.textContent = '';
    for (const state of pageStates.values()) clearPage(state);
    pageStates.clear();
    const fitScale = computeFitScale();
    baseScale = fitScale;
    fitWidthAtBase = fitScale;
    const scale = effectiveScale();
    for (let number = 1; number <= numPages; number += 1) {
      const pageEl = h('section', 'pdf-page', {
        'data-page': String(number),
        'aria-label': `Page ${number} of ${numPages}`,
      });
      setVar(pageEl, '--page-w', `${Math.floor(stateBaseWidth(number) * scale)}px`);
      setVar(pageEl, '--page-h', `${Math.floor(stateBaseHeight(number) * scale)}px`);
      const canvas = h('canvas', 'pdf-canvas');
      const textLayerEl = h('div', 'pdf-text-layer textLayer');
      const markLayer = h('div', 'pdf-mark-layer');
      pageEl.append(canvas, markLayer, textLayerEl);
      pagesHost.appendChild(pageEl);
      pageStates.set(number, {
        number,
        el: pageEl,
        canvas,
        textLayerEl,
        markLayer,
        rendered: false,
        renderGen: 0,
        task: null,
        renderedScale: 0,
        baseWidth: stateBaseWidth(number),
        baseHeight: stateBaseHeight(number),
      });
    }
    observePages();
    renderMarksOnPages();
    updateToolbar();
  }

  const pageBaseSizes = new Map();
  function stateBaseWidth(number) {
    return pageBaseSizes.get(number)?.width || 612;
  }
  function stateBaseHeight(number) {
    return pageBaseSizes.get(number)?.height || 792;
  }

  function computeFitScale() {
    const maxBaseWidth = Math.max(1, ...[...pageBaseSizes.values()].map((size) => size.width));
    const available = Math.max(240, pagesHost.clientWidth - 28);
    return clamp(available / maxBaseWidth, 0.35, 3);
  }

  async function applyScale({ keepPage = true } = {}) {
    if (!pdfDoc) return;
    const scale = effectiveScale();
    if (keepPage) currentPage = currentPage || 1;
    for (const state of pageStates.values()) {
      clearPage(state);
      setVar(state.el, '--page-w', `${Math.floor(state.baseWidth * scale)}px`);
      setVar(state.el, '--page-h', `${Math.floor(state.baseHeight * scale)}px`);
    }
    updateToolbar();
    const target = pageStates.get(currentPage);
    if (target) scrollToPage(target);
    for (const state of pageStates.values()) {
      if (state.el.getBoundingClientRect().top < pagesHost.getBoundingClientRect().bottom + 600) {
        renderPage(state);
      }
    }
  }

  function refreshFitBase() {
    if (!pdfDoc) return;
    const fit = computeFitScale();
    fitWidthAtBase = fit;
    baseScale = fit;
  }

  // scrollIntoView also scrolls the enclosing note and hides the toolbar.
  function scrollToPage(state, smooth = false) {
    const top = pagesHost.scrollTop + state.el.getBoundingClientRect().top - pagesHost.getBoundingClientRect().top;
    const animate = smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    pagesHost.scrollTo({ top, behavior: animate ? 'smooth' : 'auto' });
  }

  function goToPage(page, { smooth = false } = {}) {
    readyPromise.then(() => {
      if (destroyed) return;
      const target = clamp(Number.parseInt(page, 10) || 1, 1, Math.max(1, numPages));
      currentPage = target;
      const state = pageStates.get(target);
      if (state) {
        scrollToPage(state, smooth);
        renderPage(state);
      }
      updateToolbar();
    }).catch(() => {});
  }

  function detectCurrentPage() {
    if (!pageStates.size) return;
    const hostTop = pagesHost.getBoundingClientRect().top;
    let best = currentPage;
    let bestDistance = Infinity;
    for (const state of pageStates.values()) {
      const distance = Math.abs(state.el.getBoundingClientRect().top - hostTop - 10);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = state.number;
      }
    }
    if (best !== currentPage) {
      currentPage = best;
      updateToolbar();
    }
  }

  function hideSelectionBar() {
    pendingSelection = null;
    selectionBar.hidden = true;
  }

  function captureSelection() {
    if (destroyed) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) {
      hideSelectionBar();
      return;
    }
    const range = selection.getRangeAt(0);
    const startNode = range.startContainer.nodeType === 1
      ? range.startContainer
      : range.startContainer.parentElement;
    const pageEl = startNode?.closest?.('.pdf-page');
    if (!pageEl || !pagesHost.contains(pageEl)) {
      hideSelectionBar();
      return;
    }
    const text = selection.toString().replace(/\s+/g, ' ').trim();
    if (text.length < 1) {
      hideSelectionBar();
      return;
    }
    const pageRect = pageEl.getBoundingClientRect();
    const clipped = [];
    for (const rect of range.getClientRects()) {
      const left = Math.max(rect.left, pageRect.left);
      const top = Math.max(rect.top, pageRect.top);
      const right = Math.min(rect.right, pageRect.right);
      const bottom = Math.min(rect.bottom, pageRect.bottom);
      if (right - left > 1 && bottom - top > 1) {
        clipped.push({ left, top, width: right - left, height: bottom - top });
      }
    }
    const rects = rectsFromClientRects(clipped, pageRect);
    if (!rects.length) {
      hideSelectionBar();
      return;
    }
    const page = clamp(Number.parseInt(pageEl.dataset.page, 10) || 1, 1, numPages);
    pendingSelection = { page, quote: text.slice(0, 8000), rects };
    selectionLabel.textContent = `Page ${page} · ${text.length > 42 ? `${text.slice(0, 39).trimEnd()}…` : text}`;
    selectionBar.hidden = false;
  }

  function addPassageMark({ openLink = false } = {}) {
    if (!pendingSelection) return;
    const mark = textMark(pendingSelection.page, pendingSelection.quote, pendingSelection.rects, marks);
    window.getSelection()?.removeAllRanges();
    hideSelectionBar();
    updateMarks([...marks, mark]);
    selectMark(mark.id, { openPane: true, scroll: true });
    if (openLink) {
      openLinkForMark = mark.id;
      renderMarksPane();
      marksList.querySelector('.pdf-link-form select, .pdf-link-form input')?.focus();
    } else {
      onToast(`Passage marked on page ${mark.page}`);
    }
  }

  function addWholePageMark() {
    if (!numPages) return;
    const page = currentPage;
    const existing = marks.find((mark) => mark.wholePage && mark.page === page);
    if (existing) {
      selectMark(existing.id, { openPane: true, scroll: true });
      onToast(`Page ${page} is already marked`);
      return;
    }
    const mark = wholePageMark(page, marks);
    updateMarks([...marks, mark]);
    selectMark(mark.id, { openPane: true, scroll: true });
    onToast(`Page ${page} marked`);
  }

  // Event wiring
  const listen = (target, type, handler, opts) => {
    target.addEventListener(type, handler, opts);
    cleanups.push(() => target.removeEventListener(type, handler, opts));
  };

  listen(prevBtn, 'click', () => goToPage(currentPage - 1, { smooth: true }));
  listen(nextBtn, 'click', () => goToPage(currentPage + 1, { smooth: true }));
  listen(pageInput, 'change', () => goToPage(pageInput.value));
  listen(pageInput, 'keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      goToPage(pageInput.value);
    }
  });
  listen(zoomInBtn, 'click', () => {
    zoom = clamp(zoom * 1.15, 0.5, 3);
    applyScale();
  });
  listen(zoomOutBtn, 'click', () => {
    zoom = clamp(zoom / 1.15, 0.5, 3);
    applyScale();
  });
  listen(fitBtn, 'click', () => {
    refreshFitBase();
    zoom = 1;
    applyScale();
  });
  listen(markPageBtn, 'click', addWholePageMark);
  listen(marksToggleBtn, 'click', () => setMarksPaneOpen(!marksPaneOpen));
  listen(marksClose, 'click', () => setMarksPaneOpen(false));
  listen(markSelectionBtn, 'click', () => addPassageMark({ openLink: false }));
  listen(markCiteBtn, 'click', () => addPassageMark({ openLink: true }));
  listen(clearSelectionBtn, 'click', () => {
    window.getSelection()?.removeAllRanges();
    hideSelectionBar();
  });
  listen(selectionBar, 'mousedown', (event) => event.preventDefault());
  listen(pagesHost, 'mouseup', () => {
    window.setTimeout(captureSelection, 10);
  });
  listen(pagesHost, 'keyup', () => {
    window.setTimeout(captureSelection, 10);
  });
  listen(pagesHost, 'scroll', detectCurrentPage, { passive: true });
  listen(document, 'selectionchange', () => {
    window.clearTimeout(selectionTimer);
    selectionTimer = window.setTimeout(() => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) hideSelectionBar();
    }, 80);
  });
  const onResize = () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (destroyed || !pdfDoc) return;
      refreshFitBase();
      applyScale();
    }, 160);
  };
  listen(window, 'resize', onResize);

  async function init() {
    try {
      const [bytes, saved] = await Promise.all([loadBytes(), loadMarks().catch(() => ({ pages: null, marks: [] }))]);
      if (destroyed) return;
      marks = normalizeMarks(saved?.marks || []);
      marksPaneOpen = container.clientWidth >= 820;
      marksPane.hidden = !marksPaneOpen;
      viewer.classList.toggle('has-marks-pane', marksPaneOpen);

      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const loadingTask = getDocument({
        data,
        cMapUrl: CMAP_URL,
        cMapPacked: true,
        standardFontDataUrl: STANDARD_FONTS_URL,
      });
      const doc = await loadingTask.promise;
      if (destroyed) {
        try { await doc.destroy(); } catch { /* ignore */ }
        return;
      }
      pdfDoc = doc;
      numPages = doc.numPages || 0;
      pageTotal.textContent = `/ ${numPages}`;
      pageInput.max = String(Math.max(1, numPages));
      for (let number = 1; number <= numPages; number += 1) {
        const page = await pdfDoc.getPage(number);
        const base = page.getViewport({ scale: 1 });
        pageBaseSizes.set(number, { width: base.width, height: base.height });
        if (destroyed) return;
      }
      baseScale = computeFitScale();
      fitWidthAtBase = baseScale;
      zoom = 1;
      setLoading('');
      buildPageElements();
      renderMarksPane();
      updateToolbar();
    } catch (error) {
      if (destroyed) return;
      if (error?.name === 'PasswordException') {
        setLoading('');
        showFatal('This PDF is password-protected and cannot be opened here.');
      } else {
        setLoading('');
        showFatal(error?.message || 'The PDF could not be read.');
      }
    }
  }

  const readyPromise = init();

  return {
    ready: readyPromise,
    get currentPage() { return numPages ? currentPage : null; },
    goToPage(page, opts) {
      return readyPromise.then(() => goToPage(page, opts));
    },
    getMarks() {
      return marks.map((mark) => ({ ...mark, rects: (mark.rects || []).map((rect) => ({ ...rect })) }));
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      window.clearTimeout(selectionTimer);
      window.clearTimeout(resizeTimer);
      if (intersectionObserver) intersectionObserver.disconnect();
      for (const state of pageStates.values()) clearPage(state);
      for (const cleanup of cleanups) {
        try { cleanup(); } catch { /* ignore */ }
      }
      cleanups.length = 0;
      if (pdfDoc) {
        const doc = pdfDoc;
        pdfDoc = null;
        try { Promise.resolve(doc.destroy()).catch(() => {}); } catch { /* ignore */ }
      }
      viewer.remove();
    },
  };
}
