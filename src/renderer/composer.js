export const CATEGORIES = {
  style: { id: 'style', label: '样式', color: '#F43F5E', soft: 'rgba(244, 63, 94, 0.13)', pillBg: '#FFE4E6', pillText: '#BE123C' },
  layout: { id: 'layout', label: '布局', color: '#F97316', soft: 'rgba(249, 115, 22, 0.13)', pillBg: '#FFEDD5', pillText: '#C2410C' },
  copy: { id: 'copy', label: '文案', color: '#3B82F6', soft: 'rgba(59, 130, 246, 0.13)', pillBg: '#DBEAFE', pillText: '#1D4ED8' },
  interaction: { id: 'interaction', label: '交互', color: '#8B5CF6', soft: 'rgba(139, 92, 246, 0.13)', pillBg: '#EDE9FE', pillText: '#6D28D9' },
  bug: { id: 'bug', label: 'Bug', color: '#EF4444', soft: 'rgba(239, 68, 68, 0.14)', pillBg: '#FEE2E2', pillText: '#B91C1C' }
};

export function getCategory(id) {
  return CATEGORIES[id] || CATEGORIES.style;
}

export function formatPinCode(pageNum, index) {
  return `P${pageNum}-${index + 1}`;
}

export function sanitizeFilename(name, fallback = 'page') {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return cleaned || fallback;
}

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = dataUrl;
  });
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

const NO_LINE_START = new Set(['，', '。', '、', '！', '？', '：', '；', '）', '】', '》', '”', '’', ',', '.', '!', '?', ':', ';', ')', ']']);

function tokenizeForWrap(str) {
  return str.match(/[A-Za-z0-9_#.:/%-]+|\s+|./gu) || [];
}

function wrapText(ctx, text, maxWidth) {
  const paragraphs = String(text || '').split(/\r?\n/);
  const lines = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    const tokens = tokenizeForWrap(para);
    let current = '';

    for (const token of tokens) {
      const test = current + token;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
        continue;
      }

      if (!current) {
        let chunk = '';
        for (const ch of Array.from(token)) {
          if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else if (token.length === 1 && NO_LINE_START.has(token)) {
        lines.push(current + token);
        current = '';
      } else {
        lines.push(current.trimEnd());
        current = token.trimStart();
      }
    }
    if (current) lines.push(current.trimEnd());
  }
  return lines.length ? lines : ['（无文字说明）'];
}

function truncateText(ctx, text, maxWidth) {
  const str = String(text || '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  let out = '';
  for (const ch of Array.from(str)) {
    if (ctx.measureText(out + ch + '…').width > maxWidth) break;
    out += ch;
  }
  return out + '…';
}

function drawBadgePill(ctx, label, centerX, centerY, bgColor, scale, fontFamily, withShadow = true) {
  const fontSize = Math.round(12 * scale);
  ctx.font = `700 ${fontSize}px ${fontFamily}`;
  const textW = ctx.measureText(label).width;
  const h = Math.round(24 * scale);
  const w = Math.max(h, Math.round(textW + 14 * scale));
  const x = Math.round(centerX - w / 2);
  const y = Math.round(centerY - h / 2);

  ctx.save();
  if (withShadow) {
    ctx.shadowColor = 'rgba(15, 23, 42, 0.35)';
    ctx.shadowBlur = Math.round(8 * scale);
    ctx.shadowOffsetY = Math.round(2 * scale);
  }
  ctx.fillStyle = bgColor;
  drawRoundedRect(ctx, x, y, w, h, Math.round(h / 2));
  ctx.fill();

  ctx.lineWidth = Math.max(1.5, Math.round(2.2 * scale));
  ctx.strokeStyle = '#FFFFFF';
  drawRoundedRect(ctx, x, y, w, h, Math.round(h / 2));
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${fontSize}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, centerX, centerY + Math.round(0.5 * scale));

  return { width: w, height: h };
}

/**
 * Compose high-resolution annotated PNG dataUrl from Electron capture slices + annotations.
 */
export async function composeAnnotatedImage({
  captureResult,
  annotations,
  includeSidebar = true,
  pageNum = 1,
  pageTitle = ''
}) {
  const { mode, metrics, slices } = captureResult;
  if (!slices || !slices.length) {
    throw new Error('没有可用的页面截图数据');
  }

  const loadedSlices = await Promise.all(
    slices.map(async (slice) => ({
      ...slice,
      img: await loadImage(slice.dataUrl)
    }))
  );

  const first = loadedSlices[0];
  const scale = first.img.width / Math.max(1, metrics.innerWidth);
  const pagePixelWidth = first.img.width;

  let pagePixelHeight;
  let originScrollY;
  const originScrollX = metrics.scrollX || 0;

  if (mode === 'fullPage') {
    const totalDocCssHeight = metrics.capturedHeight || metrics.scrollHeight;
    pagePixelHeight = Math.round(totalDocCssHeight * scale);
    originScrollY = 0;
  } else {
    pagePixelHeight = first.img.height;
    originScrollY = first.scrollY || metrics.scrollY || 0;
  }

  const visibleAnnotations = annotations
    .map((item, idx) => ({
      ...item,
      pinCode: formatPinCode(pageNum, idx)
    }))
    .filter((item) => {
      if (mode === 'fullPage') return true;
      const relY = item.docRect.y - originScrollY;
      return relY + item.docRect.height >= -20 && relY <= metrics.innerHeight + 20;
    });

  const sidebarCssWidth = includeSidebar && visibleAnnotations.length > 0 ? 400 : 0;
  const sidebarPixelWidth = Math.round(sidebarCssWidth * scale);

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  const fontFamily = '"PingFang SC", -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", sans-serif';
  const monoFont = '"SF Mono", Menlo, Monaco, Consolas, monospace';

  const pad = Math.round(20 * scale);
  const cardPadX = Math.round(16 * scale);
  const cardPadY = Math.round(14 * scale);
  const cardGap = Math.round(12 * scale);
  const headerH = Math.round(90 * scale);
  const cardWidth = sidebarPixelWidth - pad * 2;
  const noteFontSize = Math.round(14 * scale);
  const noteLineHeight = Math.round(21 * scale);
  const metaFontSize = Math.round(11 * scale);
  const cardInnerWidth = cardWidth - cardPadX * 2;

  const cardLayouts = [];
  let sidebarContentHeight = headerH + pad;

  if (sidebarPixelWidth > 0) {
    for (const item of visibleAnnotations) {
      mCtx.font = `500 ${noteFontSize}px ${fontFamily}`;
      const noteLines = wrapText(mCtx, item.note || '（待补充修改说明）', cardInnerWidth);
      const topRowH = Math.round(26 * scale);
      const noteBlockH = noteLines.length * noteLineHeight;
      const hasMeta = Boolean(item.element && (item.element.selector || item.element.shortLabel));
      const metaBlockH = hasMeta ? Math.round(24 * scale) : 0;
      const cardH = cardPadY + topRowH + Math.round(8 * scale) + noteBlockH + (hasMeta ? Math.round(8 * scale) + metaBlockH : 0) + cardPadY;

      cardLayouts.push({ item, noteLines, cardH, hasMeta });
      sidebarContentHeight += cardH + cardGap;
    }
    sidebarContentHeight += pad;
  }

  const finalWidth = pagePixelWidth + sidebarPixelWidth;
  const finalHeight = Math.max(pagePixelHeight, sidebarContentHeight);

  const canvas = document.createElement('canvas');
  canvas.width = finalWidth;
  canvas.height = finalHeight;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, finalWidth, finalHeight);

  // 1. Draw webpage screenshot slices
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, pagePixelWidth, pagePixelHeight);
  ctx.clip();

  if (mode === 'fullPage') {
    let drawnBottomPx = 0;
    for (let i = 0; i < loadedSlices.length; i += 1) {
      const slice = loadedSlices[i];
      const sliceTopPx = Math.round(slice.scrollY * scale);
      if (i === 0 || sliceTopPx >= drawnBottomPx) {
        ctx.drawImage(slice.img, 0, sliceTopPx);
        drawnBottomPx = Math.max(drawnBottomPx, sliceTopPx + slice.img.height);
      } else {
        const cropTopPx = Math.min(slice.img.height, drawnBottomPx - sliceTopPx);
        const remainingH = slice.img.height - cropTopPx;
        if (remainingH > 0) {
          ctx.drawImage(
            slice.img,
            0,
            cropTopPx,
            slice.img.width,
            remainingH,
            0,
            drawnBottomPx,
            slice.img.width,
            remainingH
          );
          drawnBottomPx += remainingH;
        }
      }
    }
  } else {
    ctx.drawImage(first.img, 0, 0);
  }

  // 2. Draw annotation boxes + P1-1 pill badges
  for (const item of visibleAnnotations) {
    const cat = getCategory(item.category);
    const rx = Math.round((item.docRect.x - originScrollX) * scale);
    const ry = Math.round((item.docRect.y - originScrollY) * scale);
    const rw = Math.max(Math.round(14 * scale), Math.round(item.docRect.width * scale));
    const rh = Math.max(Math.round(14 * scale), Math.round(item.docRect.height * scale));
    const rad = Math.round(6 * scale);

    ctx.fillStyle = cat.soft;
    drawRoundedRect(ctx, rx, ry, rw, rh, rad);
    ctx.fill();

    ctx.lineWidth = Math.max(2, Math.round(4.5 * scale));
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    drawRoundedRect(ctx, rx, ry, rw, rh, rad);
    ctx.stroke();

    ctx.lineWidth = Math.max(1.5, Math.round(2.5 * scale));
    ctx.strokeStyle = cat.color;
    drawRoundedRect(ctx, rx, ry, rw, rh, rad);
    ctx.stroke();

    // Estimate badge half width so we clamp cleanly inside screenshot
    ctx.font = `700 ${Math.round(12 * scale)}px ${fontFamily}`;
    const badgeHalfW = Math.max(Math.round(14 * scale), Math.round((ctx.measureText(item.pinCode).width + 16 * scale) / 2));
    const badgeHalfH = Math.round(14 * scale);
    const bx = Math.max(badgeHalfW + 4 * scale, Math.min(pagePixelWidth - badgeHalfW - 4 * scale, rx + Math.round(8 * scale)));
    const by = Math.max(badgeHalfH + 4 * scale, Math.min(pagePixelHeight - badgeHalfH - 4 * scale, ry));

    drawBadgePill(ctx, item.pinCode, bx, by, cat.color, scale, fontFamily, true);
  }

  ctx.restore();

  // 3. Draw Right-Hand Spec Panel
  if (sidebarPixelWidth > 0) {
    const sx = pagePixelWidth;

    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(sx, 0, sidebarPixelWidth, finalHeight);

    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(sx, 0, Math.max(1, Math.round(1.5 * scale)), finalHeight);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(sx + Math.round(1.5 * scale), 0, sidebarPixelWidth, headerH);
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(sx, headerH, sidebarPixelWidth, Math.max(1, Math.round(1 * scale)));

    // Header title with page code
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 ${Math.round(16 * scale)}px ${fontFamily}`;
    const headerTitle = `P${pageNum} · ${pageTitle || metrics.title || '小纸条修改清单'}`;
    const countLabel = `${visibleAnnotations.length} 张纸条`;
    ctx.font = `600 ${Math.round(12 * scale)}px ${fontFamily}`;
    const countTextW = ctx.measureText(countLabel).width;
    const pillW = countTextW + Math.round(18 * scale);
    const pillH = Math.round(22 * scale);
    const pillX = sx + sidebarPixelWidth - pad - pillW;
    const pillY = Math.round(18 * scale);

    ctx.font = `700 ${Math.round(16 * scale)}px ${fontFamily}`;
    ctx.fillStyle = '#0F172A';
    ctx.fillText(truncateText(ctx, headerTitle, pillX - (sx + pad) - Math.round(10 * scale)), sx + pad, Math.round(19 * scale));

    ctx.fillStyle = '#0F172A';
    drawRoundedRect(ctx, pillX, pillY, pillW, pillH, Math.round(11 * scale));
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `600 ${Math.round(12 * scale)}px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(countLabel, pillX + pillW / 2, pillY + pillH / 2 + Math.round(0.5 * scale));

    // Sub-info URL + viewport
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#64748B';
    ctx.font = `400 ${Math.round(11.5 * scale)}px ${monoFont}`;
    const cleanUrl = formatDisplayUrl(metrics.url);
    const infoLine = `${metrics.innerWidth}×${metrics.innerHeight} · ${cleanUrl}`;
    ctx.fillText(truncateText(ctx, infoLine, sidebarPixelWidth - pad * 2), sx + pad, Math.round(53 * scale));

    // Cards
    let cursorY = headerH + pad;
    for (const layout of cardLayouts) {
      const { item, noteLines, cardH, hasMeta } = layout;
      const cat = getCategory(item.category);
      const cx = sx + pad;

      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.06)';
      ctx.shadowBlur = Math.round(10 * scale);
      ctx.shadowOffsetY = Math.round(2 * scale);
      ctx.fillStyle = '#FFFFFF';
      drawRoundedRect(ctx, cx, cursorY, cardWidth, cardH, Math.round(12 * scale));
      ctx.fill();
      ctx.restore();

      ctx.lineWidth = Math.max(1, Math.round(1 * scale));
      ctx.strokeStyle = '#E2E8F0';
      drawRoundedRect(ctx, cx, cursorY, cardWidth, cardH, Math.round(12 * scale));
      ctx.stroke();

      // Pin code pill (e.g., P1-1)
      const rowMidY = cursorY + cardPadY + Math.round(12 * scale);
      ctx.font = `700 ${Math.round(11.5 * scale)}px ${fontFamily}`;
      const codeW = Math.max(Math.round(40 * scale), ctx.measureText(item.pinCode).width + Math.round(14 * scale));
      const codeH = Math.round(22 * scale);
      const codeX = cx + cardPadX;
      const codeY = rowMidY - codeH / 2;

      ctx.fillStyle = cat.color;
      drawRoundedRect(ctx, codeX, codeY, codeW, codeH, Math.round(11 * scale));
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.pinCode, codeX + codeW / 2, rowMidY + Math.round(0.5 * scale));

      // Category pill
      ctx.font = `600 ${Math.round(11.5 * scale)}px ${fontFamily}`;
      const catW = ctx.measureText(cat.label).width + Math.round(16 * scale);
      const catH = Math.round(20 * scale);
      const catX = codeX + codeW + Math.round(7 * scale);
      const catY = rowMidY - catH / 2;
      ctx.fillStyle = cat.pillBg;
      drawRoundedRect(ctx, catX, catY, catW, catH, Math.round(6 * scale));
      ctx.fill();

      ctx.fillStyle = cat.pillText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cat.label, catX + catW / 2, rowMidY + Math.round(0.5 * scale));

      // Dimensions
      const sizeStr = `${item.docRect.width}×${item.docRect.height}`;
      ctx.fillStyle = '#94A3B8';
      ctx.font = `500 ${Math.round(10.5 * scale)}px ${monoFont}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(sizeStr, cx + cardWidth - cardPadX, rowMidY);

      // Note text
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#0F172A';
      ctx.font = `500 ${noteFontSize}px ${fontFamily}`;
      let textY = cursorY + cardPadY + Math.round(26 * scale) + Math.round(8 * scale);
      for (const line of noteLines) {
        ctx.fillText(line, cx + cardPadX, textY);
        textY += noteLineHeight;
      }

      // Selector chip
      if (hasMeta) {
        const metaY = textY + Math.round(8 * scale);
        const metaH = Math.round(24 * scale);
        ctx.fillStyle = '#F1F5F9';
        drawRoundedRect(ctx, cx + cardPadX, metaY, cardInnerWidth, metaH, Math.round(6 * scale));
        ctx.fill();

        const selectorText = item.element.selector || item.element.shortLabel;
        ctx.fillStyle = '#475569';
        ctx.font = `500 ${metaFontSize}px ${monoFont}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          truncateText(ctx, selectorText, cardInnerWidth - Math.round(14 * scale)),
          cx + cardPadX + Math.round(7 * scale),
          metaY + metaH / 2
        );
      }

      cursorY += cardH + cardGap;
    }
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: finalWidth,
    height: finalHeight,
    includedCount: visibleAnnotations.length,
    totalCount: annotations.length
  };
}

export function formatDisplayUrl(rawUrl) {
  if (!rawUrl) return '未知页面';
  try {
    if (rawUrl.startsWith('file://')) {
      const decoded = decodeURIComponent(rawUrl.replace(/^file:\/\//, ''));
      const parts = decoded.split('/');
      return parts[parts.length - 1] || decoded;
    }
    const u = new URL(rawUrl);
    return `${u.host}${u.pathname === '/' ? '' : u.pathname}${u.hash || ''}`;
  } catch (_) {
    return rawUrl;
  }
}

function appendAnnotationMarkdown(lines, item, pinCode) {
  const cat = getCategory(item.category);
  const note = (item.note || '（未填写说明）').trim();
  lines.push(`#### ${pinCode} [${cat.label}] ${note}`);
  if (item.element && item.element.selector) {
    lines.push(`- **目标元素**：\`${item.element.selector}\`（\`${item.element.shortLabel || item.element.tag}\`）`);
  }
  if (item.element && item.element.text) {
    lines.push(`- **元素文案**：「${item.element.text}」`);
  }
  lines.push(
    `- **标注位置**：页面坐标 \`x=${item.docRect.x}, y=${item.docRect.y}\`，尺寸 \`${item.docRect.width}×${item.docRect.height}px\``
  );
  if (item.element && item.element.styles) {
    const s = item.element.styles;
    const parts = [];
    if (s.fontSize) parts.push(`font-size: ${s.fontSize}`);
    if (s.color) parts.push(`color: ${s.color}`);
    if (s.backgroundColor && s.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      parts.push(`background: ${s.backgroundColor}`);
    }
    if (s.borderRadius && s.borderRadius !== '0px') parts.push(`border-radius: ${s.borderRadius}`);
    if (s.padding && s.padding !== '0px') parts.push(`padding: ${s.padding}`);
    if (parts.length) {
      lines.push(`- **当前关键样式**：\`${parts.join('; ')}\``);
    }
  }
  lines.push('');
}

/**
 * Build single-page AI Markdown prompt.
 */
export function buildStructuredPrompt(annotations, meta = {}, pageNum = 1) {
  const lines = [];
  lines.push('请结合我发给你的小纸条标注截图，逐条修改以下页面细节问题（图中编号与下方序号一一对应）：');
  lines.push('');
  if (meta.url) lines.push(`- **页面地址**：\`${meta.url}\``);
  if (meta.title) lines.push(`- **页面标题**：${meta.title}`);
  if (meta.innerWidth && meta.innerHeight) {
    lines.push(`- **当前视口**：\`${meta.innerWidth} × ${meta.innerHeight}\``);
  }
  lines.push('');
  lines.push(`### P${pageNum} 修改清单（共 ${annotations.length} 张小纸条）`);
  lines.push('');

  annotations.forEach((item, index) => {
    appendAnnotationMarkdown(lines, item, formatPinCode(pageNum, index));
  });

  lines.push('请按编号逐条修改并说明每处改了什么文件与样式。');
  return lines.join('\n');
}

/**
 * Build comprehensive multi-page AI Markdown prompt for ZIP export.
 */
export function buildMultiPagePrompt(exportedPages, projectName = '') {
  const totalNotes = exportedPages.reduce((sum, p) => sum + p.annotations.length, 0);
  const lines = [];
  const heading = projectName && projectName !== '默认项目'
    ? `# 小纸条 · 「${projectName}」多页面修改清单`
    : '# 小纸条 · 多页面 UI 修改清单';
  lines.push(heading);
  lines.push('');
  lines.push(`本次共检查 **${exportedPages.length} 个页面**，累计 **${totalNotes} 张小纸条**。`);
  lines.push('每页的高清标注截图位于 `images/` 目录下，图中编号（如 `P1-1`、`P2-1`）与下方条目一一对应，请按页面逐条修改。');
  lines.push('');
  lines.push('## 页面索引');
  lines.push('');
  lines.push('| 页码 | 页面标题 | 纸条数 | 标注截图 | 页面地址 |');
  lines.push('| --- | --- | :---: | --- | --- |');
  for (const page of exportedPages) {
    const title = (page.title || formatDisplayUrl(page.url)).replace(/\|/g, '\\|');
    lines.push(`| **P${page.pageNum}** | ${title} | ${page.annotations.length} | \`images/${page.filename}\` | \`${page.url}\` |`);
  }
  lines.push('');
  lines.push('---');
  lines.push('');

  for (const page of exportedPages) {
    lines.push(`## P${page.pageNum} · ${page.title || formatDisplayUrl(page.url)}`);
    lines.push('');
    lines.push(`- **页面地址**：\`${page.url}\``);
    lines.push(`- **标注截图**：\`images/${page.filename}\``);
    if (page.metrics && page.metrics.innerWidth && page.metrics.innerHeight) {
      lines.push(`- **截图视口**：\`${page.metrics.innerWidth} × ${page.metrics.innerHeight}\``);
    }
    lines.push('');

    page.annotations.forEach((item, idx) => {
      appendAnnotationMarkdown(lines, item, formatPinCode(page.pageNum, idx));
    });

    lines.push('---');
    lines.push('');
  }

  lines.push('请按 `P1-1`、`P2-1` 这样的编号逐条完成修改，并在完成后汇总每条改动的文件和具体修改内容。');
  return lines.join('\n');
}
