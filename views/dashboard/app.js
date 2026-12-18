// 页面入口：载入数据、左侧导航、顶部工具栏、保存与导入导出

import { bridge, pickFile } from "./bridge.js";
import { askRemoveSection, askResetSection, editCommand, editSection } from "./dialogs.js";
import { bannerPanel, commandsPanel, lookPanel, sectionsPanel } from "./panels.js";
import { mountPreview, schedule, zoomBy } from "./preview.js";
import { autoArrange, canRedo, canUndo, isDirty, load, onChange, redo, replace, resetAll, state, undo } from "./store.js";
import { button, busy, dialog, h, icon, toast, toggle } from "./ui.js";

const PANELS = [
  { id: "commands", label: "指令", iconName: "commands", build: commandsPanel },
  { id: "sections", label: "板块", iconName: "sections", build: sectionsPanel },
  { id: "look", label: "外观", iconName: "look", build: lookPanel },
  { id: "banner", label: "横幅", iconName: "banner", build: bannerPanel },
];

let active = "commands";
let panel = null;
const $ = (id) => document.getElementById(id);

// ---------- 左侧 ----------

function drawNav() {
  $("nav").replaceChildren(
    ...PANELS.map(({ id, label, iconName }) =>
      h(
        "button",
        { type: "button", class: id === active ? "active" : "", "aria-current": id === active ? "page" : undefined, onclick: () => showPanel(id) },
        icon(iconName, 20),
        h("span", {}, label),
      ),
    ),
  );
}

function showPanel(id) {
  if (id !== active) $("panel").scrollTop = 0;
  active = id;
  drawNav();
  drawPanel();
}

function drawPanel() {
  const top = $("panel").scrollTop;
  const { label, build } = PANELS.find((item) => item.id === active);
  panel = build(drawPanel);
  $("panel-title").textContent = label;
  $("panel").replaceChildren(panel.node);
  $("panel").scrollTop = top;
}

// ---------- 工具栏 ----------

const tools = {
  undo: button("", { iconName: "undo", title: "撤销（Ctrl+Z）", onclick: undo }),
  redo: button("", { iconName: "redo", title: "重做（Ctrl+Y）", onclick: redo }),
  auto: button("自动排版", { iconName: "magic", title: "恢复自动排版或默认设置", onclick: askReset }),
  import: button("导入", { iconName: "upload", title: "导入别人分享的排版文件", onclick: () => busy(tools.import, importLayout) }),
  export: button("导出", { iconName: "download", title: "把排版导出为一个文件", onclick: () => busy(tools.export, exportLayout) }),
  image: button("成图", { iconName: "picture", title: "查看实际发送的图片", onclick: () => busy(tools.image, showImage) }),
  save: button("保存", { iconName: "save", kind: "primary", title: "保存并更新帮助图（Ctrl+S）", onclick: () => save() }),
};

function drawTools() {
  const dirty = isDirty();
  tools.undo.disabled = !canUndo();
  tools.redo.disabled = !canRedo();
  tools.save.classList.toggle("dirty", dirty);
  $("save-state").textContent = dirty ? "有未保存的修改" : "已保存";
  $("save-state").classList.toggle("dirty", dirty);
}

const megabytes = (size) => `${(size / 1024 / 1024).toFixed(1)} MB`;

async function save() {
  return busy(tools.save, async () => {
    const sent = JSON.stringify(state.layout);
    try {
      const result = await bridge.apiPost("layout/save", { layout: state.layout });
      // 保存期间又改了东西时不覆盖，继续保持「未保存」
      if (JSON.stringify(state.layout) === sent) load(result.layout, { keepHistory: true });
      toast(["已保存，正在更新帮助图……", ...result.warnings].join("。"));
    } catch (error) {
      toast(`保存失败：${error.message}`, "error");
      return false;
    }
    waitImage();
    return true;
  });
}

let waiting = 0;
/** 后端保存后已经开始出图，这里只是等结果；期间又保存了就以最后一次为准。 */
async function waitImage() {
  waiting += 1;
  const turn = waiting;
  try {
    const image = await bridge.apiPost("image/render", {});
    if (turn === waiting) toast(`帮助图已更新（${image.width}×${image.height}，${megabytes(image.size)}）`);
  } catch (error) {
    if (turn === waiting) toast(`排版已保存，但帮助图没能生成：${error.message}`, "error");
  }
}

async function askReset() {
  const choice = await dialog({
    title: "恢复自动排版",
    body: [
      h("p", {}, "“只恢复排版”会清除板块的顺序、分栏、归类和自建板块，保留指令文案、隐藏设置、自定义指令和外观。"),
      h("p", {}, "“全部恢复默认”会清除所有修改，包括外观和自定义指令。"),
      h("p", { class: "muted" }, "两种操作都可以撤销，点保存后才会生效。"),
    ],
    actions: [
      { label: "取消", value: null },
      { label: "全部恢复默认", value: "all", kind: "text-danger" },
      { label: "只恢复排版", value: "layout", kind: "primary" },
    ],
  });
  if (choice === "layout") autoArrange();
  else if (choice === "all") resetAll();
}

async function exportLayout() {
  const font = state.layout.theme.font;
  let withFont = false;
  if (isDirty() || font) {
    const go = await dialog({
      title: "导出排版",
      body: [
        h("p", {}, "导出的文件包含板块、文案、外观和图片，别人在这个页面导入即可套用。"),
        isDirty() && h("p", { class: "muted" }, "有未保存的修改，会先保存再导出。"),
        font &&
          h("label", { class: "inline-switch" }, h("span", {}, "附带上传的字体（文件会变大，请确认字体允许分享）"), toggle(false, (on) => (withFont = on), "附带字体")),
      ],
      actions: [
        { label: "取消", value: false },
        { label: "导出", value: true, kind: "primary" },
      ],
    });
    if (!go || (isDirty() && !(await save()))) return;
  }
  try {
    const date = new Date();
    const stamp = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("");
    await bridge.download("layout/export", { font: withFont ? "1" : "0" }, `帮助菜单排版-${stamp}.json`);
  } catch (error) {
    toast(`导出失败：${error.message}`, "error");
  }
}

async function importLayout() {
  const file = await pickFile(".json,application/json");
  if (!file) return;
  try {
    const result = await bridge.upload("layout/import", file);
    state.fonts = result.fonts;
    // 之前读取失败的图片可能就在这个文件里，重新读一次
    for (const id of Object.keys(state.assets)) if (!state.assets[id]) delete state.assets[id];
    replace(result.layout);
    toast(["排版已载入，确认效果后点保存", ...result.warnings].join("。"));
  } catch (error) {
    toast(`导入失败：${error.message}`, "error");
  }
}

async function showImage() {
  try {
    const image = await bridge.apiGet("image/current");
    await dialog({
      title: "实际发送的图片",
      width: 900,
      body: [
        h("p", { class: "muted" }, `${image.width}×${image.height}，${megabytes(image.size)}${isDirty() ? "。当前修改还没保存，图片是保存过的版本" : ""}`),
        h("img", { class: "result-image", src: image.url, alt: "帮助图" }),
      ],
      actions: [{ label: "关闭", value: null, kind: "primary" }],
    });
  } catch (error) {
    toast(error.message, "error");
  }
}

// ---------- 启动 ----------

function bindKeys() {
  document.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || document.querySelector(".overlay")) return;
    const key = event.key.toLowerCase();
    if (document.body.classList.contains("dragging")) return void ("szy".includes(key) && event.preventDefault());
    const typing = event.target.matches?.("input:not([type=range]):not([type=checkbox]), textarea");
    if (key === "s") save();
    else if (typing) return;
    else if (key === "z" && !event.shiftKey) undo();
    else if (key === "y" || (key === "z" && event.shiftKey)) redo();
    else return;
    event.preventDefault();
  });
  window.addEventListener("beforeunload", (event) => isDirty() && event.preventDefault());
}

async function start() {
  await bridge.ready();
  const data = await bridge.apiGet("state");
  Object.assign(state, {
    scan: data.scan,
    defaults: data.defaults,
    fonts: data.fonts,
    prefix: data.prefix,
    version: data.version,
  });
  const zoomText = h("button", { type: "button", class: "zoom-text", title: "适应宽度", onclick: () => zoomBy(0) });
  $("zoom").append(
    button("", { iconName: "minus", small: true, title: "缩小", onclick: () => zoomBy(-0.1) }),
    zoomText,
    button("", { iconName: "plus", small: true, title: "放大", onclick: () => zoomBy(0.1) }),
  );
  mountPreview($("canvas"), {
    editCommand,
    editSection,
    removeSection: askRemoveSection,
    resetSection: askResetSection,
    editHeader: () => showPanel("banner"),
    onZoom: (scale) => (zoomText.textContent = `${Math.round(scale * 100)}%`),
    onLayout: drawTools,
    onRender: ({ stats }) => ($("summary").textContent = `${stats.sections} 个板块，${stats.commands} 条指令`),
  });
  $("tools").append(tools.undo, tools.redo, tools.auto, tools.import, tools.export, tools.image, tools.save);
  onChange((reason) => {
    drawTools();
    schedule();
    // 撤销、导入等整份变化时重画面板；平时只刷新列表，不打断正在输入的控件
    if (reason === "load") drawPanel();
    else panel?.refresh?.();
  });
  load(data.layout);
  drawNav();
  bindKeys();
  $("app").classList.remove("loading");
  $("splash").remove();
}

start().catch((error) => {
  $("splash").replaceChildren(
    h("p", {}, `页面加载失败：${error.message}`),
    button("重试", { kind: "primary", onclick: () => location.reload() }),
  );
});
