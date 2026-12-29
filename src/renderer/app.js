import {
  getCategory,
  formatPinCode,
  sanitizeFilename,
  formatDisplayUrl,
  composeAnnotatedImage,
  buildStructuredPrompt,
  buildMultiPagePrompt
} from './composer.js';

const STORAGE_SESSION_KEY = 'xiaozhitiao_session_v2';
const STORAGE_PROJECTS_KEY = 'notelet_projects_v3';
const STORAGE_LAST_URL_KEY = 'xiaozhitiao_last_url_v2';

function makeDefaultProject(pages = []) {
  return {
    id: 'proj_default',
    name: '默认项目',
    createdAt: Date.now(),
    pages
  };
}

const state = {
  paths: null,
  webview: null,
  webviewReady: false,
  currentUrl: '',
  currentTitle: '',
  mode: 'browse', // 'browse' | 'annotate'
  viewport: 'fluid',
  captureScope: 'viewport', // 'viewport' | 'fullPage'
  includeLegend: true,
  showPinsInBrowse: true,
  sidebarOpen: true,
  projects: [makeDefaultProject()],
  currentProjectId: 'proj_default',
  projectEditorMode: null, // null | 'create' | 'rename'
  lastResetUndo: null, // { projectId, pages }
  activeId: null,
  hoveredElement: null,
  metrics: {
    scrollX: 0,
    scrollY: 0,
    innerWidth: 1200,
    innerHeight: 800,
    scrollWidth: 1200,
    scrollHeight: 800,
    title: '',
    url: ''
  },
  popover: {
    open: false,
    editingId: null,
    docRect: null,
    element: null,
    category: 'style',
    pendingRegionReqId: null
  },
  drag: {
    active: false,
    isBox: false,
    startX: 0,
    startY: 0,
    curX: 0,
    curY: 0
  },
  lastPreviewDataUrl: '',
  isExporting: false,
  suppressNavigationSideEffects: false
};

let reqSeq = 1;
const pendingRequests = new Map();
let lastHoverSentAt = 0;
let lastHoverReqId = 0;
let toastTimer = null;
let snapshotTimer = null;
let scrollingUntil = 0;
let wheelPendingDx = 0;
let wheelPendingDy = 0;
let wheelLastX = 0;
let wheelLastY = 0;
let wheelRafId = 0;

// --- DOM Refs ---
const els = {
  btnBack: document.getElementById('btn-back'),
  btnForward: document.getElementById('btn-forward'),
  btnReload: document.getElementById('btn-reload'),
  btnOpenFile: document.getElementById('btn-open-file'),
  urlForm: document.getElementById('url-form'),
  urlInput: document.getElementById('url-input'),
  loadingDot: document.getElementById('loading-dot'),
  viewportSwitcher: document.getElementById('viewport-switcher'),
  modeSwitcher: document.getElementById('mode-switcher'),
  btnToggleSidebar: document.getElementById('btn-toggle-sidebar'),
  blankCanvas: document.getElementById('blank-canvas'),
  blankImportBtn: document.getElementById('blank-import-btn'),
  blankDemoBtn: document.getElementById('blank-demo-btn'),
  browserStage: document.getElementById('browser-stage'),
  viewportFrame: document.getElementById('viewport-frame'),
  viewportLabel: document.getElementById('viewport-label'),
  webviewContainer: document.getElementById('webview-container'),
  overlay: document.getElementById('annotation-overlay'),
  hoverBox: document.getElementById('hover-box'),
  hoverTag: document.getElementById('hover-tag'),
  dragBox: document.getElementById('drag-box'),
  pinsLayer: document.getElementById('pins-layer'),
  passivePinsLayer: document.getElementById('passive-pins-layer'),
  passivePinsInner: document.getElementById('passive-pins-inner'),
  annotateBanner: document.getElementById('annotate-banner'),
  popover: document.getElementById('note-popover'),
  popoverBadge: document.getElementById('popover-badge'),
  popoverElementChip: document.getElementById('popover-element-chip'),
  popoverClose: document.getElementById('popover-close'),
  popoverCats: document.getElementById('popover-cats'),
  popoverTextarea: document.getElementById('popover-textarea'),
  popoverDelete: document.getElementById('popover-delete'),
  popoverCancel: document.getElementById('popover-cancel'),
  popoverSave: document.getElementById('popover-save'),
  sidebar: document.getElementById('sidebar'),
  projectSelect: document.getElementById('project-select'),
  btnNewProject: document.getElementById('btn-new-project'),
  btnRenameProject: document.getElementById('btn-rename-project'),
  btnDeleteProject: document.getElementById('btn-delete-project'),
  projectEditorForm: document.getElementById('project-editor-form'),
  projectNameInput: document.getElementById('project-name-input'),
  projectEditorSubmit: document.getElementById('project-editor-submit'),
  projectEditorCancel: document.getElementById('project-editor-cancel'),
  sessionSummaryBadge: document.getElementById('session-summary-badge'),
  btnResetSession: document.getElementById('btn-reset-session'),
  sessionPagesStrip: document.getElementById('session-pages-strip'),
  currentPageTag: document.getElementById('current-page-tag'),
  annotationCount: document.getElementById('annotation-count'),
  toggleShowPins: document.getElementById('toggle-show-pins'),
  btnClearPage: document.getElementById('btn-clear-page'),
  annotationList: document.getElementById('annotation-list'),
  captureScope: document.getElementById('capture-scope'),
  toggleIncludeLegend: document.getElementById('toggle-include-legend'),
  btnExportZip: document.getElementById('btn-export-zip'),
  btnExportZipLabel: document.getElementById('btn-export-zip-label'),
  btnCopyImage: document.getElementById('btn-copy-image'),
  btnCopyPrompt: document.getElementById('btn-copy-prompt'),
  btnPreviewExport: document.getElementById('btn-preview-export'),
  dropOverlay: document.getElementById('drop-overlay'),
  previewModal: document.getElementById('preview-modal'),
  previewMeta: document.getElementById('preview-meta'),
  previewImg: document.getElementById('preview-img'),
  previewClose: document.getElementById('preview-close'),
  previewCopyPrompt: document.getElementById('preview-copy-prompt'),
  previewSavePng: document.getElementById('preview-save-png'),
  previewCopyImg: document.getElementById('preview-copy-img'),
  toast: document.getElementById('toast'),
  toastText: document.getElementById('toast-text'),
  toastAction: document.getElementById('toast-action')
};

// --- Utilities ---
let toastActionHandler = null;
function showToast(msg, type = 'default', duration = 2800, action = null) {
  els.toastText.textContent = msg;
  els.toast.className = `toast ${type}`;
  toastActionHandler = null;

  if (action && action.label && typeof action.onClick === 'function') {
    els.toastAction.textContent = action.label;
    els.toastAction.classList.remove('hidden');
    toastActionHandler = action.onClick;
  } else {
    els.toastAction.classList.add('hidden');
  }

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
    els.toastAction.classList.add('hidden');
    toastActionHandler = null;
  }, duration);
}

function normalizeUrl(raw) {
  const input = String(raw || '').trim();
  if (!input) return '';
  if (/^(https?|file):\/\//i.test(input)) return input;
  if (input.startsWith('/')) return `file://${encodeURI(input)}`;
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(input)) {
    return `http://${input}`;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/|$)/.test(input)) {
    return `http://${input}`;
  }
  return `https://${input}`;
}

function pageKeyForUrl(url) {
  if (!url) return 'default';
  try {
    const u = new URL(url);
    const hash = u.hash && u.hash !== '#' ? u.hash : '';
    if (u.protocol === 'file:') {
      return `file:${u.pathname}${u.search}${hash}`;
    }
    return `${u.origin}${u.pathname}${u.search}${hash}`;
  } catch (_) {
    return url;
  }
}

function getCurrentProject() {
  let proj = state.projects.find((p) => p.id === state.currentProjectId);
  if (!proj) {
    if (!state.projects.length) {
      state.projects.push(makeDefaultProject());
    }
    proj = state.projects[0];
    state.currentProjectId = proj.id;
  }
  return proj;
}

function getActivePages() {
  return getCurrentProject().pages;
}

function setActivePages(pages) {
  getCurrentProject().pages = pages;
}

function getCurrentPageRecord() {
  const key = pageKeyForUrl(state.currentUrl);
  return getActivePages().find((p) => p.key === key) || null;
}

function getCurrentAnnotations() {
  const rec = getCurrentPageRecord();
  return rec ? rec.annotations : [];
}

function getNextPageNum() {
  return getActivePages().reduce((max, p) => Math.max(max, p.pageNum), 0) + 1;
}

function getCurrentPageNumForDisplay() {
  const rec = getCurrentPageRecord();
  return rec ? rec.pageNum : getNextPageNum();
}

function ensureCurrentPageRecord() {
  let rec = getCurrentPageRecord();
  if (rec) {
    rec.url = state.currentUrl;
    if (state.currentTitle) rec.title = state.currentTitle;
    return rec;
  }
  rec = {
    key: pageKeyForUrl(state.currentUrl),
    pageNum: getNextPageNum(),
    url: state.currentUrl,
    title: state.currentTitle || state.metrics.title || formatDisplayUrl(state.currentUrl),
    annotations: [],
    metrics: { ...state.metrics },
    cachedCapture: null,
    updatedAt: Date.now()
  };
  getActivePages().push(rec);
  return rec;
}

function removePageFromSession(key) {
  setActivePages(getActivePages().filter((p) => p.key !== key));
  if (pageKeyForUrl(state.currentUrl) === key) {
    state.activeId = null;
    closePopover();
  }
  persistSession();
  renderAll();
}

function switchProject(projectId) {
  if (!state.projects.some((p) => p.id === projectId)) return;
  state.currentProjectId = projectId;
  state.activeId = null;
  closePopover();
  closeProjectEditor();
  persistSession();
  renderAll();
  const proj = getCurrentProject();
  const totalNotes = proj.pages.reduce((s, p) => s + p.annotations.length, 0);
  showToast(`已切换到项目「${proj.name}」（${proj.pages.length} 页 · ${totalNotes} 条）`, 'default', 2200);
}

function openProjectEditor(mode) {
  state.projectEditorMode = mode;
  els.projectEditorForm.classList.remove('hidden');
  if (mode === 'rename') {
    els.projectNameInput.value = getCurrentProject().name;
    els.projectEditorSubmit.textContent = '改名';
  } else {
    els.projectNameInput.value = `项目 ${state.projects.length + 1}`;
    els.projectEditorSubmit.textContent = '创建';
  }
  requestAnimationFrame(() => {
    els.projectNameInput.focus();
    els.projectNameInput.select();
  });
}

function closeProjectEditor() {
  state.projectEditorMode = null;
  els.projectEditorForm.classList.add('hidden');
}

function submitProjectEditor() {
  const rawName = els.projectNameInput.value.trim();
  const name = rawName || `项目 ${state.projects.length + 1}`;
  if (state.projectEditorMode === 'rename') {
    const proj = getCurrentProject();
    proj.name = name;
    closeProjectEditor();
    persistSession();
    renderAll();
    showToast(`项目已重命名为「${name}」`, 'success', 2000);
    return;
  }

  const created = {
    id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    createdAt: Date.now(),
    pages: []
  };
  state.projects.push(created);
  state.currentProjectId = created.id;
  state.activeId = null;
  closePopover();
  closeProjectEditor();
  if (isInternalDocUrl(state.currentUrl)) {
    clearCanvasToBlank();
  }
  persistSession();
  renderAll();
  showToast(`✓ 已新建项目「${name}」，纸条从 P1-1 重新开始计数`, 'success', 2600);
}

function deleteCurrentProject() {
  if (state.projects.length <= 1) return;
  const proj = getCurrentProject();
  const idx = state.projects.findIndex((p) => p.id === proj.id);
  state.projects.splice(idx, 1);
  state.currentProjectId = state.projects[Math.max(0, idx - 1)].id;
  state.activeId = null;
  closePopover();
  closeProjectEditor();
  persistSession();
  renderAll();
  showToast(`已删除项目「${proj.name}」`, 'default', 2200);
}

function clearCanvasToBlank() {
  closePopover();
  hideHoverBox();
  hideDragBox();
  if (state.mode === 'annotate') {
    setMode('browse');
  }
  state.currentUrl = '';
  state.currentTitle = '';
  state.activeId = null;
  els.urlInput.value = '';
  els.blankCanvas.classList.remove('hidden');

  if (state.webview) {
    state.suppressNavigationSideEffects = true;
    try {
      state.webview.loadURL('about:blank');
    } catch (_) {}
    setTimeout(() => {
      state.suppressNavigationSideEffects = false;
      updateNavButtons();
    }, 180);
  }
}

function resetCurrentProject() {
  const proj = getCurrentProject();
  const hasNotes = proj.pages.length > 0;
  const hasCanvas = Boolean(state.currentUrl);
  if (!hasNotes && !hasCanvas) return;

  const prevPages = [...proj.pages];
  const prevUrl = state.currentUrl;
  const prevTitle = state.currentTitle;
  const prevPageCount = prevPages.length;
  const prevNoteCount = prevPages.reduce((s, p) => s + p.annotations.length, 0);

  state.lastResetUndo = {
    projectId: proj.id,
    projectName: proj.name,
    pages: prevPages,
    url: prevUrl,
    title: prevTitle
  };

  proj.pages = [];
  clearCanvasToBlank();
  persistSession();
  renderAll();

  const summaryMsg = hasNotes
    ? `已清零「${proj.name}」的底图及 ${prevPageCount} 页 · ${prevNoteCount} 条纸条`
    : '已清零当前底图画布';

  showToast(summaryMsg, 'default', 8000, {
    label: '撤销清零',
    onClick: () => {
      if (!state.lastResetUndo) return;
      const undo = state.lastResetUndo;
      const target = state.projects.find((p) => p.id === undo.projectId);
      if (target) {
        target.pages = undo.pages;
        state.currentProjectId = target.id;
        state.lastResetUndo = null;
        if (undo.url) {
          state.currentTitle = undo.title || '';
          navigateTo(undo.url);
        }
        persistSession();
        renderAll();
        showToast(`已恢复「${target.name}」的底图与全部纸条`, 'success', 2400);
      }
    }
  });
}

function serializePages(pages) {
  return (pages || [])
    .filter((p) => p.annotations && p.annotations.length > 0)
    .map((p) => ({
      key: p.key,
      pageNum: p.pageNum,
      url: p.url,
      title: p.title,
      annotations: p.annotations,
      metrics: p.metrics,
      updatedAt: p.updatedAt
    }));
}

function persistSession() {
  try {
    const payload = {
      currentProjectId: state.currentProjectId,
      projects: state.projects.map((proj) => ({
        id: proj.id,
        name: proj.name,
        createdAt: proj.createdAt || Date.now(),
        pages: serializePages(proj.pages)
      }))
    };
    localStorage.setItem(STORAGE_PROJECTS_KEY, JSON.stringify(payload));
  } catch (_) {}
}

function hydratePages(rawPages) {
  if (!Array.isArray(rawPages)) return [];
  return rawPages
    .filter((p) => p && p.key && Array.isArray(p.annotations) && p.annotations.length > 0)
    .map((p, idx) => ({
      ...p,
      pageNum: Number(p.pageNum) || idx + 1,
      cachedCapture: null
    }));
}

function restoreSession() {
  try {
    const rawV3 = localStorage.getItem(STORAGE_PROJECTS_KEY);
    if (rawV3) {
      const parsed = JSON.parse(rawV3);
      if (parsed && Array.isArray(parsed.projects) && parsed.projects.length > 0) {
        state.projects = parsed.projects.map((proj, idx) => ({
          id: proj.id || `proj_${idx}`,
          name: proj.name || `项目 ${idx + 1}`,
          createdAt: proj.createdAt || Date.now(),
          pages: hydratePages(proj.pages)
        }));
        state.currentProjectId = state.projects.some((p) => p.id === parsed.currentProjectId)
          ? parsed.currentProjectId
          : state.projects[0].id;
        return;
      }
    }

    // Migrate legacy v2 single-session data into default project
    const rawV2 = localStorage.getItem(STORAGE_SESSION_KEY);
    if (rawV2) {
      const pages = hydratePages(JSON.parse(rawV2));
      state.projects = [makeDefaultProject(pages)];
      state.currentProjectId = state.projects[0].id;
      persistSession();
    }
  } catch (_) {
    state.projects = [makeDefaultProject()];
    state.currentProjectId = state.projects[0].id;
  }
}

function isInternalDocUrl(url) {
  if (!url) return false;
  return url.includes('xiaozhitiao-doc-cache') || /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{12}\/viewer\.html/i.test(url);
}

function saveLastUrl(url) {
  if (!url || isInternalDocUrl(url)) return;
  try {
    localStorage.setItem(STORAGE_LAST_URL_KEY, url);
  } catch (_) {}
}

function loadLastUrl() {
  try {
    return localStorage.getItem(STORAGE_LAST_URL_KEY) || '';
  } catch (_) {
    return '';
  }
}

// --- Background Snapshot Caching ---
function scheduleCurrentPageSnapshot() {
  clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    captureCurrentPageSilently();
  }, 160);
}

async function captureCurrentPageSilently() {
  if (!state.webview || !state.webviewReady || state.isExporting) return;
  const rec = getCurrentPageRecord();
  if (!rec || !rec.annotations.length) return;
  const targetKey = rec.key;
  try {
    const captureResult = await window.annotatorAPI.captureWebview({
      webContentsId: state.webview.getWebContentsId(),
      fullPage: state.captureScope === 'fullPage'
    });
    // Ensure user didn't navigate away mid-capture
    if (pageKeyForUrl(state.currentUrl) !== targetKey) return;
    rec.cachedCapture = captureResult;
    rec.metrics = captureResult.metrics;
    if (captureResult.metrics?.title) {
      rec.title = captureResult.metrics.title;
    }
    rec.updatedAt = Date.now();
    persistSession();
    renderSessionStrip();
  } catch (_) {}
}

// --- Webview Management ---
function ensureWebview(initialUrl) {
  if (state.webview) {
    state.webview.loadURL(initialUrl);
    return;
  }

  const wv = document.createElement('webview');
  wv.setAttribute('preload', state.paths.webviewPreloadUrl);
  wv.setAttribute('allowpopups', '');
  wv.src = initialUrl;

  wv.addEventListener('did-start-loading', () => {
    els.loadingDot.classList.remove('hidden');
  });

  wv.addEventListener('did-stop-loading', () => {
    els.loadingDot.classList.add('hidden');
    updateNavButtons();
    if (state.webviewReady) {
      wv.send('get-metrics');
    }
  });

  wv.addEventListener('dom-ready', () => {
    state.webviewReady = true;
    updateNavButtons();
    wv.send('get-metrics');
  });

  wv.addEventListener('page-title-updated', (e) => {
    if (state.suppressNavigationSideEffects) return;
    if (e.title) {
      state.currentTitle = e.title;
      if (isInternalDocUrl(state.currentUrl)) {
        els.urlInput.value = `doc://${e.title}`;
      }
      const rec = getCurrentPageRecord();
      if (rec) {
        rec.title = e.title;
        renderSessionStrip();
      }
    }
  });

  wv.addEventListener('did-navigate', (e) => {
    if (state.suppressNavigationSideEffects) return;
    onUrlChanged(e.url);
  });

  wv.addEventListener('did-navigate-in-page', (e) => {
    if (state.suppressNavigationSideEffects) return;
    if (e.isMainFrame) {
      onUrlChanged(e.url);
    }
  });

  wv.addEventListener('did-fail-load', (e) => {
    if (e.errorCode === -3) return;
    els.loadingDot.classList.add('hidden');
    showToast(`页面加载失败：${e.errorDescription || e.errorCode}`, 'error', 3600);
  });

  wv.addEventListener('ipc-message', (event) => {
    const { channel, args } = event;
    const payload = args && args[0];

    if (channel === 'page-scroll' && payload) {
      state.metrics.scrollX = payload.scrollX || 0;
      state.metrics.scrollY = payload.scrollY || 0;
      syncPinsTransform();
      return;
    }

    if (channel === 'page-metrics' && payload) {
      state.metrics = { ...state.metrics, ...payload };
      if (payload.title) {
        state.currentTitle = payload.title;
        const rec = getCurrentPageRecord();
        if (rec) {
          rec.title = payload.title;
          renderSessionStrip();
        }
      }
      syncPinsTransform();
      return;
    }

    if (channel === 'element-picked' && payload) {
      if (payload.metrics) {
        state.metrics = { ...state.metrics, ...payload.metrics };
      }
      if (pendingRequests.has(payload.requestId)) {
        const resolve = pendingRequests.get(payload.requestId);
        pendingRequests.delete(payload.requestId);
        resolve(payload);
      } else if (payload.requestId === lastHoverReqId && state.mode === 'annotate' && !state.drag.isBox && !state.popover.open) {
        state.hoveredElement = payload.info;
        renderHoverBox(payload.info);
      }
      return;
    }

    if (channel === 'region-inspected' && payload) {
      if (payload.metrics) {
        state.metrics = { ...state.metrics, ...payload.metrics };
      }
      if (state.popover.open && state.popover.pendingRegionReqId === payload.requestId && payload.info) {
        state.popover.element = payload.info;
        els.popoverElementChip.textContent = payload.info.selector || payload.info.shortLabel || '自定义框选区域';
      }
    }
  });

  els.webviewContainer.insertBefore(wv, els.webviewContainer.firstChild);
  state.webview = wv;
}

function updateNavButtons() {
  if (!state.webview || !state.webviewReady) {
    els.btnBack.disabled = true;
    els.btnForward.disabled = true;
    return;
  }
  try {
    els.btnBack.disabled = !state.webview.canGoBack();
    els.btnForward.disabled = !state.webview.canGoForward();
  } catch (_) {}
}

function formatOmniboxValue(url) {
  if (!url) return '';
  if (state.paths?.demoPageUrl && url.startsWith(state.paths.demoPageUrl)) {
    const hash = url.slice(state.paths.demoPageUrl.length);
    return `demo://NovaCloud 演示站${hash}`;
  }
  if (isInternalDocUrl(url) && state.currentTitle) {
    return `doc://${state.currentTitle}`;
  }
  return url;
}

const KIND_LABELS = {
  pdf: 'PDF',
  word: 'Word',
  excel: 'Excel',
  ppt: 'PPT',
  image: '图片',
  html: 'HTML'
};

async function openImportedResult(res) {
  if (!res || !res.url) return;
  state.currentTitle = res.title || '';
  navigateTo(res.url);
  if (res.title) {
    state.currentTitle = res.title;
    els.urlInput.value = formatOmniboxValue(res.url);
  }
  const label = KIND_LABELS[res.kind] || '文件';
  const pageHint = res.pageCount > 1 ? `（共 ${res.pageCount} 页/表，可逐页切换贴纸条）` : '';
  showToast(`✓ 已导入 ${label}：${res.title || ''}${pageHint}`, 'success', 3200);
}

async function importLocalPaths(filePaths) {
  if (!filePaths || !filePaths.length) return;
  showToast('正在解析并导入文件…', 'default', 8000);
  try {
    const res = await window.annotatorAPI.importLocalFiles(filePaths);
    await openImportedResult(res);
  } catch (err) {
    showToast(`导入失败：${err.message || err}`, 'error', 4200);
  }
}

function onUrlChanged(newUrl) {
  const prevKey = pageKeyForUrl(state.currentUrl);
  const nextKey = pageKeyForUrl(newUrl);

  state.currentUrl = newUrl;
  els.urlInput.value = formatOmniboxValue(newUrl);
  updateNavButtons();
  saveLastUrl(newUrl);

  if (prevKey !== nextKey) {
    closePopover();
    state.activeId = null;
    state.currentTitle = '';
    if (state.webviewReady) {
      setTimeout(() => state.webview.send('get-metrics'), 80);
    }
    renderAll();
  }
}

function navigateTo(rawUrl) {
  const url = normalizeUrl(rawUrl);
  if (!url) return;

  els.blankCanvas.classList.add('hidden');
  const prevKey = pageKeyForUrl(state.currentUrl);
  const nextKey = pageKeyForUrl(url);
  state.currentUrl = url;
  els.urlInput.value = formatOmniboxValue(url);
  saveLastUrl(url);

  if (prevKey !== nextKey) {
    closePopover();
    state.activeId = null;
    state.currentTitle = '';
    renderAll();
  }

  ensureWebview(url);
}

// --- Mode & Viewport Controls ---
function setMode(nextMode) {
  if (nextMode === 'annotate' && (!state.webview || !state.currentUrl)) {
    showToast('请先打开页面或拖入文件再贴纸条', 'default');
    return;
  }
  state.mode = nextMode;

  for (const btn of els.modeSwitcher.querySelectorAll('.mode-btn')) {
    btn.classList.toggle('active', btn.dataset.mode === nextMode);
  }

  const isAnnotate = nextMode === 'annotate';
  els.overlay.classList.toggle('hidden', !isAnnotate);
  els.annotateBanner.classList.toggle('hidden', !isAnnotate);

  if (!isAnnotate) {
    hideHoverBox();
    hideDragBox();
    closePopover();
  } else if (state.webviewReady) {
    state.webview.send('get-metrics');
  }

  renderPins();
}

function setViewport(vp) {
  state.viewport = vp;
  for (const btn of els.viewportSwitcher.querySelectorAll('.seg-btn')) {
    btn.classList.toggle('active', btn.dataset.vp === vp);
  }
  els.viewportFrame.className = `viewport-frame vp-${vp}`;

  const labels = {
    fluid: '',
    desktop: '桌面端 · 1440 px',
    tablet: '平板端 · 768 px',
    mobile: '移动端 · 390 × 844 px'
  };
  if (labels[vp]) {
    els.viewportLabel.textContent = labels[vp];
    els.viewportLabel.classList.remove('hidden');
  } else {
    els.viewportLabel.classList.add('hidden');
  }

  if (state.webviewReady) {
    setTimeout(() => {
      state.webview.send('get-metrics');
      scheduleCurrentPageSnapshot();
    }, 240);
  }
}

// --- Overlay Hover, Click & Drag ---
function hideHoverBox() {
  els.hoverBox.classList.add('hidden');
  state.hoveredElement = null;
}

function renderHoverBox(info) {
  if (!info || !info.rect || info.rect.width <= 0 || info.rect.height <= 0) {
    hideHoverBox();
    return;
  }
  const { x, y, width, height } = info.rect;
  els.hoverBox.style.left = `${x}px`;
  els.hoverBox.style.top = `${y}px`;
  els.hoverBox.style.width = `${width}px`;
  els.hoverBox.style.height = `${height}px`;
  els.hoverTag.textContent = `${info.shortLabel} · ${width}×${height}`;
  els.hoverTag.style.top = y < 28 ? '4px' : '-24px';
  els.hoverBox.classList.remove('hidden');
}

function hideDragBox() {
  els.dragBox.classList.add('hidden');
}

function requestElementAt(x, y) {
  return new Promise((resolve) => {
    if (!state.webview || !state.webviewReady) {
      resolve(null);
      return;
    }
    const requestId = ++reqSeq;
    const timer = setTimeout(() => {
      pendingRequests.delete(requestId);
      resolve(null);
    }, 350);

    pendingRequests.set(requestId, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
    state.webview.send('pick-element', { x, y, requestId });
  });
}

function getOverlayCoords(e) {
  const rect = els.overlay.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
    y: Math.max(0, Math.min(rect.height, e.clientY - rect.top))
  };
}

els.overlay.addEventListener('pointermove', (e) => {
  if (state.mode !== 'annotate') return;
  const { x, y } = getOverlayCoords(e);

  if (state.drag.active) {
    state.drag.curX = x;
    state.drag.curY = y;
    const dx = Math.abs(x - state.drag.startX);
    const dy = Math.abs(y - state.drag.startY);
    if (dx >= 6 || dy >= 6) {
      state.drag.isBox = true;
      hideHoverBox();
      const left = Math.min(state.drag.startX, x);
      const top = Math.min(state.drag.startY, y);
      const width = Math.abs(x - state.drag.startX);
      const height = Math.abs(y - state.drag.startY);
      els.dragBox.style.left = `${left}px`;
      els.dragBox.style.top = `${top}px`;
      els.dragBox.style.width = `${width}px`;
      els.dragBox.style.height = `${height}px`;
      els.dragBox.classList.remove('hidden');
    }
    return;
  }

  if (state.popover.open) return;

  const now = performance.now();
  if (now < scrollingUntil) return;
  if (now - lastHoverSentAt > 40 && state.webview && state.webviewReady) {
    lastHoverSentAt = now;
    lastHoverReqId = ++reqSeq;
    state.webview.send('pick-element', { x: Math.round(x), y: Math.round(y), requestId: lastHoverReqId });
  }
});

els.overlay.addEventListener('pointerleave', () => {
  if (!state.drag.active) {
    hideHoverBox();
  }
});

els.overlay.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || state.mode !== 'annotate') return;
  if (e.target.closest('.pin-box')) return;

  if (state.popover.open) {
    if (els.popoverTextarea.value.trim()) {
      commitPopover();
    } else {
      closePopover();
    }
    return;
  }

  const { x, y } = getOverlayCoords(e);
  state.drag = {
    active: true,
    isBox: false,
    startX: x,
    startY: y,
    curX: x,
    curY: y
  };
  try {
    els.overlay.setPointerCapture(e.pointerId);
  } catch (_) {}
});

els.overlay.addEventListener('pointerup', async (e) => {
  if (!state.drag.active) return;
  try {
    els.overlay.releasePointerCapture(e.pointerId);
  } catch (_) {}

  const { x, y } = getOverlayCoords(e);
  const wasBox = state.drag.isBox;
  const startX = state.drag.startX;
  const startY = state.drag.startY;

  state.drag.active = false;
  state.drag.isBox = false;
  hideDragBox();

  if (wasBox) {
    const left = Math.round(Math.min(startX, x));
    const top = Math.round(Math.min(startY, y));
    const width = Math.max(18, Math.round(Math.abs(x - startX)));
    const height = Math.max(18, Math.round(Math.abs(y - startY)));
    const docRect = {
      x: left + Math.round(state.metrics.scrollX || 0),
      y: top + Math.round(state.metrics.scrollY || 0),
      width,
      height
    };

    const regionReqId = ++reqSeq;
    openPopoverForNew({
      docRect,
      element: null,
      anchorRect: { x: left, y: top, width, height },
      pendingRegionReqId: regionReqId
    });

    if (state.webview && state.webviewReady) {
      state.webview.send('inspect-region', { x: left, y: top, width, height, requestId: regionReqId });
    }
    return;
  }

  const resp = await requestElementAt(Math.round(x), Math.round(y));
  const picked = (resp && resp.info) || state.hoveredElement;

  let docRect;
  let anchorRect;
  if (picked && picked.rect && picked.rect.width > 4 && picked.rect.height > 4) {
    anchorRect = picked.rect;
    docRect = picked.docRect || {
      x: picked.rect.x + Math.round(state.metrics.scrollX || 0),
      y: picked.rect.y + Math.round(state.metrics.scrollY || 0),
      width: picked.rect.width,
      height: picked.rect.height
    };
  } else {
    anchorRect = { x: Math.round(x) - 18, y: Math.round(y) - 18, width: 36, height: 36 };
    docRect = {
      x: anchorRect.x + Math.round(state.metrics.scrollX || 0),
      y: anchorRect.y + Math.round(state.metrics.scrollY || 0),
      width: 36,
      height: 36
    };
  }

  openPopoverForNew({ docRect, element: picked, anchorRect });
});

// rAF-batched smooth wheel forwarding in annotate mode
els.overlay.addEventListener('wheel', (e) => {
  if (state.mode !== 'annotate' || !state.webview || !state.webviewReady) return;
  if (state.popover.open) return;
  e.preventDefault();

  let dx = e.deltaX;
  let dy = e.deltaY;
  if (e.deltaMode === 1) {
    dx *= 40;
    dy *= 40;
  } else if (e.deltaMode === 2) {
    dx *= state.metrics.innerWidth || 800;
    dy *= state.metrics.innerHeight || 600;
  }

  const { x, y } = getOverlayCoords(e);
  wheelPendingDx += dx;
  wheelPendingDy += dy;
  wheelLastX = Math.round(x);
  wheelLastY = Math.round(y);
  scrollingUntil = performance.now() + 160;
  hideHoverBox();

  if (!wheelRafId) {
    wheelRafId = requestAnimationFrame(() => {
      wheelRafId = 0;
      const sendDx = wheelPendingDx;
      const sendDy = wheelPendingDy;
      wheelPendingDx = 0;
      wheelPendingDy = 0;
      if ((sendDx !== 0 || sendDy !== 0) && state.webview && state.webviewReady) {
        state.webview.send('scroll-by', {
          dx: sendDx,
          dy: sendDy,
          x: wheelLastX,
          y: wheelLastY
        });
      }
    });
  }
}, { passive: false });

// --- Popover Editor ---
function positionPopover(anchorRect) {
  const containerRect = els.webviewContainer.getBoundingClientRect();
  const popW = 316;
  const popH = 225;
  const gap = 12;

  let left = anchorRect.x + anchorRect.width + gap;
  if (left + popW > containerRect.width - 12) {
    left = anchorRect.x - popW - gap;
  }
  if (left < 12) {
    left = Math.max(12, Math.min(containerRect.width - popW - 12, anchorRect.x));
  }

  let top = anchorRect.y;
  if (top + popH > containerRect.height - 12) {
    top = Math.max(12, containerRect.height - popH - 12);
  }
  if (top < 12) top = 12;

  els.popover.style.left = `${Math.round(left)}px`;
  els.popover.style.top = `${Math.round(top)}px`;
}

function setPopoverCategory(catId) {
  state.popover.category = catId;
  const cat = getCategory(catId);
  els.popoverBadge.style.background = cat.color;
  for (const chip of els.popoverCats.querySelectorAll('.cat-chip')) {
    chip.classList.toggle('active', chip.dataset.cat === catId);
  }
}

function openPopoverForNew({ docRect, element, anchorRect, pendingRegionReqId = null }) {
  hideHoverBox();
  state.popover = {
    open: true,
    editingId: null,
    docRect,
    element,
    category: state.popover.category || 'style',
    pendingRegionReqId
  };

  const pageNum = getCurrentPageNumForDisplay();
  const nextCode = formatPinCode(pageNum, getCurrentAnnotations().length);
  els.popoverBadge.textContent = nextCode;
  setPopoverCategory(state.popover.category);
  els.popoverElementChip.textContent = element
    ? (element.selector || element.shortLabel)
    : `区域 ${docRect.width}×${docRect.height}`;
  els.popoverTextarea.value = '';
  els.popoverDelete.classList.add('hidden');
  els.popoverSave.textContent = '贴上纸条';

  positionPopover(anchorRect);
  els.popover.classList.remove('hidden');
  renderPins();

  requestAnimationFrame(() => els.popoverTextarea.focus());
}

function openPopoverForEdit(id) {
  const rec = getCurrentPageRecord();
  if (!rec) return;
  const idx = rec.annotations.findIndex((a) => a.id === id);
  if (idx === -1) return;
  const item = rec.annotations[idx];
  hideHoverBox();

  const relX = item.docRect.x - (state.metrics.scrollX || 0);
  const relY = item.docRect.y - (state.metrics.scrollY || 0);

  state.activeId = id;
  state.popover = {
    open: true,
    editingId: id,
    docRect: item.docRect,
    element: item.element,
    category: item.category || 'style',
    pendingRegionReqId: null
  };

  els.popoverBadge.textContent = formatPinCode(rec.pageNum, idx);
  setPopoverCategory(state.popover.category);
  els.popoverElementChip.textContent = item.element
    ? (item.element.selector || item.element.shortLabel)
    : `区域 ${item.docRect.width}×${item.docRect.height}`;
  els.popoverTextarea.value = item.note || '';
  els.popoverDelete.classList.remove('hidden');
  els.popoverSave.textContent = '更新纸条';

  positionPopover({ x: relX, y: relY, width: item.docRect.width, height: item.docRect.height });
  els.popover.classList.remove('hidden');
  renderAll();

  requestAnimationFrame(() => {
    els.popoverTextarea.focus();
    els.popoverTextarea.setSelectionRange(els.popoverTextarea.value.length, els.popoverTextarea.value.length);
  });
}

function closePopover() {
  state.popover.open = false;
  state.popover.editingId = null;
  state.popover.docRect = null;
  state.popover.pendingRegionReqId = null;
  els.popover.classList.add('hidden');
  renderPins();
}

function commitPopover() {
  if (!state.popover.open) return;
  const note = els.popoverTextarea.value.trim();
  if (!note) {
    els.popoverTextarea.focus();
    showToast('请先写下要修改的问题说明', 'default', 1800);
    return;
  }

  const rec = ensureCurrentPageRecord();
  rec.updatedAt = Date.now();

  if (state.popover.editingId) {
    const item = rec.annotations.find((a) => a.id === state.popover.editingId);
    if (item) {
      item.note = note;
      item.category = state.popover.category;
      item.updatedAt = Date.now();
    }
  } else {
    const created = {
      id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      docRect: state.popover.docRect,
      element: state.popover.element,
      category: state.popover.category,
      note,
      createdAt: Date.now()
    };
    rec.annotations.push(created);
    state.activeId = created.id;
  }

  persistSession();
  closePopover();
  renderAll();
  scheduleCurrentPageSnapshot();
}

function deleteAnnotation(id) {
  const rec = getCurrentPageRecord();
  if (!rec) return;
  rec.annotations = rec.annotations.filter((a) => a.id !== id);
  if (state.activeId === id) state.activeId = null;
  if (state.popover.editingId === id) closePopover();

  if (rec.annotations.length === 0) {
    setActivePages(getActivePages().filter((p) => p.key !== rec.key));
  } else {
    scheduleCurrentPageSnapshot();
  }
  persistSession();
  renderAll();
}

// --- Rendering ---
function syncPinsTransform() {
  const tx = -(state.metrics.scrollX || 0);
  const ty = -(state.metrics.scrollY || 0);
  const transform = `translate3d(${tx}px, ${ty}px, 0)`;
  els.pinsLayer.style.transform = transform;
  els.passivePinsInner.style.transform = transform;
}

function buildPinElement(item, index, pageNum, interactiveBox) {
  const cat = getCategory(item.category);
  const code = formatPinCode(pageNum, index);

  const box = document.createElement('div');
  box.className = `pin-box${state.activeId === item.id ? ' active' : ''}`;
  box.style.left = `${item.docRect.x}px`;
  box.style.top = `${item.docRect.y}px`;
  box.style.width = `${item.docRect.width}px`;
  box.style.height = `${item.docRect.height}px`;
  box.style.setProperty('--pin-color', cat.color);
  box.style.setProperty('--pin-soft', cat.soft);

  if (!interactiveBox) {
    box.style.pointerEvents = 'none';
  }

  const badge = document.createElement('div');
  badge.className = 'pin-badge';
  badge.textContent = code;
  badge.style.pointerEvents = 'auto';
  badge.title = `${code} [${cat.label}] ${item.note}`;

  const tooltip = document.createElement('div');
  tooltip.className = 'pin-tooltip';
  tooltip.textContent = item.note;

  box.appendChild(badge);
  box.appendChild(tooltip);

  const onEditClick = (e) => {
    e.stopPropagation();
    openPopoverForEdit(item.id);
  };

  if (interactiveBox) {
    box.addEventListener('click', onEditClick);
  } else {
    badge.addEventListener('click', onEditClick);
  }

  return box;
}

function renderPins() {
  els.pinsLayer.innerHTML = '';
  els.passivePinsInner.innerHTML = '';

  const rec = getCurrentPageRecord();
  const annotations = rec ? rec.annotations : [];
  const pageNum = rec ? rec.pageNum : getNextPageNum();
  const isAnnotate = state.mode === 'annotate';

  if (isAnnotate) {
    annotations.forEach((item, idx) => {
      els.pinsLayer.appendChild(buildPinElement(item, idx, pageNum, true));
    });

    if (state.popover.open && !state.popover.editingId && state.popover.docRect) {
      const cat = getCategory(state.popover.category);
      const r = state.popover.docRect;
      const temp = document.createElement('div');
      temp.className = 'pin-box active';
      temp.style.left = `${r.x}px`;
      temp.style.top = `${r.y}px`;
      temp.style.width = `${r.width}px`;
      temp.style.height = `${r.height}px`;
      temp.style.setProperty('--pin-color', cat.color);
      temp.style.setProperty('--pin-soft', cat.soft);
      temp.style.pointerEvents = 'none';

      const badge = document.createElement('div');
      badge.className = 'pin-badge';
      badge.textContent = formatPinCode(pageNum, annotations.length);
      temp.appendChild(badge);
      els.pinsLayer.appendChild(temp);
    }
  } else if (state.showPinsInBrowse) {
    annotations.forEach((item, idx) => {
      els.passivePinsInner.appendChild(buildPinElement(item, idx, pageNum, false));
    });
  }

  syncPinsTransform();
}

function renderProjectBar() {
  const current = getCurrentProject();
  els.projectSelect.innerHTML = '';
  for (const proj of state.projects) {
    const pageCount = proj.pages.length;
    const noteCount = proj.pages.reduce((s, p) => s + p.annotations.length, 0);
    const opt = document.createElement('option');
    opt.value = proj.id;
    opt.textContent = `📁 ${proj.name}（${pageCount}页·${noteCount}条）`;
    opt.selected = proj.id === current.id;
    els.projectSelect.appendChild(opt);
  }
  els.btnDeleteProject.classList.toggle('hidden', state.projects.length <= 1);
}

function renderSessionStrip() {
  renderProjectBar();
  const pages = [...getActivePages()].sort((a, b) => a.pageNum - b.pageNum);
  const totalNotes = pages.reduce((sum, p) => sum + p.annotations.length, 0);
  const curKey = pageKeyForUrl(state.currentUrl);

  els.sessionSummaryBadge.textContent = `${pages.length} 页 · ${totalNotes} 条`;
  els.btnResetSession.disabled = pages.length === 0 && !state.currentUrl;
  els.btnExportZip.disabled = pages.length === 0;
  els.btnCopyPrompt.disabled = totalNotes === 0;

  els.btnExportZipLabel.textContent = pages.length > 0
    ? `导出当前项目 ZIP（${pages.length} 页 · ${totalNotes} 条）`
    : '一键导出当前项目 ZIP';

  if (!pages.length) {
    els.sessionPagesStrip.innerHTML = '<span class="session-empty-hint">一页页浏览并贴纸条，会自动按 P1、P2、P3 归档</span>';
    return;
  }

  els.sessionPagesStrip.innerHTML = '';
  for (const page of pages) {
    const isCurrent = page.key === curKey;
    const pill = document.createElement('div');
    pill.className = `page-pill${isCurrent ? ' active' : ''}`;
    pill.title = `P${page.pageNum} · ${page.title || page.url}\n${page.cachedCapture ? '已缓存高清截图' : '导出时自动补抓截图'}`;

    const label = (page.title || formatDisplayUrl(page.url)).replace(/^NovaCloud 运维台 — /, '');
    pill.innerHTML = `
      <span class="page-pill-snap${page.cachedCapture ? '' : ' missing'}"></span>
      <span class="page-pill-code">P${page.pageNum}</span>
      <span class="page-pill-title"></span>
      <span class="page-pill-count">${page.annotations.length}</span>
      <button class="page-pill-remove" title="移除此页纸条">×</button>
    `;
    pill.querySelector('.page-pill-title').textContent = label;

    pill.addEventListener('click', (e) => {
      if (e.target.closest('.page-pill-remove')) return;
      if (!isCurrent) {
        navigateTo(page.url);
      }
    });

    pill.querySelector('.page-pill-remove').addEventListener('click', (e) => {
      e.stopPropagation();
      removePageFromSession(page.key);
    });

    els.sessionPagesStrip.appendChild(pill);
  }
}

function renderSidebar() {
  renderSessionStrip();

  const rec = getCurrentPageRecord();
  const annotations = rec ? rec.annotations : [];
  const count = annotations.length;
  const pageNum = rec ? rec.pageNum : getNextPageNum();

  els.currentPageTag.textContent = rec ? `P${rec.pageNum}` : `待标 P${pageNum}`;
  els.annotationCount.textContent = String(count);
  els.btnClearPage.disabled = count === 0;
  els.btnCopyImage.disabled = count === 0 || !state.webview;
  els.btnPreviewExport.disabled = count === 0 || !state.webview;

  if (count === 0) {
    els.annotationList.innerHTML = `
      <div class="empty-list-state">
        <div class="empty-icon">✦</div>
        <p class="empty-title">当前页还没有贴小纸条</p>
        <p class="empty-sub">按 <kbd>A</kbd> 键进入贴纸条模式，点选元素或拖框写下意见；切回浏览点进下一页继续贴，最后一键打包成 ZIP 给 AI。</p>
      </div>
    `;
    return;
  }

  els.annotationList.innerHTML = '';
  annotations.forEach((item, idx) => {
    const cat = getCategory(item.category);
    const code = formatPinCode(pageNum, idx);
    const card = document.createElement('div');
    card.className = `annot-card${state.activeId === item.id ? ' active' : ''}`;

    const selectorLine = item.element
      ? `${item.element.selector || item.element.shortLabel} · ${item.docRect.width}×${item.docRect.height}`
      : `框选区域 · ${item.docRect.width}×${item.docRect.height}`;

    card.innerHTML = `
      <div class="annot-card-top">
        <span class="annot-num" style="background:${cat.color}">${code}</span>
        <span class="annot-cat-pill" style="background:${cat.pillBg};color:${cat.pillText}">${cat.label}</span>
        <div class="annot-card-actions">
          <button class="card-action-btn edit-btn" title="编辑">编辑</button>
          <button class="card-action-btn danger del-btn" title="撕掉">撕掉</button>
        </div>
      </div>
      <div class="annot-note"></div>
      <div class="annot-meta"></div>
    `;

    card.querySelector('.annot-note').textContent = item.note;
    card.querySelector('.annot-meta').textContent = selectorLine;

    card.addEventListener('mouseenter', () => {
      state.activeId = item.id;
      renderPins();
    });

    card.addEventListener('click', (e) => {
      if (e.target.closest('.del-btn') || e.target.closest('.edit-btn')) return;
      state.activeId = item.id;
      if (state.webview && state.webviewReady) {
        state.webview.send('scroll-to', { x: item.docRect.x, y: item.docRect.y });
      }
      renderAll();
    });

    card.querySelector('.edit-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.webview && state.webviewReady) {
        state.webview.send('scroll-to', { x: item.docRect.x, y: item.docRect.y });
      }
      setTimeout(() => openPopoverForEdit(item.id), 120);
    });

    card.querySelector('.del-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      deleteAnnotation(item.id);
    });

    els.annotationList.appendChild(card);
  });
}

function renderAll() {
  renderPins();
  renderSidebar();
}

// --- Export Actions ---
async function generateCurrentPageImage() {
  const rec = getCurrentPageRecord();
  if (!state.webview || !state.webviewReady) {
    throw new Error('当前还没有加载完成的页面');
  }
  if (!rec || !rec.annotations.length) {
    throw new Error('当前页面还没有贴小纸条');
  }

  closePopover();
  const webContentsId = state.webview.getWebContentsId();
  const fullPage = state.captureScope === 'fullPage';
  const captureResult = await window.annotatorAPI.captureWebview({ webContentsId, fullPage });
  rec.cachedCapture = captureResult;
  rec.metrics = captureResult.metrics;

  const composed = await composeAnnotatedImage({
    captureResult,
    annotations: rec.annotations,
    includeSidebar: state.includeLegend,
    pageNum: rec.pageNum,
    pageTitle: rec.title
  });

  state.lastPreviewDataUrl = composed.dataUrl;
  return { composed, captureResult, rec };
}

function loadUrlAndWaitInWebview(url) {
  return new Promise((resolve) => {
    const wv = state.webview;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      wv.removeEventListener('did-stop-loading', onDone);
      wv.removeEventListener('did-navigate-in-page', onDone);
      setTimeout(resolve, 380);
    };
    const onDone = () => finish();
    wv.addEventListener('did-stop-loading', onDone);
    wv.addEventListener('did-navigate-in-page', onDone);
    setTimeout(finish, 4000);
    wv.loadURL(url);
  });
}

async function handleExportZip() {
  if (state.isExporting) return;
  const proj = getCurrentProject();
  const pages = [...proj.pages]
    .filter((p) => p.annotations && p.annotations.length > 0)
    .sort((a, b) => a.pageNum - b.pageNum);

  if (!pages.length) {
    showToast('当前项目还没有贴小纸条', 'default');
    return;
  }

  state.isExporting = true;
  closePopover();
  const origLabel = els.btnExportZipLabel.textContent;
  els.btnExportZipLabel.textContent = '正在合成全部页面…';

  const curKey = pageKeyForUrl(state.currentUrl);
  const originalUrl = state.currentUrl;
  let temporarilyNavigated = false;

  try {
    const exportedPages = [];
    const fullPage = state.captureScope === 'fullPage';

    for (let i = 0; i < pages.length; i += 1) {
      const page = pages[i];
      els.btnExportZipLabel.textContent = `合成 P${page.pageNum} (${i + 1}/${pages.length})…`;

      let captureResult = page.cachedCapture;
      const isCurrent = page.key === curKey;

      if (isCurrent && state.webview && state.webviewReady) {
        captureResult = await window.annotatorAPI.captureWebview({
          webContentsId: state.webview.getWebContentsId(),
          fullPage
        });
        page.cachedCapture = captureResult;
        page.metrics = captureResult.metrics;
        if (captureResult.metrics?.title) page.title = captureResult.metrics.title;
      } else if (!captureResult && state.webview && state.webviewReady) {
        // Auto-visit pages restored from localStorage that don't have an in-memory snapshot yet
        state.suppressNavigationSideEffects = true;
        temporarilyNavigated = true;
        await loadUrlAndWaitInWebview(page.url);
        captureResult = await window.annotatorAPI.captureWebview({
          webContentsId: state.webview.getWebContentsId(),
          fullPage
        });
        page.cachedCapture = captureResult;
        page.metrics = captureResult.metrics;
        if (captureResult.metrics?.title) page.title = captureResult.metrics.title;
      }

      if (!captureResult) {
        throw new Error(`无法获取 P${page.pageNum} 的页面截图，请切到该页后再试`);
      }

      const composed = await composeAnnotatedImage({
        captureResult,
        annotations: page.annotations,
        includeSidebar: state.includeLegend,
        pageNum: page.pageNum,
        pageTitle: page.title
      });

      const titleSlug = sanitizeFilename(page.title || formatDisplayUrl(page.url), `page-${page.pageNum}`);
      const filename = `P${page.pageNum}-${titleSlug}.png`;

      exportedPages.push({
        pageNum: page.pageNum,
        title: page.title || formatDisplayUrl(page.url),
        url: page.url,
        filename,
        pngDataUrl: composed.dataUrl,
        annotations: page.annotations,
        metrics: captureResult.metrics
      });
    }

    if (temporarilyNavigated && originalUrl && state.webview) {
      await loadUrlAndWaitInWebview(originalUrl);
      state.suppressNavigationSideEffects = false;
    }

    const promptMarkdown = buildMultiPagePrompt(exportedPages, proj.name);
    const jsonData = {
      exportedAt: new Date().toISOString(),
      tool: 'Notelet（小纸条）',
      projectName: proj.name,
      totalPages: exportedPages.length,
      totalNotes: exportedPages.reduce((s, p) => s + p.annotations.length, 0),
      pages: exportedPages.map((p) => ({
        pageCode: `P${p.pageNum}`,
        title: p.title,
        url: p.url,
        image: `images/${p.filename}`,
        viewport: p.metrics ? { width: p.metrics.innerWidth, height: p.metrics.innerHeight } : null,
        notes: p.annotations.map((a, idx) => ({
          code: formatPinCode(p.pageNum, idx),
          category: a.category,
          note: a.note,
          docRect: a.docRect,
          element: a.element || null
        }))
      }))
    };

    const res = await window.annotatorAPI.exportSessionZip({
      projectName: proj.name,
      pages: exportedPages.map((p) => ({
        filename: p.filename,
        pngDataUrl: p.pngDataUrl
      })),
      promptMarkdown,
      jsonData
    });

    if (res && res.saved) {
      await window.annotatorAPI.copyText(promptMarkdown);
      showToast(
        `✓ 已导出「${proj.name}」（${exportedPages.length} 页 + PROMPT.md），提示词已复制`,
        'success',
        9000,
        {
          label: '清零本项目',
          onClick: () => resetCurrentProject()
        }
      );
    }
  } catch (err) {
    showToast(`导出 ZIP 失败：${err.message || err}`, 'error', 3800);
  } finally {
    state.suppressNavigationSideEffects = false;
    els.btnExportZipLabel.textContent = origLabel;
    state.isExporting = false;
    renderSessionStrip();
  }
}

async function handleCopyCurrentImage() {
  if (state.isExporting) return;
  state.isExporting = true;
  const span = els.btnCopyImage.querySelector('span');
  const orig = span.textContent;
  span.textContent = '合成中…';

  try {
    const { composed, rec } = await generateCurrentPageImage();
    await window.annotatorAPI.copyImage(composed.dataUrl);
    showToast(`✓ 已复制 P${rec.pageNum} 标注图（含 ${composed.includedCount} 张纸条），直接 ⌘V 贴给 AI！`, 'success', 3200);
  } catch (err) {
    showToast(`复制失败：${err.message || err}`, 'error', 3600);
  } finally {
    span.textContent = orig;
    state.isExporting = false;
    renderSessionStrip();
  }
}

async function handleCopyAllPrompt() {
  const proj = getCurrentProject();
  const pages = [...proj.pages]
    .filter((p) => p.annotations && p.annotations.length > 0)
    .sort((a, b) => a.pageNum - b.pageNum);

  if (!pages.length) return;

  let prompt;
  if (pages.length === 1) {
    const p = pages[0];
    prompt = buildStructuredPrompt(p.annotations, { ...p.metrics, url: p.url, title: p.title }, p.pageNum);
  } else {
    const prepared = pages.map((p) => ({
      ...p,
      filename: `P${p.pageNum}-${sanitizeFilename(p.title || formatDisplayUrl(p.url), `page-${p.pageNum}`)}.png`
    }));
    prompt = buildMultiPagePrompt(prepared, proj.name);
  }

  await window.annotatorAPI.copyText(prompt);
  const totalNotes = pages.reduce((s, p) => s + p.annotations.length, 0);
  showToast(`✓ 已复制「${proj.name}」Prompt（${pages.length} 页 · ${totalNotes} 张纸条）`, 'success', 3000);
}

async function handleOpenPreview() {
  if (state.isExporting) return;
  state.isExporting = true;
  const span = els.btnPreviewExport.querySelector('span');
  const orig = span.textContent;
  span.textContent = '正在生成预览…';

  try {
    const { composed, rec } = await generateCurrentPageImage();
    els.previewImg.src = composed.dataUrl;
    els.previewMeta.textContent = `P${rec.pageNum} · ${composed.width} × ${composed.height} px · 包含 ${composed.includedCount}/${composed.totalCount} 张纸条`;
    els.previewModal.classList.remove('hidden');
  } catch (err) {
    showToast(`生成预览失败：${err.message || err}`, 'error', 3600);
  } finally {
    span.textContent = orig;
    state.isExporting = false;
    renderSessionStrip();
  }
}

async function handleSavePng() {
  try {
    let dataUrl = state.lastPreviewDataUrl;
    const rec = getCurrentPageRecord();
    if (!dataUrl || els.previewModal.classList.contains('hidden')) {
      const res = await generateCurrentPageImage();
      dataUrl = res.composed.dataUrl;
    }
    const defaultName = rec
      ? `P${rec.pageNum}-${sanitizeFilename(rec.title || formatDisplayUrl(rec.url), 'page')}.png`
      : undefined;
    const res = await window.annotatorAPI.saveImage({ dataUrl, defaultName });
    if (res && res.saved) {
      showToast(`✓ 已保存标注图：${res.filePath}`, 'success', 3400);
    }
  } catch (err) {
    showToast(`保存失败：${err.message || err}`, 'error', 3600);
  }
}

// --- Event Wiring ---
function bindEvents() {
  els.urlForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = els.urlInput.value.trim();
    if (!val) return;
    if (val.startsWith('demo://') && state.paths?.demoPageUrl) {
      const hashIdx = val.indexOf('#');
      const hash = hashIdx >= 0 ? val.slice(hashIdx) : '#/overview';
      navigateTo(state.paths.demoPageUrl + hash);
      return;
    }
    if (val.startsWith('doc://')) {
      return;
    }
    // If user pasted a local non-HTML document path (macOS/Linux or Windows C:\...)
    const isLocalPath = val.startsWith('/') || val.startsWith('file://') || /^[A-Za-z]:[\\/]/.test(val);
    if (isLocalPath && !/\.html?([?#].*)?$/i.test(val)) {
      const cleanPath = val.startsWith('file://') ? decodeURIComponent(val.replace(/^file:\/\//, '')) : val;
      await importLocalPaths([cleanPath]);
      return;
    }
    if (/^[A-Za-z]:[\\/]/.test(val)) {
      await importLocalPaths([val]);
      return;
    }
    navigateTo(val);
  });

  els.btnBack.addEventListener('click', () => state.webview?.canGoBack() && state.webview.goBack());
  els.btnForward.addEventListener('click', () => state.webview?.canGoForward() && state.webview.goForward());
  els.btnReload.addEventListener('click', () => state.webview?.reload());

  const openFilePicker = async () => {
    try {
      const res = await window.annotatorAPI.openFileDialog();
      if (res) await openImportedResult(res);
    } catch (err) {
      showToast(`导入失败：${err.message || err}`, 'error', 4200);
    }
  };
  els.btnOpenFile.addEventListener('click', openFilePicker);
  els.blankImportBtn.addEventListener('click', openFilePicker);
  els.blankDemoBtn.addEventListener('click', () => {
    if (state.paths?.demoPageUrl) {
      navigateTo(`${state.paths.demoPageUrl}#/overview`);
    }
  });

  els.viewportSwitcher.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (btn && btn.dataset.vp) setViewport(btn.dataset.vp);
  });

  els.modeSwitcher.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-btn');
    if (btn && btn.dataset.mode) setMode(btn.dataset.mode);
  });

  els.btnToggleSidebar.addEventListener('click', () => {
    state.sidebarOpen = !state.sidebarOpen;
    els.sidebar.classList.toggle('hidden', !state.sidebarOpen);
    els.btnToggleSidebar.classList.toggle('active', state.sidebarOpen);
    if (state.webviewReady) {
      setTimeout(() => state.webview.send('get-metrics'), 120);
    }
  });

  els.toggleShowPins.addEventListener('change', (e) => {
    state.showPinsInBrowse = e.target.checked;
    renderPins();
  });

  els.toastAction.addEventListener('click', () => {
    if (typeof toastActionHandler === 'function') {
      const fn = toastActionHandler;
      toastActionHandler = null;
      fn();
    }
  });

  // Project controls
  els.projectSelect.addEventListener('change', (e) => {
    switchProject(e.target.value);
  });
  els.btnNewProject.addEventListener('click', () => openProjectEditor('create'));
  els.btnRenameProject.addEventListener('click', () => openProjectEditor('rename'));
  els.btnDeleteProject.addEventListener('click', deleteCurrentProject);
  els.projectEditorCancel.addEventListener('click', closeProjectEditor);
  els.projectEditorForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submitProjectEditor();
  });
  els.projectNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeProjectEditor();
    }
  });

  els.btnClearPage.addEventListener('click', () => {
    const rec = getCurrentPageRecord();
    if (!rec) return;
    removePageFromSession(rec.key);
    showToast(`已清空 P${rec.pageNum} 的纸条`, 'default', 1800);
  });

  els.btnResetSession.addEventListener('click', resetCurrentProject);

  els.captureScope.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn || !btn.dataset.scope) return;
    state.captureScope = btn.dataset.scope;
    for (const b of els.captureScope.querySelectorAll('.seg-btn')) {
      b.classList.toggle('active', b === btn);
    }
    scheduleCurrentPageSnapshot();
  });

  els.toggleIncludeLegend.addEventListener('change', (e) => {
    state.includeLegend = e.target.checked;
  });

  // Popover controls
  els.popoverCats.addEventListener('click', (e) => {
    const chip = e.target.closest('.cat-chip');
    if (chip && chip.dataset.cat) {
      setPopoverCategory(chip.dataset.cat);
      renderPins();
    }
  });

  els.popoverClose.addEventListener('click', closePopover);
  els.popoverCancel.addEventListener('click', closePopover);
  els.popoverSave.addEventListener('click', commitPopover);
  els.popoverDelete.addEventListener('click', () => {
    if (state.popover.editingId) deleteAnnotation(state.popover.editingId);
  });

  els.popoverTextarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      commitPopover();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closePopover();
    }
  });

  // Export buttons
  els.btnExportZip.addEventListener('click', handleExportZip);
  els.btnCopyImage.addEventListener('click', handleCopyCurrentImage);
  els.btnCopyPrompt.addEventListener('click', handleCopyAllPrompt);
  els.btnPreviewExport.addEventListener('click', handleOpenPreview);

  // Preview modal controls
  els.previewClose.addEventListener('click', () => els.previewModal.classList.add('hidden'));
  els.previewModal.addEventListener('click', (e) => {
    if (e.target === els.previewModal) els.previewModal.classList.add('hidden');
  });
  els.previewCopyImg.addEventListener('click', async () => {
    if (!state.lastPreviewDataUrl) return;
    await window.annotatorAPI.copyImage(state.lastPreviewDataUrl);
    showToast('✓ 已复制当前页标注图到剪贴板，直接 ⌘V 贴给 AI！', 'success', 2800);
  });
  els.previewCopyPrompt.addEventListener('click', handleCopyAllPrompt);
  els.previewSavePng.addEventListener('click', handleSavePng);

  // Drag & Drop local HTML file
  let dragCounter = 0;
  window.addEventListener('dragenter', (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
      dragCounter += 1;
      els.dropOverlay.classList.remove('hidden');
    }
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => {
    dragCounter = Math.max(0, dragCounter - 1);
    if (dragCounter === 0) els.dropOverlay.classList.add('hidden');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragCounter = 0;
    els.dropOverlay.classList.add('hidden');
    const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (!files.length) return;
    const paths = files.map((f) => window.annotatorAPI.getPathForFile(f)).filter(Boolean);
    if (paths.length) {
      await importLocalPaths(paths);
    }
  });

  // Global keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement && document.activeElement.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable;
    const mod = e.metaKey || e.ctrlKey;

    if (mod && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      els.urlInput.focus();
      els.urlInput.select();
      return;
    }

    if (mod && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      if (state.webview) state.webview.reload();
      return;
    }

    if (mod && e.shiftKey && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      if (getActivePages().length) handleExportZip();
      return;
    }

    if (mod && e.shiftKey && e.key === 'Backspace' && !isTyping) {
      e.preventDefault();
      if (getActivePages().length || state.currentUrl) resetCurrentProject();
      return;
    }

    if (mod && e.shiftKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      if (getCurrentAnnotations().length) handleCopyCurrentImage();
      return;
    }

    if (mod && e.shiftKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      if (getActivePages().length) handleCopyAllPrompt();
      return;
    }

    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (getCurrentAnnotations().length) handleSavePng();
      return;
    }

    if (mod && e.key.toLowerCase() === 'z' && !isTyping) {
      const rec = getCurrentPageRecord();
      if (rec && rec.annotations.length) {
        e.preventDefault();
        rec.annotations.pop();
        if (rec.annotations.length === 0) {
          setActivePages(getActivePages().filter((p) => p.key !== rec.key));
        } else {
          scheduleCurrentPageSnapshot();
        }
        persistSession();
        renderAll();
        showToast('已撤销本页上一张纸条', 'default', 1600);
      }
      return;
    }

    if (e.key === 'Escape') {
      if (!els.previewModal.classList.contains('hidden')) {
        els.previewModal.classList.add('hidden');
      } else if (state.popover.open) {
        closePopover();
      } else if (state.mode === 'annotate') {
        setMode('browse');
      }
      return;
    }

    if (!isTyping && !mod && !e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setMode(state.mode === 'annotate' ? 'browse' : 'annotate');
    }
  });
}

// --- Boot: Direct into Browser ---
async function init() {
  state.paths = await window.annotatorAPI.getPaths();
  if (state.paths.platform !== 'darwin') {
    document.body.classList.add('platform-win');
    for (const kbd of document.querySelectorAll('kbd')) {
      kbd.textContent = kbd.textContent.replace(/⌘/g, 'Ctrl+');
    }
  }
  restoreSession();
  bindEvents();

  const lastUrl = loadLastUrl();
  const initialUrl = lastUrl || `${state.paths.demoPageUrl}#/overview`;
  navigateTo(initialUrl);
  renderAll();
}

init();
