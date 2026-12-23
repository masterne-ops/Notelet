const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const mammoth = require('mammoth');
const XLSX = require('xlsx');
const JSZip = require('jszip');

const CACHE_ROOT = path.join(os.tmpdir(), 'xiaozhitiao-doc-cache');
const PDFJS_ASSETS_DIR = path.join(__dirname, 'assets', 'pdfjs');
let docServerPort = 0;
let docServerPromise = null;

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm'
};

function startDocServer() {
  if (docServerPromise) return docServerPromise;
  fs.mkdirSync(CACHE_ROOT, { recursive: true });

  docServerPromise = new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
        let targetPath = '';
        if (reqPath.startsWith('/_pdfjs/')) {
          const rel = path.normalize(reqPath.slice('/_pdfjs/'.length)).replace(/^(\.\.[/\\])+/, '');
          targetPath = path.join(PDFJS_ASSETS_DIR, rel);
        } else {
          const rel = path.normalize(reqPath.replace(/^\/+/, '')).replace(/^(\.\.[/\\])+/, '');
          targetPath = path.join(CACHE_ROOT, rel);
        }
        if (!targetPath || !fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(targetPath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
          'Cache-Control': 'no-cache'
        });
        fs.createReadStream(targetPath).pipe(res);
      } catch (_) {
        res.writeHead(500);
        res.end('Error');
      }
    });
    server.listen(0, '127.0.0.1', () => {
      docServerPort = server.address().port;
      resolve(docServerPort);
    });
  });
  return docServerPromise;
}

function getCacheUrl(dir, relFile, hash = '') {
  if (docServerPort) {
    const folder = path.basename(dir);
    return `http://127.0.0.1:${docServerPort}/${encodeURIComponent(folder)}/${relFile}${hash}`;
  }
  return `${pathToFileURL(path.join(dir, relFile)).href}${hash}`;
}

const SUPPORTED_EXTS = {
  html: ['.html', '.htm'],
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.avif'],
  pdf: ['.pdf'],
  word: ['.docx', '.doc', '.rtf'],
  excel: ['.xlsx', '.xls', '.csv', '.tsv'],
  ppt: ['.pptx', '.ppt']
};

const ALL_EXTENSIONS = Object.values(SUPPORTED_EXTS).flat().map((e) => e.slice(1));

function getFileCategory(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  for (const [cat, exts] of Object.entries(SUPPORTED_EXTS)) {
    if (exts.includes(ext)) return cat;
  }
  return null;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function createCacheDir(seed) {
  fs.mkdirSync(CACHE_ROOT, { recursive: true });
  const hash = crypto.createHash('md5').update(`${seed}:${Date.now()}`).digest('hex').slice(0, 12);
  const dir = path.join(CACHE_ROOT, hash);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function findExecutable(candidates) {
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function findSoffice() {
  return findExecutable([
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
    '/opt/homebrew/bin/soffice',
    '/usr/local/bin/soffice',
    'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
    'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe'
  ]);
}

function findPdftoppm() {
  return findExecutable([
    '/opt/homebrew/bin/pdftoppm',
    '/usr/local/bin/pdftoppm',
    '/usr/bin/pdftoppm'
  ]);
}

function findPdfinfo() {
  return findExecutable([
    '/opt/homebrew/bin/pdfinfo',
    '/usr/local/bin/pdfinfo',
    '/usr/bin/pdfinfo'
  ]);
}

// --- Shared Viewer Shell CSS ---
const VIEWER_BASE_CSS = `
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    font-family: "PingFang SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: #eef1f6;
    color: #0f172a;
    -webkit-font-smoothing: antialiased;
  }
  .doc-bar {
    position: sticky;
    top: 0;
    z-index: 50;
    height: 46px;
    background: rgba(255, 255, 255, 0.94);
    backdrop-filter: blur(8px);
    border-bottom: 1px solid #e2e8f0;
    padding: 0 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
  }
  .doc-bar-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .doc-kind {
    padding: 2px 8px;
    border-radius: 6px;
    font-size: 11px;
    font-weight: 700;
    background: #0f172a;
    color: #fff;
    flex-shrink: 0;
  }
  .doc-name {
    font-weight: 600;
    color: #1e293b;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .doc-nav {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .nav-btn {
    height: 28px;
    padding: 0 10px;
    border-radius: 7px;
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #1e293b;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .nav-btn:hover:not(:disabled) { background: #f1f5f9; }
  .nav-btn:disabled { opacity: 0.4; cursor: default; }
  .nav-pill {
    height: 28px;
    padding: 0 10px;
    border-radius: 7px;
    border: 1px solid transparent;
    background: transparent;
    color: #475569;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .nav-pill:hover { background: #e2e8f0; color: #0f172a; }
  .nav-pill.active { background: #2563eb; color: #ffffff; }
  .page-indicator {
    font-family: "SF Mono", Menlo, monospace;
    font-size: 12px;
    color: #475569;
    padding: 0 6px;
  }
`;

// --- 1. Image(s) Converter ---
async function convertImages(filePaths) {
  const firstBase = path.basename(filePaths[0]);
  const dir = createCacheDir(filePaths.join('|'));
  const items = [];

  for (let i = 0; i < filePaths.length; i += 1) {
    const src = filePaths[i];
    const ext = path.extname(src).toLowerCase() || '.png';
    const baseName = path.basename(src);
    const localName = `img-${String(i + 1).padStart(2, '0')}${ext}`;
    fs.copyFileSync(src, path.join(dir, localName));
    items.push({ index: i + 1, name: baseName, src: localName });
  }

  const title = items.length === 1 ? firstBase : `图片集 (${items.length} 张) · ${firstBase}`;
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    ${VIEWER_BASE_CSS}
    .doc-kind { background: #0ea5e9; }
    .img-stage {
      min-height: calc(100vh - 46px);
      padding: 28px;
      display: flex;
      align-items: flex-start;
      justify-content: center;
      overflow: auto;
    }
    .img-card {
      background: #ffffff;
      border-radius: 12px;
      padding: 12px;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.1);
      border: 1px solid #e2e8f0;
      max-width: 100%;
    }
    .img-card img {
      display: block;
      max-width: 100%;
      height: auto;
      border-radius: 6px;
    }
    .img-card.actual-size {
      max-width: none;
    }
    .img-card.actual-size img {
      max-width: none;
    }
    .img-dim {
      font-family: "SF Mono", Menlo, monospace;
      font-size: 11.5px;
      color: #64748b;
    }
  </style>
</head>
<body>
  <div class="doc-bar">
    <div class="doc-bar-left">
      <span class="doc-kind">图片</span>
      <span id="img-name" class="doc-name"></span>
      <span id="img-dim" class="img-dim"></span>
    </div>
    <div class="doc-nav">
      <button id="btn-zoom" class="nav-btn">切换 100% 原图</button>
      ${items.length > 1 ? `
        <button id="btn-prev" class="nav-btn">← 上一张</button>
        <span id="page-ind" class="page-indicator"></span>
        <button id="btn-next" class="nav-btn">下一张 →</button>
      ` : ''}
    </div>
  </div>
  <main class="img-stage">
    <div id="img-card" class="img-card">
      <img id="main-img" alt="预览图片" />
    </div>
  </main>
  <script>
    const ITEMS = ${JSON.stringify(items)};
    const imgEl = document.getElementById('main-img');
    const cardEl = document.getElementById('img-card');
    const nameEl = document.getElementById('img-name');
    const dimEl = document.getElementById('img-dim');
    const zoomBtn = document.getElementById('btn-zoom');
    let actual = false;

    zoomBtn.addEventListener('click', () => {
      actual = !actual;
      cardEl.classList.toggle('actual-size', actual);
      zoomBtn.textContent = actual ? '适应窗口宽度' : '切换 100% 原图';
    });

    imgEl.addEventListener('load', () => {
      dimEl.textContent = imgEl.naturalWidth + ' × ' + imgEl.naturalHeight + ' px';
    });

    function getIdx() {
      const m = location.hash.match(/image-(\\d+)/);
      const n = m ? parseInt(m[1], 10) : 1;
      return Math.max(1, Math.min(ITEMS.length, n));
    }

    function render() {
      const idx = getIdx();
      const item = ITEMS[idx - 1];
      imgEl.src = item.src;
      imgEl.setAttribute('data-image', item.name);
      nameEl.textContent = item.name;
      document.title = ITEMS.length > 1 ? (item.name + ' (' + idx + '/' + ITEMS.length + ')') : item.name;
      const prev = document.getElementById('btn-prev');
      const next = document.getElementById('btn-next');
      const ind = document.getElementById('page-ind');
      if (prev) prev.disabled = idx <= 1;
      if (next) next.disabled = idx >= ITEMS.length;
      if (ind) ind.textContent = idx + ' / ' + ITEMS.length;
    }

    if (ITEMS.length > 1) {
      document.getElementById('btn-prev').addEventListener('click', () => {
        const i = getIdx();
        if (i > 1) location.hash = '#/image-' + (i - 1);
      });
      document.getElementById('btn-next').addEventListener('click', () => {
        const i = getIdx();
        if (i < ITEMS.length) location.hash = '#/image-' + (i + 1);
      });
      window.addEventListener('keydown', (e) => {
        const i = getIdx();
        if (e.key === 'ArrowLeft' && i > 1) location.hash = '#/image-' + (i - 1);
        if (e.key === 'ArrowRight' && i < ITEMS.length) location.hash = '#/image-' + (i + 1);
      });
    }

    window.addEventListener('hashchange', render);
    if (!location.hash && ITEMS.length > 1) location.hash = '#/image-1';
    render();
  </script>
</body>
</html>`;

  const outHtml = path.join(dir, 'viewer.html');
  fs.writeFileSync(outHtml, html, 'utf8');
  const hash = items.length > 1 ? '#/image-1' : '';
  return {
    url: getCacheUrl(dir, 'viewer.html', hash),
    title,
    kind: 'image',
    pageCount: items.length
  };
}

// --- 2b. Cross-Platform PDF Viewer via Offline pdf.js (Windows / zero-binary fallback) ---
async function convertPdfWithPdfJs(filePath, kindLabel = 'PDF', accentColor = '#ef4444') {
  await startDocServer();
  const baseName = path.basename(filePath);
  const dir = createCacheDir(`pdfjs-${filePath}`);
  fs.copyFileSync(filePath, path.join(dir, 'source.pdf'));

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(baseName)} - 第 1 页</title>
  <style>
    ${VIEWER_BASE_CSS}
    .doc-kind { background: ${accentColor}; }
    .pdf-stage {
      min-height: calc(100vh - 46px);
      padding: 24px 28px 48px;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .pdf-page-card {
      background: #ffffff;
      border-radius: 8px;
      box-shadow: 0 12px 36px rgba(15, 23, 42, 0.14);
      overflow: hidden;
      max-width: 980px;
      width: 100%;
      display: flex;
      justify-content: center;
    }
    .pdf-page-card canvas {
      display: block;
      width: 100%;
      height: auto;
    }
    .page-select {
      height: 28px;
      border-radius: 7px;
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #0f172a;
      font-size: 12px;
      padding: 0 8px;
    }
    .loading-msg {
      padding: 48px;
      color: #64748b;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="doc-bar">
    <div class="doc-bar-left">
      <span class="doc-kind">${escapeHtml(kindLabel)}</span>
      <span class="doc-name">${escapeHtml(baseName)}</span>
    </div>
    <div class="doc-nav">
      <button id="btn-prev" class="nav-btn" disabled>← 上一页</button>
      <select id="page-select" class="page-select"></select>
      <button id="btn-next" class="nav-btn" disabled>下一页 →</button>
    </div>
  </div>
  <main class="pdf-stage">
    <div id="pdf-card" class="pdf-page-card" data-pdf-page="1">
      <div id="loading-msg" class="loading-msg">正在渲染 PDF 页面…</div>
      <canvas id="pdf-canvas" style="display:none;"></canvas>
    </div>
  </main>
  <script type="module">
    import * as pdfjsLib from '/_pdfjs/pdf.min.mjs';
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/_pdfjs/pdf.worker.min.mjs';

    const FILE_NAME = ${JSON.stringify(baseName)};
    const canvas = document.getElementById('pdf-canvas');
    const ctx = canvas.getContext('2d');
    const cardEl = document.getElementById('pdf-card');
    const loadingEl = document.getElementById('loading-msg');
    const selEl = document.getElementById('page-select');
    const prevBtn = document.getElementById('btn-prev');
    const nextBtn = document.getElementById('btn-next');

    let pdfDoc = null;
    let renderToken = 0;

    function getPageNum() {
      const m = location.hash.match(/page-(\\d+)/);
      const n = m ? parseInt(m[1], 10) : 1;
      const total = pdfDoc ? pdfDoc.numPages : 1;
      return Math.max(1, Math.min(total, n));
    }

    function go(n) {
      if (!pdfDoc) return;
      const clamped = Math.max(1, Math.min(pdfDoc.numPages, n));
      location.hash = '#/page-' + clamped;
      window.scrollTo({ top: 0, behavior: 'instant' });
    }

    async function renderPage() {
      if (!pdfDoc) return;
      const token = ++renderToken;
      const n = getPageNum();
      cardEl.setAttribute('data-pdf-page', String(n));
      selEl.value = String(n);
      prevBtn.disabled = n <= 1;
      nextBtn.disabled = n >= pdfDoc.numPages;
      document.title = FILE_NAME + ' - 第 ' + n + ' 页';

      const page = await pdfDoc.getPage(n);
      if (token !== renderToken) return;
      const baseVp = page.getViewport({ scale: 1 });
      const targetWidth = Math.min(980, window.innerWidth - 56);
      const scale = Math.max(1.5, (targetWidth / baseVp.width) * (window.devicePixelRatio || 2));
      const vp = page.getViewport({ scale });

      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      loadingEl.style.display = 'none';
      canvas.style.display = 'block';
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
    }

    try {
      pdfDoc = await pdfjsLib.getDocument('./source.pdf').promise;
      selEl.innerHTML = '';
      for (let i = 1; i <= pdfDoc.numPages; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = '第 ' + i + ' / ' + pdfDoc.numPages + ' 页';
        selEl.appendChild(opt);
      }
      prevBtn.addEventListener('click', () => go(getPageNum() - 1));
      nextBtn.addEventListener('click', () => go(getPageNum() + 1));
      selEl.addEventListener('change', () => go(parseInt(selEl.value, 10)));
      window.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') go(getPageNum() - 1);
        if (e.key === 'ArrowRight') go(getPageNum() + 1);
      });
      window.addEventListener('hashchange', renderPage);
      if (!location.hash) location.hash = '#/page-1';
      await renderPage();
    } catch (err) {
      loadingEl.textContent = 'PDF 加载失败：' + (err && err.message ? err.message : err);
    }
  </script>
</body>
</html>`;

  const outHtml = path.join(dir, 'viewer.html');
  fs.writeFileSync(outHtml, html, 'utf8');
  return {
    url: getCacheUrl(dir, 'viewer.html', '#/page-1'),
    title: `${baseName} - 第 1 页`,
    kind: 'pdf',
    pageCount: 1
  };
}

// --- 2. PDF Converter (native pdftoppm when available, else built-in offline pdf.js) ---
async function convertPdf(filePath, kindLabel = 'PDF', accentColor = '#ef4444') {
  const pdftoppm = findPdftoppm();
  if (!pdftoppm) {
    return convertPdfWithPdfJs(filePath, kindLabel, accentColor);
  }

  const baseName = path.basename(filePath);
  const dir = createCacheDir(filePath);

  let totalPages = 0;
  const pdfinfo = findPdfinfo();
  if (pdfinfo) {
    try {
      const infoOut = execFileSync(pdfinfo, [filePath], { encoding: 'utf8', timeout: 10000 });
      const m = infoOut.match(/^Pages:\s+(\d+)/m);
      if (m) totalPages = parseInt(m[1], 10);
    } catch (_) {}
  }

  const maxPages = 60;
  const args = ['-png', '-r', '150'];
  if (totalPages > maxPages) {
    args.push('-f', '1', '-l', String(maxPages));
  }
  const outPrefix = path.join(dir, 'page');
  args.push(filePath, outPrefix);

  execFileSync(pdftoppm, args, { timeout: 60000 });

  const pageFiles = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('page-') && f.endsWith('.png'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  if (!pageFiles.length) {
    throw new Error('PDF 转换未生成页面图像，请检查文件是否加密或损坏。');
  }

  const truncatedNote = totalPages > maxPages ? `（共 ${totalPages} 页，已加载前 ${maxPages} 页）` : '';

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(baseName)} - 第 1 页</title>
  <style>
    ${VIEWER_BASE_CSS}
    .doc-kind { background: ${accentColor}; }
    .pdf-stage {
      min-height: calc(100vh - 46px);
      padding: 24px 28px 48px;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .pdf-page-card {
      background: #ffffff;
      border-radius: 8px;
      box-shadow: 0 12px 36px rgba(15, 23, 42, 0.14);
      overflow: hidden;
      max-width: 980px;
      width: 100%;
    }
    .pdf-page-card img {
      display: block;
      width: 100%;
      height: auto;
    }
    .page-select {
      height: 28px;
      border-radius: 7px;
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #0f172a;
      font-size: 12px;
      padding: 0 8px;
    }
    .trunc-note { font-size: 11.5px; color: #b45309; }
  </style>
</head>
<body>
  <div class="doc-bar">
    <div class="doc-bar-left">
      <span class="doc-kind">${escapeHtml(kindLabel)}</span>
      <span class="doc-name">${escapeHtml(baseName)}</span>
      ${truncatedNote ? `<span class="trunc-note">${escapeHtml(truncatedNote)}</span>` : ''}
    </div>
    <div class="doc-nav">
      <button id="btn-prev" class="nav-btn">← 上一页</button>
      <select id="page-select" class="page-select"></select>
      <button id="btn-next" class="nav-btn">下一页 →</button>
    </div>
  </div>
  <main class="pdf-stage">
    <div id="pdf-card" class="pdf-page-card" data-pdf-page="1">
      <img id="pdf-img" alt="PDF 页面" />
    </div>
  </main>
  <script>
    const FILE_NAME = ${JSON.stringify(baseName)};
    const PAGES = ${JSON.stringify(pageFiles)};
    const imgEl = document.getElementById('pdf-img');
    const cardEl = document.getElementById('pdf-card');
    const selEl = document.getElementById('page-select');
    const prevBtn = document.getElementById('btn-prev');
    const nextBtn = document.getElementById('btn-next');

    PAGES.forEach((_, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx + 1);
      opt.textContent = '第 ' + (idx + 1) + ' / ' + PAGES.length + ' 页';
      selEl.appendChild(opt);
    });

    function getPageNum() {
      const m = location.hash.match(/page-(\\d+)/);
      const n = m ? parseInt(m[1], 10) : 1;
      return Math.max(1, Math.min(PAGES.length, n));
    }

    function go(n) {
      const clamped = Math.max(1, Math.min(PAGES.length, n));
      location.hash = '#/page-' + clamped;
      window.scrollTo({ top: 0, behavior: 'instant' });
    }

    function render() {
      const n = getPageNum();
      imgEl.src = PAGES[n - 1];
      cardEl.setAttribute('data-pdf-page', String(n));
      selEl.value = String(n);
      prevBtn.disabled = n <= 1;
      nextBtn.disabled = n >= PAGES.length;
      document.title = FILE_NAME + ' - 第 ' + n + ' 页';
    }

    prevBtn.addEventListener('click', () => go(getPageNum() - 1));
    nextBtn.addEventListener('click', () => go(getPageNum() + 1));
    selEl.addEventListener('change', () => go(parseInt(selEl.value, 10)));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') go(getPageNum() - 1);
      if (e.key === 'ArrowRight') go(getPageNum() + 1);
    });
    window.addEventListener('hashchange', render);
    if (!location.hash) location.hash = '#/page-1';
    render();
  </script>
</body>
</html>`;

  const outHtml = path.join(dir, 'viewer.html');
  fs.writeFileSync(outHtml, html, 'utf8');
  return {
    url: getCacheUrl(dir, 'viewer.html', '#/page-1'),
    title: `${baseName} - 第 1 页`,
    kind: 'pdf',
    pageCount: pageFiles.length
  };
}

// --- 3. Word Converter (.docx via mammoth, .doc/.rtf via macOS textutil) ---
async function convertWord(filePath) {
  const baseName = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const dir = createCacheDir(filePath);
  let bodyHtml = '';

  if (ext === '.docx') {
    const res = await mammoth.convertToHtml(
      { path: filePath },
      {
        convertImage: mammoth.images.imgElement((image) =>
          image.read('base64').then((b64) => ({
            src: `data:${image.contentType};base64,${b64}`
          }))
        )
      }
    );
    bodyHtml = res.value || '<p>（文档内容为空）</p>';
  } else {
    if (!fs.existsSync('/usr/bin/textutil')) {
      throw new Error('Windows 下暂不支持旧版 .doc/.rtf 直接解析，请先另存为 .docx 或导出 PDF 后拖入 Notelet。');
    }
    const rawHtmlPath = path.join(dir, 'raw.html');
    execFileSync('/usr/bin/textutil', ['-convert', 'html', '-output', rawHtmlPath, filePath], { timeout: 20000 });
    const raw = fs.readFileSync(rawHtmlPath, 'utf8');
    const bodyMatch = raw.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    bodyHtml = bodyMatch ? bodyMatch[1] : raw;
  }

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(baseName)}</title>
  <style>
    ${VIEWER_BASE_CSS}
    .doc-kind { background: #2563eb; }
    .word-stage {
      padding: 28px 24px 72px;
      display: flex;
      justify-content: center;
    }
    .word-paper {
      width: 100%;
      max-width: 860px;
      background: #ffffff;
      border-radius: 10px;
      box-shadow: 0 10px 32px rgba(15, 23, 42, 0.1);
      border: 1px solid #e2e8f0;
      padding: 52px 60px;
      line-height: 1.75;
      font-size: 15px;
      color: #1e293b;
      word-break: break-word;
    }
    .word-paper h1 { font-size: 26px; margin: 0 0 18px; color: #0f172a; line-height: 1.35; }
    .word-paper h2 { font-size: 20px; margin: 28px 0 12px; color: #0f172a; border-bottom: 1px solid #f1f5f9; padding-bottom: 6px; }
    .word-paper h3 { font-size: 17px; margin: 22px 0 10px; color: #1e293b; }
    .word-paper p { margin: 0 0 12px; }
    .word-paper ul, .word-paper ol { margin: 0 0 14px; padding-left: 24px; }
    .word-paper li { margin-bottom: 6px; }
    .word-paper img { max-width: 100%; height: auto; border-radius: 6px; margin: 12px 0; }
    .word-paper table {
      width: 100%;
      border-collapse: collapse;
      margin: 18px 0;
      font-size: 13.5px;
    }
    .word-paper th, .word-paper td {
      border: 1px solid #cbd5e1;
      padding: 8px 12px;
      text-align: left;
      vertical-align: top;
    }
    .word-paper tr:first-child td, .word-paper th {
      background: #f8fafc;
      font-weight: 600;
    }
    .word-paper blockquote {
      border-left: 3px solid #3b82f6;
      padding-left: 14px;
      margin: 14px 0;
      color: #475569;
    }
  </style>
</head>
<body>
  <div class="doc-bar">
    <div class="doc-bar-left">
      <span class="doc-kind">Word</span>
      <span class="doc-name">${escapeHtml(baseName)}</span>
    </div>
    <div class="doc-nav">
      <span class="page-indicator">点击任意段落、标题或表格单元格即可贴纸条</span>
    </div>
  </div>
  <main class="word-stage">
    <article class="word-paper">${bodyHtml}</article>
  </main>
</body>
</html>`;

  const outHtml = path.join(dir, 'viewer.html');
  fs.writeFileSync(outHtml, html, 'utf8');
  return {
    url: getCacheUrl(dir, 'viewer.html'),
    title: baseName,
    kind: 'word',
    pageCount: 1
  };
}

// --- 4. Excel Converter (.xlsx / .xls / .csv / .tsv via SheetJS) ---
function colIndexToLetter(colIdx) {
  let s = '';
  let n = colIdx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function buildSheetTableHtml(sheet, sheetName) {
  const ref = sheet['!ref'];
  if (!ref) return '<div class="empty-sheet">（此工作表为空）</div>';

  const range = XLSX.utils.decode_range(ref);
  const maxRows = Math.min(range.e.r, range.s.r + 499);
  const maxCols = Math.min(range.e.c, range.s.c + 49);
  const truncated = range.e.r > maxRows || range.e.c > maxCols;

  const merges = sheet['!merges'] || [];
  const mergeStart = new Map();
  const mergeSkip = new Set();
  for (const m of merges) {
    mergeStart.set(`${m.s.r}:${m.s.c}`, {
      rowspan: Math.min(m.e.r, maxRows) - m.s.r + 1,
      colspan: Math.min(m.e.c, maxCols) - m.s.c + 1
    });
    for (let r = m.s.r; r <= Math.min(m.e.r, maxRows); r += 1) {
      for (let c = m.s.c; c <= Math.min(m.e.c, maxCols); c += 1) {
        if (r === m.s.r && c === m.s.c) continue;
        mergeSkip.add(`${r}:${c}`);
      }
    }
  }

  let html = '<table class="xl-table"><thead><tr><th class="xl-corner"></th>';
  for (let c = range.s.c; c <= maxCols; c += 1) {
    html += `<th class="xl-col-head">${colIndexToLetter(c)}</th>`;
  }
  html += '</tr></thead><tbody>';

  for (let r = range.s.r; r <= maxRows; r += 1) {
    html += `<tr><th class="xl-row-head">${r + 1}</th>`;
    for (let c = range.s.c; c <= maxCols; c += 1) {
      const key = `${r}:${c}`;
      if (mergeSkip.has(key)) continue;

      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = sheet[addr];
      const text = cell ? XLSX.utils.format_cell(cell) : '';
      const isNum = cell && cell.t === 'n';
      const merge = mergeStart.get(key);
      const spanAttr = merge
        ? `${merge.rowspan > 1 ? ` rowspan="${merge.rowspan}"` : ''}${merge.colspan > 1 ? ` colspan="${merge.colspan}"` : ''}`
        : '';

      html += `<td data-cell="${addr}" data-sheet="${escapeHtml(sheetName)}"${spanAttr}${isNum ? ' class="num"' : ''}>${escapeHtml(text)}</td>`;
    }
    html += '</tr>';
  }
  html += '</tbody></table>';
  if (truncated) {
    html += `<div class="xl-trunc">表格较大，当前展示前 500 行 × 50 列</div>`;
  }
  return html;
}

async function convertExcel(filePath) {
  const baseName = path.basename(filePath);
  const dir = createCacheDir(filePath);
  const wb = XLSX.readFile(filePath, { cellDates: true });

  const sheets = wb.SheetNames.map((name, idx) => ({
    index: idx + 1,
    name,
    html: buildSheetTableHtml(wb.Sheets[name], name)
  }));

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(baseName)}</title>
  <style>
    ${VIEWER_BASE_CSS}
    .doc-kind { background: #16a34a; }
    .sheet-tabs {
      display: flex;
      align-items: center;
      gap: 4px;
      overflow-x: auto;
      max-width: 58vw;
    }
    .xl-stage {
      padding: 16px;
      overflow: auto;
      min-height: calc(100vh - 46px);
    }
    .xl-table {
      border-collapse: collapse;
      background: #ffffff;
      font-size: 13px;
      box-shadow: 0 6px 24px rgba(15, 23, 42, 0.08);
    }
    .xl-table th, .xl-table td {
      border: 1px solid #cbd5e1;
      padding: 6px 10px;
      min-width: 72px;
      max-width: 360px;
      white-space: pre-wrap;
      word-break: break-word;
      vertical-align: middle;
    }
    .xl-col-head, .xl-row-head, .xl-corner {
      background: #f1f5f9;
      color: #64748b;
      font-family: "SF Mono", Menlo, monospace;
      font-size: 11px;
      font-weight: 600;
      text-align: center;
      user-select: none;
    }
    .xl-row-head, .xl-corner {
      min-width: 40px !important;
      width: 40px;
    }
    .xl-table tbody tr:first-child td {
      background: #f8fafc;
      font-weight: 600;
    }
    .xl-table td.num {
      text-align: right;
      font-family: "SF Mono", Menlo, monospace;
    }
    .empty-sheet, .xl-trunc {
      padding: 20px;
      color: #64748b;
      font-size: 13px;
    }
  </style>
</head>
<body>
  <div class="doc-bar">
    <div class="doc-bar-left">
      <span class="doc-kind">Excel</span>
      <span class="doc-name">${escapeHtml(baseName)}</span>
    </div>
    <div id="sheet-tabs" class="sheet-tabs"></div>
  </div>
  <main id="xl-stage" class="xl-stage"></main>
  <script>
    const FILE_NAME = ${JSON.stringify(baseName)};
    const SHEETS = ${JSON.stringify(sheets)};
    const tabsEl = document.getElementById('sheet-tabs');
    const stageEl = document.getElementById('xl-stage');

    function getIdx() {
      const m = location.hash.match(/sheet-(\\d+)/);
      const n = m ? parseInt(m[1], 10) : 1;
      return Math.max(1, Math.min(SHEETS.length, n));
    }

    function render() {
      const idx = getIdx();
      const s = SHEETS[idx - 1];
      stageEl.innerHTML = s.html;
      document.title = FILE_NAME + ' - ' + s.name;
      tabsEl.innerHTML = '';
      SHEETS.forEach((item) => {
        const btn = document.createElement('button');
        btn.className = 'nav-pill' + (item.index === idx ? ' active' : '');
        btn.textContent = item.name;
        btn.title = item.name;
        btn.addEventListener('click', () => {
          location.hash = '#/sheet-' + item.index;
          window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
        });
        tabsEl.appendChild(btn);
      });
    }

    window.addEventListener('hashchange', render);
    if (!location.hash) location.hash = '#/sheet-1';
    render();
  </script>
</body>
</html>`;

  const outHtml = path.join(dir, 'viewer.html');
  fs.writeFileSync(outHtml, html, 'utf8');
  return {
    url: getCacheUrl(dir, 'viewer.html', '#/sheet-1'),
    title: `${baseName} - ${sheets[0]?.name || 'Sheet1'}`,
    kind: 'excel',
    pageCount: sheets.length
  };
}

// --- 5. PowerPoint Converter (LibreOffice if available, else Built-in Pure-JS PPTX Renderer) ---
function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function getAttr(tag, name) {
  const re = new RegExp(`\\b${name}="([^"]*)"`);
  const m = tag.match(re);
  return m ? decodeXmlEntities(m[1]) : '';
}

function findBlocks(xml, tagName) {
  const results = [];
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let pos = 0;

  while (pos < xml.length) {
    const start = xml.indexOf(openToken, pos);
    if (start === -1) break;
    const afterOpen = xml[start + openToken.length];
    if (afterOpen && !/[\s>/]/.test(afterOpen)) {
      pos = start + openToken.length;
      continue;
    }

    const openEnd = xml.indexOf('>', start);
    if (openEnd === -1) break;
    if (xml[openEnd - 1] === '/') {
      results.push(xml.slice(start, openEnd + 1));
      pos = openEnd + 1;
      continue;
    }

    let depth = 1;
    let scan = openEnd + 1;
    while (depth > 0 && scan < xml.length) {
      const nextOpen = xml.indexOf(openToken, scan);
      const nextClose = xml.indexOf(closeToken, scan);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        const ch = xml[nextOpen + openToken.length];
        const tagEnd = xml.indexOf('>', nextOpen);
        if (ch && /[\s>/]/.test(ch) && tagEnd !== -1 && xml[tagEnd - 1] !== '/') {
          depth += 1;
        }
        scan = tagEnd !== -1 ? tagEnd + 1 : nextOpen + openToken.length;
      } else {
        depth -= 1;
        scan = nextClose + closeToken.length;
      }
    }
    results.push(xml.slice(start, scan));
    pos = scan;
  }
  return results;
}

function parseRelsXml(xml) {
  const map = {};
  if (!xml) return map;
  const matches = xml.match(/<Relationship\b[^>]*>/g) || [];
  for (const tag of matches) {
    const id = getAttr(tag, 'Id');
    const target = getAttr(tag, 'Target');
    if (id && target) map[id] = target;
  }
  return map;
}

function parseThemeColors(themeXml) {
  const colors = {
    dk1: '#0f172a',
    lt1: '#ffffff',
    dk2: '#1e293b',
    lt2: '#f1f5f9',
    accent1: '#2563eb',
    accent2: '#f97316',
    accent3: '#64748b',
    accent4: '#eab308',
    accent5: '#0ea5e9',
    accent6: '#16a34a',
    tx1: '#0f172a',
    tx2: '#334155',
    bg1: '#ffffff',
    bg2: '#f8fafc'
  };
  if (!themeXml) return colors;

  const keys = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
  for (const k of keys) {
    const m = themeXml.match(new RegExp(`<a:${k}>([\\s\\S]*?)<\\/a:${k}>`));
    if (!m) continue;
    const srgb = m[1].match(/srgbClr\s+val="([0-9A-Fa-f]{6})"/);
    const sys = m[1].match(/lastClr="([0-9A-Fa-f]{6})"/);
    if (srgb) colors[k] = `#${srgb[1]}`;
    else if (sys) colors[k] = `#${sys[1]}`;
  }
  colors.tx1 = colors.dk1;
  colors.tx2 = colors.dk2;
  colors.bg1 = colors.lt1;
  colors.bg2 = colors.lt2;
  return colors;
}

function extractColor(xmlSegment, themeColors) {
  if (!xmlSegment) return '';
  const srgb = xmlSegment.match(/<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/);
  if (srgb) return `#${srgb[1]}`;
  const scheme = xmlSegment.match(/<a:schemeClr\s+val="([^"]+)"/);
  if (scheme && themeColors[scheme[1]]) return themeColors[scheme[1]];
  return '';
}

function extractXfrm(xmlSegment) {
  const xfrmMatch = xmlSegment.match(/<(?:a|p):xfrm[^>]*>([\s\S]*?)<\/(?:a|p):xfrm>/);
  if (!xfrmMatch) return null;
  const inner = xfrmMatch[1];
  const off = inner.match(/<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"/);
  const ext = inner.match(/<a:ext\s+cx="(\d+)"\s+cy="(\d+)"/);
  if (!off || !ext) return null;
  return {
    x: Number(off[1]),
    y: Number(off[2]),
    w: Number(ext[1]),
    h: Number(ext[2])
  };
}

function renderParagraphsHtml(txBodyXml, themeColors, slideScale) {
  if (!txBodyXml) return '';
  const paras = findBlocks(txBodyXml, 'a:p');
  const out = [];

  for (const p of paras) {
    const pPrMatch = p.match(/<a:pPr\b([^>]*)>([\s\S]*?)<\/a:pPr>|<a:pPr\b([^>]*)\/>/);
    const pPrAttrs = pPrMatch ? (pPrMatch[1] || pPrMatch[3] || '') : '';
    const pPrInner = pPrMatch ? (pPrMatch[2] || '') : '';
    const algn = getAttr(pPrAttrs, 'algn');
    const textAlign = algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'just' ? 'justify' : 'left';
    const hasBullet = /<a:buChar\b|<a:buAutoNum\b/.test(pPrInner) && !/<a:buNone\b/.test(pPrInner);
    const buCharMatch = pPrInner.match(/<a:buChar\s+char="([^"]+)"/);
    const bullet = hasBullet ? `${decodeXmlEntities(buCharMatch ? buCharMatch[1] : '•')} ` : '';

    const runs = findBlocks(p, 'a:r');
    if (!runs.length) {
      out.push(`<div class="ppt-p" style="text-align:${textAlign};min-height:0.6em"></div>`);
      continue;
    }

    const runHtml = runs.map((r) => {
      const rPrMatch = r.match(/<a:rPr\b([^>]*)>([\s\S]*?)<\/a:rPr>|<a:rPr\b([^>]*)\/>/);
      const rPrAttrs = rPrMatch ? (rPrMatch[1] || rPrMatch[3] || '') : '';
      const rPrInner = rPrMatch ? (rPrMatch[2] || '') : '';
      const sz = parseInt(getAttr(rPrAttrs, 'sz'), 10);
      const fontSizePx = sz ? Math.max(10, Math.round((sz / 100) * 1.333 * slideScale)) : Math.round(16 * slideScale);
      const bold = getAttr(rPrAttrs, 'b') === '1' ? 'font-weight:700;' : '';
      const italic = getAttr(rPrAttrs, 'i') === '1' ? 'font-style:italic;' : '';
      const solidFillMatch = rPrInner.match(/<a:solidFill>([\s\S]*?)<\/a:solidFill>/);
      const color = solidFillMatch ? extractColor(solidFillMatch[1], themeColors) : '';
      const colorCss = color ? `color:${color};` : '';

      const tMatch = r.match(/<a:t[^>]*>([\s\S]*?)<\/a:t>/);
      const text = tMatch ? decodeXmlEntities(tMatch[1]) : '';
      return `<span style="font-size:${fontSizePx}px;${bold}${italic}${colorCss}">${escapeHtml(text)}</span>`;
    }).join('');

    out.push(`<div class="ppt-p" style="text-align:${textAlign}">${escapeHtml(bullet)}${runHtml}</div>`);
  }

  return out.join('');
}

function renderPptTableHtml(tblXml, themeColors, slideScale) {
  const rows = findBlocks(tblXml, 'a:tr');
  let html = '<table class="ppt-tbl"><tbody>';
  for (const row of rows) {
    html += '<tr>';
    const cells = findBlocks(row, 'a:tc');
    for (const tc of cells) {
      const openTag = tc.slice(0, tc.indexOf('>') + 1);
      if (getAttr(openTag, 'hMerge') === '1' || getAttr(openTag, 'vMerge') === '1') continue;
      const colSpan = parseInt(getAttr(openTag, 'gridSpan'), 10) || 1;
      const rowSpan = parseInt(getAttr(openTag, 'rowSpan'), 10) || 1;
      const tcPr = (tc.match(/<a:tcPr[^>]*>([\s\S]*?)<\/a:tcPr>/) || [])[1] || '';
      const fillBlock = (tcPr.match(/<a:solidFill>([\s\S]*?)<\/a:solidFill>/) || [])[1] || '';
      const bg = extractColor(fillBlock, themeColors);
      const txBody = (tc.match(/<a:txBody>([\s\S]*?)<\/a:txBody>/) || [])[1] || '';
      const content = renderParagraphsHtml(txBody, themeColors, slideScale * 0.9);
      const attrs = `${colSpan > 1 ? ` colspan="${colSpan}"` : ''}${rowSpan > 1 ? ` rowspan="${rowSpan}"` : ''}`;
      html += `<td${attrs} style="${bg ? `background:${bg};` : ''}">${content}</td>`;
    }
    html += '</tr>';
  }
  html += '</tbody></table>';
  return html;
}

async function convertPpt(filePath) {
  const baseName = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();

  // If LibreOffice is installed, convert PPT/PPTX -> PDF -> high-DPI PNGs for 100% fidelity
  const soffice = findSoffice();
  if (soffice && findPdftoppm()) {
    const tmpDir = createCacheDir(`lo-${filePath}`);
    execFileSync(soffice, ['--headless', '--convert-to', 'pdf', '--outdir', tmpDir, filePath], { timeout: 60000 });
    const pdfName = fs.readdirSync(tmpDir).find((f) => f.toLowerCase().endsWith('.pdf'));
    if (pdfName) {
      return convertPdf(path.join(tmpDir, pdfName), 'PPT', '#f97316');
    }
  }

  if (ext === '.ppt') {
    throw new Error('暂不支持旧版二进制 .ppt 直接解析，请先另存为 .pptx 或导出 PDF 后拖入小纸条（或安装 LibreOffice 自动转换）。');
  }

  const dir = createCacheDir(filePath);
  const mediaDir = path.join(dir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });

  const zipData = fs.readFileSync(filePath);
  const zip = await JSZip.loadAsync(zipData);

  // Extract media files
  const mediaFiles = {};
  for (const [entryPath, entry] of Object.entries(zip.files)) {
    if (!entry.dir && entryPath.startsWith('ppt/media/')) {
      const fileName = path.basename(entryPath);
      const buf = await entry.async('nodebuffer');
      fs.writeFileSync(path.join(mediaDir, fileName), buf);
      mediaFiles[entryPath] = `media/${fileName}`;
    }
  }

  // Slide size & slide order
  const presXml = zip.file('ppt/presentation.xml') ? await zip.file('ppt/presentation.xml').async('string') : '';
  const presRelsXml = zip.file('ppt/_rels/presentation.xml.rels') ? await zip.file('ppt/_rels/presentation.xml.rels').async('string') : '';
  const presRels = parseRelsXml(presRelsXml);

  const szMatch = presXml.match(/<p:sldSz\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/);
  const slideW = szMatch ? Number(szMatch[1]) : 9144000;
  const slideH = szMatch ? Number(szMatch[2]) : 5143500;
  const canvasW = 960;
  const canvasH = Math.round(canvasW * (slideH / slideW));
  const slideScale = canvasW / (slideW / 9525); // EMU to 96dpi px ratio

  // Theme colors
  const themeEntry = Object.keys(zip.files).find((k) => /^ppt\/theme\/theme\d+\.xml$/.test(k));
  const themeXml = themeEntry ? await zip.file(themeEntry).async('string') : '';
  const themeColors = parseThemeColors(themeXml);

  // Ordered slide paths
  const sldIdTags = presXml.match(/<p:sldId\b[^>]*>/g) || [];
  let slidePaths = sldIdTags
    .map((tag) => {
      const rId = getAttr(tag, 'r:id');
      const target = presRels[rId];
      if (!target) return null;
      return target.startsWith('ppt/') ? target : `ppt/${target.replace(/^\/+/, '')}`;
    })
    .filter(Boolean);

  if (!slidePaths.length) {
    slidePaths = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  if (!slidePaths.length) {
    throw new Error('未在 PPTX 文件中找到可显示的幻灯片页面。');
  }

  const renderedSlides = [];

  for (let i = 0; i < slidePaths.length; i += 1) {
    const sPath = slidePaths[i];
    const sFile = zip.file(sPath);
    if (!sFile) continue;
    const slideXml = await sFile.async('string');
    const relsPath = `ppt/slides/_rels/${path.basename(sPath)}.rels`;
    const relsXml = zip.file(relsPath) ? await zip.file(relsPath).async('string') : '';
    const rels = parseRelsXml(relsXml);

    // Slide background
    let bgStyle = 'background:#ffffff;';
    const bgBlock = (slideXml.match(/<p:bg>([\s\S]*?)<\/p:bg>/) || [])[1] || '';
    if (bgBlock) {
      const solid = (bgBlock.match(/<a:solidFill>([\s\S]*?)<\/a:solidFill>/) || [])[1];
      const bgCol = extractColor(solid, themeColors);
      if (bgCol) {
        bgStyle = `background:${bgCol};`;
      } else {
        const gradColors = [...bgBlock.matchAll(/<a:gs\b[^>]*>([\s\S]*?)<\/a:gs>/g)]
          .map((m) => extractColor(m[1], themeColors))
          .filter(Boolean);
        if (gradColors.length >= 2) {
          bgStyle = `background:linear-gradient(135deg, ${gradColors[0]}, ${gradColors[gradColors.length - 1]});`;
        }
      }
    }

    const elementsHtml = [];
    const spTree = (slideXml.match(/<p:spTree>([\s\S]*?)<\/p:spTree>/) || [])[1] || slideXml;

    function processContainer(containerXml, tx) {
      const mapRect = (r) => ({
        left: (((r.x - tx.chX) * tx.sx + tx.offX) / slideW) * 100,
        top: (((r.y - tx.chY) * tx.sy + tx.offY) / slideH) * 100,
        width: ((r.w * tx.sx) / slideW) * 100,
        height: ((r.h * tx.sy) / slideH) * 100
      });

      // Shapes / text boxes
      for (const sp of findBlocks(containerXml, 'p:sp')) {
        const xfrm = extractXfrm(sp);
        if (!xfrm || xfrm.w <= 0 || xfrm.h <= 0) continue;
        const rect = mapRect(xfrm);
        const cNvPr = (sp.match(/<p:cNvPr\b[^>]*>/) || [''])[0];
        const shapeName = getAttr(cNvPr, 'name') || `形状`;

        const spPr = (sp.match(/<p:spPr[^>]*>([\s\S]*?)<\/p:spPr>/) || [])[1] || '';
        const noFill = /<a:noFill\b/.test(spPr);
        const solidFill = !noFill ? (spPr.match(/<a:solidFill>([\s\S]*?)<\/a:solidFill>/) || [])[1] : '';
        const bg = extractColor(solidFill, themeColors);
        const lnBlock = (spPr.match(/<a:ln[^>]*>([\s\S]*?)<\/a:ln>/) || [])[1] || '';
        const borderColor = !/<a:noFill\b/.test(lnBlock) ? extractColor(lnBlock, themeColors) : '';
        const isRound = /prst="roundRect"/.test(spPr);
        const isOval = /prst="ellipse"/.test(spPr);

        const txBody = (sp.match(/<p:txBody>([\s\S]*?)<\/p:txBody>/) || [])[1] || '';
        const bodyPr = (txBody.match(/<a:bodyPr\b[^>]*>/) || [''])[0];
        const anchor = getAttr(bodyPr, 'anchor');
        const alignItems = anchor === 'ctr' ? 'center' : anchor === 'b' ? 'flex-end' : 'flex-start';
        const innerHtml = renderParagraphsHtml(txBody, themeColors, slideScale);

        if (!bg && !borderColor && !innerHtml.replace(/<[^>]+>/g, '').trim()) continue;

        const radius = isOval ? '50%' : isRound ? '10px' : '2px';
        const style = [
          `left:${rect.left.toFixed(2)}%`,
          `top:${rect.top.toFixed(2)}%`,
          `width:${rect.width.toFixed(2)}%`,
          `height:${rect.height.toFixed(2)}%`,
          bg ? `background:${bg}` : '',
          borderColor ? `border:1.5px solid ${borderColor}` : '',
          `border-radius:${radius}`,
          `justify-content:${alignItems}`
        ].filter(Boolean).join(';');

        elementsHtml.push(
          `<div class="ppt-shape" data-slide="${i + 1}" data-shape="${escapeHtml(shapeName)}" style="${style}">${innerHtml}</div>`
        );
      }

      // Pictures
      for (const pic of findBlocks(containerXml, 'p:pic')) {
        const xfrm = extractXfrm(pic);
        if (!xfrm) continue;
        const rect = mapRect(xfrm);
        const cNvPr = (pic.match(/<p:cNvPr\b[^>]*>/) || [''])[0];
        const picName = getAttr(cNvPr, 'name') || '图片';
        const blip = (pic.match(/<a:blip\b[^>]*>/) || [''])[0];
        const embedId = getAttr(blip, 'r:embed');
        const relTarget = rels[embedId] || '';
        const normTarget = path.posix.normalize(path.posix.join('ppt/slides', relTarget));
        const mediaSrc = mediaFiles[normTarget];
        if (!mediaSrc) continue;

        const style = `left:${rect.left.toFixed(2)}%;top:${rect.top.toFixed(2)}%;width:${rect.width.toFixed(2)}%;height:${rect.height.toFixed(2)}%`;
        elementsHtml.push(
          `<img class="ppt-pic" data-slide="${i + 1}" data-shape="${escapeHtml(picName)}" src="${mediaSrc}" style="${style}" alt="${escapeHtml(picName)}" />`
        );
      }

      // Tables inside graphicFrame
      for (const gf of findBlocks(containerXml, 'p:graphicFrame')) {
        const xfrm = extractXfrm(gf);
        const tbl = (gf.match(/<a:tbl>([\s\S]*?)<\/a:tbl>/) || [])[0];
        if (!xfrm || !tbl) continue;
        const rect = mapRect(xfrm);
        const cNvPr = (gf.match(/<p:cNvPr\b[^>]*>/) || [''])[0];
        const tblName = getAttr(cNvPr, 'name') || '表格';
        const style = `left:${rect.left.toFixed(2)}%;top:${rect.top.toFixed(2)}%;width:${rect.width.toFixed(2)}%;height:${rect.height.toFixed(2)}%`;
        elementsHtml.push(
          `<div class="ppt-table-wrap" data-slide="${i + 1}" data-shape="${escapeHtml(tblName)}" style="${style}">${renderPptTableHtml(tbl, themeColors, slideScale)}</div>`
        );
      }

      // Groups
      for (const grp of findBlocks(containerXml, 'p:grpSp')) {
        const grpPr = (grp.match(/<p:grpSpPr>([\s\S]*?)<\/p:grpSpPr>/) || [])[1] || '';
        const gOff = grpPr.match(/<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"/);
        const gExt = grpPr.match(/<a:ext\s+cx="(\d+)"\s+cy="(\d+)"/);
        const cOff = grpPr.match(/<a:chOff\s+x="(-?\d+)"\s+y="(-?\d+)"/);
        const cExt = grpPr.match(/<a:chExt\s+cx="(\d+)"\s+cy="(\d+)"/);
        let nextTx = tx;
        if (gOff && gExt && cOff && cExt && Number(cExt[1]) > 0 && Number(cExt[2]) > 0) {
          const sx = (Number(gExt[1]) / Number(cExt[1])) * tx.sx;
          const sy = (Number(gExt[2]) / Number(cExt[2])) * tx.sy;
          const offX = (Number(gOff[1]) - tx.chX) * tx.sx + tx.offX;
          const offY = (Number(gOff[2]) - tx.chY) * tx.sy + tx.offY;
          nextTx = { offX, offY, chX: Number(cOff[1]), chY: Number(cOff[2]), sx, sy };
        }
        // Strip outer <p:grpSp> wrapper before recursing
        const inner = grp.slice(grp.indexOf('>') + 1, grp.lastIndexOf('</p:grpSp>'));
        processContainer(inner, nextTx);
      }
    }

    // Avoid double-processing shapes inside groups by stripping grpSp blocks from top-level pass first
    const groups = findBlocks(spTree, 'p:grpSp');
    let topLevelOnly = spTree;
    for (const g of groups) {
      topLevelOnly = topLevelOnly.replace(g, '');
    }
    const idTx = { offX: 0, offY: 0, chX: 0, chY: 0, sx: 1, sy: 1 };
    processContainer(topLevelOnly, idTx);
    for (const g of groups) {
      processContainer(`<wrapper>${g}</wrapper>`, idTx);
    }

    // Extract title hint for slide
    const firstText = (elementsHtml.join(' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 22);
    renderedSlides.push({
      index: i + 1,
      title: firstText || `幻灯片 ${i + 1}`,
      bgStyle,
      html: elementsHtml.join('')
    });
  }

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(baseName)} - 第 1 页</title>
  <style>
    ${VIEWER_BASE_CSS}
    .doc-kind { background: #f97316; }
    .ppt-stage {
      min-height: calc(100vh - 46px);
      padding: 26px 24px 48px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 18px;
    }
    .ppt-canvas {
      position: relative;
      width: min(${canvasW}px, calc(100vw - 48px));
      aspect-ratio: ${canvasW} / ${canvasH};
      border-radius: 10px;
      box-shadow: 0 16px 44px rgba(15, 23, 42, 0.16);
      border: 1px solid #cbd5e1;
      overflow: hidden;
    }
    .ppt-shape {
      position: absolute;
      padding: 4px 8px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      line-height: 1.35;
      color: #0f172a;
    }
    .ppt-p { width: 100%; word-break: break-word; }
    .ppt-pic {
      position: absolute;
      object-fit: contain;
    }
    .ppt-table-wrap {
      position: absolute;
      overflow: auto;
    }
    .ppt-tbl {
      width: 100%;
      height: 100%;
      border-collapse: collapse;
      font-size: 12px;
      background: #fff;
    }
    .ppt-tbl td {
      border: 1px solid #cbd5e1;
      padding: 4px 6px;
      vertical-align: middle;
    }
    .slide-strip {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 6px;
      max-width: ${canvasW}px;
    }
    .slide-num-btn {
      min-width: 34px;
      height: 28px;
      padding: 0 9px;
      border-radius: 7px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #475569;
      font-family: "SF Mono", Menlo, monospace;
      font-size: 12px;
      cursor: pointer;
    }
    .slide-num-btn.active {
      background: #f97316;
      border-color: #f97316;
      color: #ffffff;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="doc-bar">
    <div class="doc-bar-left">
      <span class="doc-kind">PPT</span>
      <span class="doc-name">${escapeHtml(baseName)}</span>
    </div>
    <div class="doc-nav">
      <button id="btn-prev" class="nav-btn">← 上一页</button>
      <span id="page-ind" class="page-indicator"></span>
      <button id="btn-next" class="nav-btn">下一页 →</button>
    </div>
  </div>
  <main class="ppt-stage">
    <div id="ppt-canvas" class="ppt-canvas"></div>
    <div id="slide-strip" class="slide-strip"></div>
  </main>
  <script>
    const FILE_NAME = ${JSON.stringify(baseName)};
    const SLIDES = ${JSON.stringify(renderedSlides)};
    const canvasEl = document.getElementById('ppt-canvas');
    const stripEl = document.getElementById('slide-strip');
    const indEl = document.getElementById('page-ind');
    const prevBtn = document.getElementById('btn-prev');
    const nextBtn = document.getElementById('btn-next');

    function getIdx() {
      const m = location.hash.match(/slide-(\\d+)/);
      const n = m ? parseInt(m[1], 10) : 1;
      return Math.max(1, Math.min(SLIDES.length, n));
    }

    function go(n) {
      const clamped = Math.max(1, Math.min(SLIDES.length, n));
      location.hash = '#/slide-' + clamped;
      window.scrollTo({ top: 0, behavior: 'instant' });
    }

    function render() {
      const idx = getIdx();
      const s = SLIDES[idx - 1];
      canvasEl.setAttribute('style', s.bgStyle);
      canvasEl.setAttribute('data-slide', String(idx));
      canvasEl.innerHTML = s.html || '<div style="padding:40px;color:#94a3b8;text-align:center;">（空白幻灯片）</div>';
      indEl.textContent = '第 ' + idx + ' / ' + SLIDES.length + ' 页';
      prevBtn.disabled = idx <= 1;
      nextBtn.disabled = idx >= SLIDES.length;
      document.title = FILE_NAME + ' - 第 ' + idx + ' 页';

      stripEl.innerHTML = '';
      SLIDES.forEach((item) => {
        const b = document.createElement('button');
        b.className = 'slide-num-btn' + (item.index === idx ? ' active' : '');
        b.textContent = String(item.index);
        b.title = '第 ' + item.index + ' 页：' + item.title;
        b.addEventListener('click', () => go(item.index));
        stripEl.appendChild(b);
      });
    }

    prevBtn.addEventListener('click', () => go(getIdx() - 1));
    nextBtn.addEventListener('click', () => go(getIdx() + 1));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') go(getIdx() - 1);
      if (e.key === 'ArrowRight') go(getIdx() + 1);
    });
    window.addEventListener('hashchange', render);
    if (!location.hash) location.hash = '#/slide-1';
    render();
  </script>
</body>
</html>`;

  const outHtml = path.join(dir, 'viewer.html');
  fs.writeFileSync(outHtml, html, 'utf8');
  return {
    url: getCacheUrl(dir, 'viewer.html', '#/slide-1'),
    title: `${baseName} - 第 1 页`,
    kind: 'ppt',
    pageCount: renderedSlides.length
  };
}

/**
 * Main entry: converts one or more local files into an annotatable browser URL.
 */
async function openLocalFiles(filePaths) {
  await startDocServer();
  const list = Array.isArray(filePaths) ? filePaths.filter(Boolean) : [filePaths].filter(Boolean);
  if (!list.length) {
    throw new Error('未选择文件');
  }

  // Multiple images -> image gallery
  if (list.length > 1 && list.every((p) => getFileCategory(p) === 'image')) {
    return convertImages(list);
  }

  const target = list[0];
  if (!fs.existsSync(target)) {
    throw new Error(`找不到文件：${target}`);
  }

  const cat = getFileCategory(target);
  if (!cat) {
    throw new Error(`暂不支持该文件格式（${path.extname(target) || '未知'}），支持：HTML、PDF、Word、Excel、PPT、图片。`);
  }

  switch (cat) {
    case 'html':
      return {
        url: pathToFileURL(target).href,
        title: path.basename(target),
        kind: 'html',
        pageCount: 1
      };
    case 'image':
      return convertImages([target]);
    case 'pdf':
      return convertPdf(target);
    case 'word':
      return convertWord(target);
    case 'excel':
      return convertExcel(target);
    case 'ppt':
      return convertPpt(target);
    default:
      throw new Error('不支持的文件类型');
  }
}

module.exports = {
  ALL_EXTENSIONS,
  SUPPORTED_EXTS,
  getFileCategory,
  startDocServer,
  openLocalFiles
};
