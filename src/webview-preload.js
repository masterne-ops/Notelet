const { ipcRenderer } = require('electron');

function isUsefulClass(cls) {
  if (!cls || cls.length > 42) return false;
  // Filter noisy dynamic/utility hash classes when cleaner classes exist
  if (/^[a-z]{1,3}-[a-f0-9]{6,}$/i.test(cls)) return false;
  if (/^css-[a-z0-9]+$/i.test(cls)) return false;
  return true;
}

function escapeCssIdent(str) {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(str);
  }
  return str.replace(/([ #;?%&,.+*~':"!^$[\]()=>|/@])/g, '\\$1');
}

function buildSelector(el) {
  if (!el || el.nodeType !== 1) return '';
  const dataCell = el.getAttribute('data-cell');
  if (dataCell) {
    const sheet = el.getAttribute('data-sheet');
    return sheet ? `td[data-sheet="${sheet}"][data-cell="${dataCell}"]` : `td[data-cell="${dataCell}"]`;
  }
  const dataShape = el.getAttribute('data-shape');
  if (dataShape) {
    const slide = el.getAttribute('data-slide');
    return slide ? `[data-slide="${slide}"][data-shape="${dataShape}"]` : `[data-shape="${dataShape}"]`;
  }
  const dataPdfPage = el.getAttribute('data-pdf-page');
  if (dataPdfPage) {
    return `[data-pdf-page="${dataPdfPage}"]`;
  }
  if (el.id) {
    return `#${escapeCssIdent(el.id)}`;
  }
  const testId = el.getAttribute('data-testid') || el.getAttribute('data-test');
  if (testId) {
    return `${el.tagName.toLowerCase()}[data-testid="${testId}"]`;
  }

  const parts = [];
  let cur = el;
  let depth = 0;
  while (cur && cur.nodeType === 1 && depth < 4) {
    const tag = cur.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body') {
      parts.unshift(tag);
      break;
    }
    if (cur.id) {
      parts.unshift(`#${escapeCssIdent(cur.id)}`);
      break;
    }

    let part = tag;
    const rawClasses = typeof cur.className === 'string'
      ? cur.className.trim().split(/\s+/).filter(Boolean)
      : [];
    const cleanClasses = rawClasses.filter(isUsefulClass).slice(0, 2);
    const chosenClasses = cleanClasses.length ? cleanClasses : rawClasses.slice(0, 2);

    if (chosenClasses.length) {
      part += '.' + chosenClasses.map(escapeCssIdent).join('.');
    } else if (cur.parentElement) {
      const siblings = Array.from(cur.parentElement.children).filter(
        (child) => child.tagName === cur.tagName
      );
      if (siblings.length > 1) {
        const index = siblings.indexOf(cur) + 1;
        part += `:nth-of-type(${index})`;
      }
    }

    parts.unshift(part);
    // Stop early if already unique
    try {
      if (document.querySelectorAll(parts.join(' > ')).length === 1) {
        break;
      }
    } catch (_) {}

    cur = cur.parentElement;
    depth += 1;
  }

  return parts.join(' > ');
}

function summarizeElement(el) {
  if (!el || el.nodeType !== 1) return null;
  const rect = el.getBoundingClientRect();
  const scrollX = window.scrollX || document.documentElement.scrollLeft || 0;
  const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
  const cs = window.getComputedStyle(el);

  const rawText = (el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('alt') || '')
    .replace(/\s+/g, ' ')
    .trim();

  const tag = el.tagName.toLowerCase();
  const classList = typeof el.className === 'string'
    ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3)
    : [];

  return {
    tag,
    id: el.id || '',
    classes: classList,
    selector: buildSelector(el),
    shortLabel: `<${tag}${el.id ? '#' + el.id : classList.length ? '.' + classList[0] : ''}>`,
    text: rawText.length > 80 ? rawText.slice(0, 80) + '…' : rawText,
    rect: {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    },
    docRect: {
      x: Math.round(rect.left + scrollX),
      y: Math.round(rect.top + scrollY),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    },
    styles: {
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      color: cs.color,
      backgroundColor: cs.backgroundColor,
      borderRadius: cs.borderRadius,
      padding: cs.padding
    }
  };
}

function getPageMetrics() {
  return {
    scrollX: window.scrollX || document.documentElement.scrollLeft || 0,
    scrollY: window.scrollY || document.documentElement.scrollTop || 0,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0),
    scrollHeight: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
    title: document.title || '',
    url: window.location.href
  };
}

function sendMetrics() {
  ipcRenderer.sendToHost('page-metrics', getPageMetrics());
}

function sendScrollOnly() {
  ipcRenderer.sendToHost('page-scroll', {
    scrollX: window.scrollX || document.documentElement.scrollLeft || 0,
    scrollY: window.scrollY || document.documentElement.scrollTop || 0
  });
}

let scrollRafPending = false;
function scheduleScrollSync() {
  if (scrollRafPending) return;
  scrollRafPending = true;
  requestAnimationFrame(() => {
    scrollRafPending = false;
    sendScrollOnly();
  });
}

let resizeRafPending = false;
function scheduleMetrics() {
  if (resizeRafPending) return;
  resizeRafPending = true;
  requestAnimationFrame(() => {
    resizeRafPending = false;
    sendMetrics();
  });
}

window.addEventListener('scroll', scheduleScrollSync, { passive: true });
window.addEventListener('resize', scheduleMetrics, { passive: true });
window.addEventListener('DOMContentLoaded', () => {
  sendMetrics();
});
window.addEventListener('load', () => {
  sendMetrics();
});

ipcRenderer.on('get-metrics', () => {
  sendMetrics();
});

ipcRenderer.on('pick-element', (_event, { x, y, requestId }) => {
  const el = document.elementFromPoint(x, y);
  const info = summarizeElement(el);
  ipcRenderer.sendToHost('element-picked', { requestId, info, metrics: getPageMetrics() });
});

ipcRenderer.on('inspect-region', (_event, { x, y, width, height, requestId }) => {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const samplePoints = [
    [cx, cy],
    [x + width * 0.25, y + height * 0.25],
    [x + width * 0.75, y + height * 0.25],
    [x + width * 0.25, y + height * 0.75],
    [x + width * 0.75, y + height * 0.75]
  ];

  let bestEl = null;
  let bestScore = Infinity;
  const regionArea = Math.max(1, width * height);

  for (const [px, py] of samplePoints) {
    const el = document.elementFromPoint(px, py);
    if (!el || el === document.body || el === document.documentElement) continue;
    const r = el.getBoundingClientRect();
    const area = Math.max(1, r.width * r.height);
    const ratio = Math.max(area / regionArea, regionArea / area);
    if (ratio < bestScore) {
      bestScore = ratio;
      bestEl = el;
    }
  }

  if (!bestEl) {
    bestEl = document.elementFromPoint(cx, cy);
  }

  const info = summarizeElement(bestEl);
  ipcRenderer.sendToHost('region-inspected', { requestId, info, metrics: getPageMetrics() });
});

function findScrollableAncestor(el, dy) {
  let cur = el;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const cs = window.getComputedStyle(cur);
    const overflowY = cs.overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && cur.scrollHeight > cur.clientHeight + 2) {
      if ((dy > 0 && cur.scrollTop + cur.clientHeight < cur.scrollHeight) || (dy < 0 && cur.scrollTop > 0)) {
        return cur;
      }
    }
    cur = cur.parentElement;
  }
  return null;
}

let cachedScrollTarget = undefined; // undefined = uncached, null = window, Element = inner scrollable
let cachedScrollAt = 0;
let cachedScrollX = 0;
let cachedScrollY = 0;
let cachedScrollDir = 0;

ipcRenderer.on('scroll-by', (_event, { dx, dy, x, y }) => {
  const now = performance.now();
  const dir = dy >= 0 ? 1 : -1;
  const cacheValid =
    cachedScrollTarget !== undefined &&
    now - cachedScrollAt < 260 &&
    dir === cachedScrollDir &&
    Math.abs((x || 0) - cachedScrollX) < 40 &&
    Math.abs((y || 0) - cachedScrollY) < 40;

  let scrollable = cacheValid ? cachedScrollTarget : undefined;
  if (scrollable === undefined) {
    const target = typeof x === 'number' && typeof y === 'number' ? document.elementFromPoint(x, y) : null;
    scrollable = findScrollableAncestor(target, dy);
    cachedScrollTarget = scrollable;
    cachedScrollX = x || 0;
    cachedScrollY = y || 0;
    cachedScrollDir = dir;
  }
  cachedScrollAt = now;

  // Verify cached inner element can still scroll in this direction; otherwise fall back to window
  if (scrollable) {
    const atBottom = dy > 0 && scrollable.scrollTop + scrollable.clientHeight >= scrollable.scrollHeight - 1;
    const atTop = dy < 0 && scrollable.scrollTop <= 0;
    if (atBottom || atTop) {
      scrollable = null;
      cachedScrollTarget = null;
    }
  }

  if (scrollable) {
    scrollable.scrollBy({ left: dx, top: dy, behavior: 'instant' });
  } else {
    window.scrollBy({ left: dx, top: dy, behavior: 'instant' });
  }
  scheduleScrollSync();
});

ipcRenderer.on('scroll-to', (_event, { x, y }) => {
  const targetY = Math.max(0, y - Math.round(window.innerHeight * 0.35));
  window.scrollTo({ left: Math.max(0, x - 40), top: targetY, behavior: 'smooth' });
  setTimeout(sendMetrics, 320);
});
