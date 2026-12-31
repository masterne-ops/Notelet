<p align="center">
  <img src="src/assets/icon.png" width="96" height="96" alt="Notelet Icon" />
</p>

<h1 align="center">Notelet（小纸条）</h1>

<p align="center">
  <strong>边浏览、边贴小纸条，一键打包导给 AI 完成修改闭环的桌面视觉批注浏览器</strong><br />
  <em>A visual annotation browser for AI-generated long reports &amp; Vibe Coding UI iteration.</em>
</p>

<p align="center">
  <a href="https://fintcloud.com/notelet/"><img src="https://img.shields.io/badge/Download-macOS%20%26%20Windows-F43F5E?style=flat" alt="Download" /></a>
  <a href="https://github.com/masterne-ops/Notelet"><img src="https://img.shields.io/badge/Electron-35-47848F?logo=electron&logoColor=white" alt="Electron" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-blue.svg" alt="GPL-3.0 License" /></a>
</p>

<p align="center">
  <strong>官网与客户端下载（macOS / Windows）：</strong><a href="https://fintcloud.com/notelet/">https://fintcloud.com/notelet/</a>
</p>

<p align="center">
  <img src="website/assets/demo-p1.png" width="90%" alt="Notelet 导出标注图示例" />
</p>

---

## 为什么做 Notelet？（Why Notelet?）

在使用 AI 工作流时，有两个极其高频的痛点：

1. **AI 长报告 / 长文档极难批注**：AI 生成的 HTML 深度报告、方案文档（Word/PDF）、PPT 或 Excel 表格通常很长，想直接在阅读过程中做局部批注非常麻烦，靠打字描述“第三节表格第二列数字不对”既费劲又容易说不清。
2. **Vibe Coding 改前端效率瓶颈**：AI 写出的前端页面初稿很快，但微调样式、对齐、文案和交互细节时，用文字向 AI 描述具体位置非常耗时，AI 还经常改错组件。

**Notelet（小纸条）**把繁琐的批注工作融入**正常的浏览过程**中：
> **打开页面 / 文档 → 边看边贴小纸条（自动编号 `P1-1`、`P2-1`…）→ 一键导出 `.zip`（含高清标注图 + 结构化 `PROMPT.md`）→ 交给 AI 精准改到位。**

---

## 核心特性（Features）

### 1. 全格式导入与逐页审阅
支持输入任意网址（`localhost:3000`、`5173`、线上页面），或直接点击「导入文件」/ 拖拽本地文件到窗口：

| 格式 | 支持后缀 | 专属审阅与 AI 精准定位 |
| :--- | :--- | :--- |
| **网页 / HTML** | URL、`.html` / `.htm` | 正常浏览交互，自动抓 `CSS 选择器`、元素文本、坐标与计算样式 |
| **PDF** | `.pdf` | 内置离线 `pdf.js` 与 `pdftoppm` 高清逐页渲染（`#/page-1`、`#/page-2`…），Windows/macOS 零依赖直接打开 |
| **Word** | `.docx` / `.doc` / `.rtf` | 保留标题、段落、表格和内嵌图片，点击段落或单元格即抓原文 |
| **Excel** | `.xlsx` / `.xls` / `.csv` / `.tsv` | 多 Sheet 标签切换，保留合并单元格，点击自动记录单元格坐标（如 `td[data-sheet="报价明细"][data-cell="C12"]`） |
| **PPT** | `.pptx`（如安装 LibreOffice 自动支持 `.ppt` 全要素转图） | 按原画布比例逐页还原文字、形状、配色、表格与图片，自动抓取页码与形状名称 |
| **图片** | `.png` / `.jpg` / `.webp` / `.gif` / `.svg` 等 | 支持「适应窗口 / 100% 原图」；一次拖入多张图片自动组成多页图集 |

### 2. 丝滑贴纸条、多项目隔离与一键清零
- **浏览 / 贴纸条一键切换（`A` 键）**：浏览模式正常点击翻页；贴纸条模式支持**单击元素自动吸框**或**拖拽自由框选**，松手即弹输入框。
- **多项目管理**：顶部支持新建、切换、重命名与删除独立项目，不同任务的页码与标注互不串页，导出 ZIP 只打包当前项目并自动带上项目名。
- **一键清零（含底图，支持撤销）**：点「一键清零」（或 `⌘⇧Backspace` / `Ctrl+Shift+Backspace`）同时清空纸条清单与当前底图画布，8 秒内可一键「撤销清零」完整恢复。
- **跨页面独立编号 & 自动抓图**：第 1 页自动标 `P1-1`、`P1-2`，点进第 2 页自动标 `P2-1`、`P2-2`，后台静默缓存每页高清快照，切走页面状态也不丢失。
- **多端视口切换**：内置 `自适应` / `桌面 1440` / `平板 768` / `手机 390` 视口。
- **像素级合成**：基于 Electron 原生 `capturePage()` 截屏（无 `html2canvas` 错位发糊），支持「当前可见屏」与「整页长图」（自动防固定顶栏重影拼接）。

### 3. 一键交付给 AI（ZIP 压缩包 & 剪贴板双模式）
点击右下角「**一键导出 ZIP（`⌘⇧E`）**」，生成可直接发给 AI 的完整修改包：

```text
notelet-20261223-133000/
├── PROMPT.md                 # 全页汇总提示词（页面索引 + P1-1/P2-1 问题 + CSS 选择器/单元格坐标/样式）
├── annotations.json          # 机器可读的结构化 JSON 数据
└── images/
    ├── P1-总览看板.png        # 带编号高亮框与右侧文字清单的高清 Retina 标注图
    └── P2-边缘节点管理.png
```

单页快速修改也可直接按 **`⌘⇧C`** 复制高清标注图，到任意 AI 对话框 **`⌘V`** 粘贴即用。

---

## 快速开始（Quick Start）

### 直接下载安装包
前往官网 **[https://fintcloud.com/notelet/](https://fintcloud.com/notelet/)** 直接下载：
- **macOS（Apple Silicon）**：`.dmg` 安装包
- **Windows（64 位）**：安装版 Setup `.exe` / 免安装便携版 `.exe`

### 从源码运行 / 打包

```bash
git clone https://github.com/masterne-ops/Notelet.git
cd Notelet
npm install
npm start
```

打包安装包：
```bash
npm run build:mac   # 构建 macOS .dmg
npm run build:win   # 构建 Windows 安装版 + 便携版 .exe
```

> **中国大陆网络提示**：如果下载 Electron 二进制较慢，可使用镜像加速：
> ```bash
> ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/" npm install --registry=https://registry.npmmirror.com
> ```

---

## 常用快捷键（Shortcuts）

| 快捷键 | 功能 |
| :--- | :--- |
| `A` | 切换「浏览模式」与「贴纸条模式」 |
| `Enter` / `Shift + Enter` | 弹窗内保存纸条 / 换行 |
| `⌘ + Shift + E` | 一键导出当前项目 ZIP 压缩包 |
| `⌘ + Shift + Backspace` | 一键清零当前项目纸条与底图（支持 8 秒内撤销） |
| `⌘ + Shift + C` | 复制当前页高清标注图到剪贴板 |
| `⌘ + Shift + P` | 复制全部已标页面汇总 Prompt |
| `⌘ + S` | 预览 / 保存当前页单张 PNG |
| `⌘ + L` | 聚焦地址栏 |
| `⌘ + Z` | 撤销本页上一张纸条 |
| `Esc` | 关闭弹窗或退出贴纸条模式 |

---

## License

[GPL-3.0](LICENSE)
