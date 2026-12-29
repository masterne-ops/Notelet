const { app, BrowserWindow, Menu, ipcMain, dialog, clipboard, nativeImage, webContents, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const JSZip = require('jszip');
const { ALL_EXTENSIONS, openLocalFiles, startDocServer } = require('./doc-converter');

const APP_NAME = 'Notelet · 小纸条';
const ICON_PATH = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
app.setName('Notelet');

let mainWindow = null;

function createWindow() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
  }
  const iconImg = fs.existsSync(ICON_PATH) ? nativeImage.createFromPath(ICON_PATH) : undefined;
  mainWindow = new BrowserWindow({
    title: `${APP_NAME} — AI 视觉批注浏览器`,
    icon: iconImg,
    width: 1480,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#0e1015',
    autoHideMenuBar: process.platform !== 'darwin',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 17 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Allow localhost self-signed HTTPS dev servers without blocking
app.on('certificate-error', (event, wc, url, error, certificate, callback) => {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '::1') {
      event.preventDefault();
      callback(true);
      return;
    }
  } catch (_) {}
  callback(false);
});

// Keep target="_blank" links inside the same webview instead of spawning rogue windows
app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() === 'webview') {
    contents.setWindowOpenHandler(({ url }) => {
      if (url && (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('file://'))) {
        contents.loadURL(url);
      }
      return { action: 'deny' };
    });
  }
});

app.whenReady().then(async () => {
  await startDocServer();
  if (process.platform === 'darwin' && app.dock && fs.existsSync(ICON_PATH)) {
    app.dock.setIcon(nativeImage.createFromPath(ICON_PATH));
  }
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// --- IPC Handlers ---

ipcMain.handle('get-paths', () => {
  return {
    webviewPreloadUrl: pathToFileURL(path.join(__dirname, 'webview-preload.js')).href,
    demoPageUrl: pathToFileURL(path.join(__dirname, 'renderer', 'demo.html')).href,
    platform: process.platform
  };
});

ipcMain.handle('open-file-dialog', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '导入文件（网页 / PDF / Word / Excel / PPT / 图片）',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: '全部支持格式', extensions: ALL_EXTENSIONS },
      { name: 'PDF 文档', extensions: ['pdf'] },
      { name: 'Word 文档', extensions: ['docx', 'doc', 'rtf'] },
      { name: 'Excel 表格', extensions: ['xlsx', 'xls', 'csv', 'tsv'] },
      { name: 'PPT 演示文稿', extensions: ['pptx', 'ppt'] },
      { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif'] },
      { name: 'HTML 网页', extensions: ['html', 'htm'] }
    ]
  });
  if (result.canceled || !result.filePaths.length) {
    return null;
  }
  return openLocalFiles(result.filePaths);
});

ipcMain.handle('import-local-files', async (_event, filePaths) => {
  return openLocalFiles(filePaths);
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

ipcMain.handle('capture-webview', async (_event, { webContentsId, fullPage }) => {
  const wc = webContents.fromId(webContentsId);
  if (!wc || wc.isDestroyed()) {
    throw new Error('找不到当前页面实例，请刷新后重试。');
  }

  const metrics = await wc.executeJavaScript(`(() => ({
    scrollX: window.scrollX || document.documentElement.scrollLeft || 0,
    scrollY: window.scrollY || document.documentElement.scrollTop || 0,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0),
    scrollHeight: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
    dpr: window.devicePixelRatio || 1,
    title: document.title || '',
    url: window.location.href
  }))()`);

  if (!fullPage || metrics.scrollHeight <= metrics.innerHeight + 8) {
    const img = await wc.capturePage();
    const size = img.getSize();
    return {
      mode: 'viewport',
      metrics,
      slices: [
        {
          dataUrl: img.toDataURL(),
          scrollY: metrics.scrollY,
          pixelWidth: size.width,
          pixelHeight: size.height
        }
      ]
    };
  }

  // Full page scroll-and-stitch capture
  const origX = metrics.scrollX;
  const origY = metrics.scrollY;
  const vpH = Math.max(100, metrics.innerHeight);
  const maxHeight = Math.min(metrics.scrollHeight, 14000); // guard extreme infinite pages
  const slices = [];

  try {
    let targetY = 0;
    let safety = 0;
    while (targetY < maxHeight && safety < 25) {
      safety += 1;
      const actualY = await wc.executeJavaScript(`(() => {
        window.scrollTo({ left: ${origX}, top: ${targetY}, behavior: 'instant' });
        return window.scrollY || document.documentElement.scrollTop || 0;
      })()`);
      await sleep(140);
      const img = await wc.capturePage();
      const size = img.getSize();
      slices.push({
        dataUrl: img.toDataURL(),
        scrollY: actualY,
        pixelWidth: size.width,
        pixelHeight: size.height
      });

      if (actualY + vpH >= maxHeight - 2) {
        break;
      }
      const nextY = actualY + vpH;
      if (nextY <= targetY) {
        break;
      }
      targetY = Math.min(nextY, Math.max(0, maxHeight - vpH));
    }
  } finally {
    await wc.executeJavaScript(`window.scrollTo({ left: ${origX}, top: ${origY}, behavior: 'instant' })`).catch(() => {});
  }

  return {
    mode: 'fullPage',
    metrics: { ...metrics, capturedHeight: maxHeight },
    slices
  };
});

ipcMain.handle('copy-image', async (_event, dataUrl) => {
  const image = nativeImage.createFromDataURL(dataUrl);
  if (image.isEmpty()) {
    throw new Error('生成图片为空，复制失败');
  }
  clipboard.writeImage(image);
  return { ok: true };
});

ipcMain.handle('copy-text', async (_event, text) => {
  clipboard.writeText(String(text || ''));
  return { ok: true };
});

ipcMain.handle('save-image', async (_event, { dataUrl, defaultName }) => {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0')
  ].join('');

  const suggested = defaultName || `notelet-${stamp}.png`;
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '保存小纸条标注图',
    defaultPath: path.join(app.getPath('desktop'), suggested),
    filters: [{ name: 'PNG 图片', extensions: ['png'] }]
  });

  if (result.canceled || !result.filePath) {
    return { saved: false };
  }

  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  fs.writeFileSync(result.filePath, Buffer.from(base64, 'base64'));
  return { saved: true, filePath: result.filePath };
});

ipcMain.handle('export-session-zip', async (_event, { pages, promptMarkdown, jsonData, projectName }) => {
  if (!Array.isArray(pages) || !pages.length) {
    throw new Error('当前没有可导出的已标注页面');
  }

  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0')
  ].join('');

  const safeProj = String(projectName || '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  const folderName = safeProj && safeProj !== '默认项目' ? `notelet-${safeProj}-${stamp}` : `notelet-${stamp}`;
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '导出当前项目标注压缩包',
    defaultPath: path.join(app.getPath('desktop'), `${folderName}.zip`),
    filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
  });

  if (result.canceled || !result.filePath) {
    return { saved: false };
  }

  const zipPath = result.filePath.endsWith('.zip') ? result.filePath : `${result.filePath}.zip`;
  const zip = new JSZip();
  const root = zip.folder(folderName);
  const imagesFolder = root.folder('images');

  root.file('PROMPT.md', String(promptMarkdown || ''));
  root.file('annotations.json', JSON.stringify(jsonData || {}, null, 2));

  for (const page of pages) {
    if (page.pngDataUrl && page.filename) {
      const base64 = page.pngDataUrl.replace(/^data:image\/png;base64,/, '');
      imagesFolder.file(page.filename, Buffer.from(base64, 'base64'));
    }
  }

  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });
  fs.writeFileSync(zipPath, zipBuffer);
  shell.showItemInFolder(zipPath);

  return {
    saved: true,
    filePath: zipPath,
    pageCount: pages.length
  };
});
