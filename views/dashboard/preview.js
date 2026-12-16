// 右侧预览画布：和出图共用同一套模板，外面加一层缩放、拖拽和悬停工具

import { arrange, createCanvas, useFont } from "./canvas/canvas.js";
import { bridge } from "./bridge.js";
import { MISC, hidePluginSection, moveCommand, moveSection, state, updateSection } from "./store.js";
import { button, h, icon, toast } from "./ui.js";

const DRAG_DISTANCE = 5;
const LONG_PRESS = 320;

let scroller;
let stage;
let shadow;
let root = null;
let sections = [];
let zoom = 0; // 0 表示适应宽度
let scale = 1;
let queued = 0;
let handlers = {};
let drag = null;
let suppressClick = false;

export function mountPreview(container, callbacks) {
  handlers = callbacks;
  stage = h("div", { class: "stage" });
  scroller = h("div", { class: "canvas-scroll", onscroll: hideTools }, stage);
  container.append(scroller, toolsNode);
  const host = h("div", { class: "canvas-host" });
  shadow = host.attachShadow({ mode: "open" });
  for (const href of ["./canvas/canvas.css", "./canvas/edit.css"]) {
    const link = h("link", { rel: "stylesheet", href });
    link.addEventListener("load", () => root && relayout());
    shadow.append(link);
  }
  stage.append(host);
  new ResizeObserver(() => root && fit()).observe(scroller);
  // 字体切片是用到才下载的，到齐后卡片高度会变，要重新排一次
  document.fonts.addEventListener("loadingdone", () => root && relayout());
  shadow.addEventListener("pointerdown", onPointerDown);
  shadow.addEventListener("click", onClick);
  shadow.addEventListener("pointermove", onHover);
  container.addEventListener("pointerleave", hideTools);
}

// ---------- 渲染 ----------

export function schedule() {
  cancelAnimationFrame(queued);
  queued = requestAnimationFrame(render);
}

async function loadAssets() {
  const { theme, header } = state.layout;
  const missing = [theme.background_image, header.image, header.logo].filter((id) => id && !(id in state.assets));
  await Promise.all(
    missing.map(async (id) => {
      state.assets[id] = "";
      try {
        state.assets[id] = (await bridge.apiGet("assets/read", { id })).url;
      } catch {
        toast("有一张图片读取失败", "error");
      }
    }),
  );
  if (missing.length) schedule();
}

let fontWanted = "";
async function loadFont() {
  const id = state.layout.theme.font;
  if (id === fontWanted) return;
  fontWanted = id;
  try {
    if (!id) await useFont("", null);
    else {
      const { content } = await bridge.apiGet("fonts/read", { id });
      const bytes = Uint8Array.from(atob(content), (char) => char.charCodeAt(0));
      if (fontWanted !== id) return;
      if (!(await useFont(id, bytes.buffer))) toast("这个字体无法使用，图片会改用默认字体", "error");
    }
  } catch (error) {
    toast(`字体读取失败：${error.message}`, "error");
  }
  relayout();
}

function render() {
  if (drag?.active) return;
  hideTools();
  const result = createCanvas(
    {
      scan: state.scan,
      layout: state.layout,
      assets: state.assets,
      prefix: state.prefix,
      version: state.version,
    },
    { keepEmpty: true },
  );
  sections = result.resolved.sections;
  for (const card of result.root.hmCards) {
    const section = sections.find((item) => item.id === card.dataset.id);
    if (section.items.length) continue;
    card.classList.add("empty");
    card.append(h("p", { class: "hm-empty" }, "把指令拖到这里。没有指令的板块不会出现在图上"));
  }
  root?.remove();
  root = result.root;
  shadow.append(root);
  relayout();
  loadAssets();
  loadFont();
  handlers.onRender?.(result.resolved);
}

function relayout() {
  arrange(root);
  state.columnsOf = new Map();
  for (const column of root.querySelectorAll(".hm-column"))
    for (const card of column.children) state.columnsOf.set(card.dataset.id, Number(column.dataset.column));
  fit();
}

function fit() {
  const width = root.offsetWidth;
  const available = scroller.clientWidth - 32;
  scale = zoom || Math.min(1, available / width);
  root.style.transform = `scale(${scale})`;
  root.style.transformOrigin = "0 0";
  stage.style.width = `${width * scale}px`;
  stage.style.height = `${root.offsetHeight * scale}px`;
  handlers.onZoom?.(scale);
}

/** step 为 0 时回到适应宽度。 */
export function zoomBy(step) {
  zoom = step ? Math.max(0.2, Math.min(2, Math.round((scale + step) * 10) / 10)) : 0;
  hideTools();
  fit();
}

export function revealSection(id) {
  const card = root?.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (!card) return;
  card.scrollIntoView({ block: "center", behavior: "smooth" });
  card.classList.add("flash");
  setTimeout(() => card.classList.remove("flash"), 1200);
}

// ---------- 悬停工具 ----------

const toolsNode = h("div", { class: "card-tools", hidden: true });
let toolsFor = null;

function hideTools() {
  toolsNode.hidden = true;
  toolsFor = null;
}

function onHover(event) {
  if (drag || event.pointerType === "touch") return;
  const card = event.target.closest?.(".hm-card");
  if (!card) return hideTools();
  if (toolsFor === card) return;
  toolsFor = card;
  const id = card.dataset.id;
  const section = sections.find((item) => item.id === id);
  const full = card.classList.contains("full");
  const single = Number(root.dataset.columns) === 1;
  const removable = id !== MISC;
  toolsNode.replaceChildren(
    ...[
      button("", { iconName: "edit", title: "编辑板块", small: true, onclick: () => handlers.editSection(id) }),
      !single &&
        button("", {
          iconName: full ? "narrow" : "wide",
          title: full ? "改为一栏宽" : "改为跨栏全宽",
          small: true,
          onclick: () => updateSection(id, { span: full ? "normal" : "full" }),
        }),
      removable &&
        button("", {
          iconName: section.custom ? "trash" : "eyeOff",
          title: section.custom ? "删除板块" : "隐藏整个插件",
          small: true,
          onclick: () => (section.custom ? handlers.removeSection(id) : hideSection(section)),
        }),
    ].filter(Boolean),
  );
  toolsNode.hidden = false;
  const box = scroller.parentElement.getBoundingClientRect();
  const rect = card.getBoundingClientRect();
  toolsNode.style.left = `${Math.min(rect.right, box.right - 14) - box.left - toolsNode.offsetWidth - 4}px`;
  // 贴在卡片上沿外侧，只压住一点边，不挡标题，移过去时也不会中断悬停
  toolsNode.style.top = `${Math.max(rect.top - toolsNode.offsetHeight + 8, box.top + 4) - box.top}px`;
}

export function hideSection(section) {
  if (section.id.startsWith("plugin:")) {
    hidePluginSection(section.id);
    toast(`已隐藏「${section.title}」，可在左侧“指令”里重新打开`);
  }
}

// ---------- 点击 ----------

function onClick(event) {
  if (suppressClick) return;
  const item = event.target.closest(".hm-item");
  if (item) return handlers.editCommand(item.dataset.ref);
  const card = event.target.closest(".hm-card-head")?.closest(".hm-card");
  if (card) return handlers.editSection(card.dataset.id);
  if (event.target.closest(".hm-header")) handlers.editHeader();
}

// ---------- 拖拽 ----------

function onPointerDown(event) {
  if (event.button !== 0) return;
  const item = event.target.closest(".hm-item");
  const card = event.target.closest(".hm-card");
  if (item) startDrag(event, { kind: "command", id: item.dataset.ref, node: item, label: item.querySelector(".hm-name").textContent });
  else if (card) startDrag(event, { kind: "section", id: card.dataset.id, node: card, label: card.querySelector("h2").textContent });
}

/** 指令池也用它把指令拖到画布上。 */
export function startDrag(event, source) {
  if (drag) return;
  const touch = event.pointerType === "touch";
  drag = { ...source, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, active: false, touch };
  suppressClick = false;
  const controller = new AbortController();
  drag.controller = controller;
  const options = { signal: controller.signal };
  if (touch) drag.timer = setTimeout(activate, LONG_PRESS);
  window.addEventListener(
    "pointermove",
    (move) => {
      if (!drag) return;
      drag.x = move.clientX;
      drag.y = move.clientY;
      const moved = Math.hypot(drag.x - drag.startX, drag.y - drag.startY) > DRAG_DISTANCE;
      if (!drag.active && moved) {
        if (touch) return finish(false); // 手指滑动是在滚动页面，长按后才算拖动
        activate();
      }
      if (drag?.active) track();
    },
    options,
  );
  window.addEventListener("pointerup", () => finish(true), options);
  window.addEventListener("pointercancel", () => finish(false), options);
  window.addEventListener("blur", () => finish(false), options);
  window.addEventListener("keydown", (key) => key.key === "Escape" && finish(false), options);
  window.addEventListener("touchmove", (move) => drag?.active && move.preventDefault(), { ...options, passive: false });
  window.addEventListener("contextmenu", (menu) => drag?.touch && menu.preventDefault(), options);
}

function activate() {
  if (!drag) return;
  clearTimeout(drag.timer);
  drag.active = true;
  hideTools();
  document.body.classList.add("dragging");
  drag.node?.classList.add("dragging");
  drag.ghost = h("div", { class: "drag-ghost" }, icon(drag.kind === "section" ? "sections" : "commands", 16), drag.label);
  drag.line = h("div", { class: "drop-line", hidden: true });
  document.body.append(drag.ghost, drag.line);
  drag.scrolling = requestAnimationFrame(autoScroll);
  track();
}

function autoScroll() {
  if (!drag?.active) return;
  const box = scroller.getBoundingClientRect();
  const inside = drag.x > box.left && drag.x < box.right;
  const edge = 56;
  let speed = 0;
  if (inside && drag.y < box.top + edge) speed = -(box.top + edge - drag.y) / 3;
  else if (inside && drag.y > box.bottom - edge) speed = (drag.y - box.bottom + edge) / 3;
  if (speed) {
    scroller.scrollTop += Math.max(-24, Math.min(24, speed));
    track();
  }
  drag.scrolling = requestAnimationFrame(autoScroll);
}

function track() {
  drag.ghost.style.transform = `translate(${drag.x + 12}px, ${drag.y + 10}px)`;
  const box = scroller.getBoundingClientRect();
  const inside = drag.x >= box.left && drag.x <= box.right && drag.y >= box.top && drag.y <= box.bottom;
  drag.target = inside ? (drag.kind === "section" ? sectionTarget() : commandTarget()) : null;
  for (const card of root.querySelectorAll(".hm-card.drop")) card.classList.remove("drop");
  const line = drag.target?.line;
  drag.line.hidden = !line;
  if (line) Object.assign(drag.line.style, { left: `${line.x}px`, top: `${line.y}px`, width: `${line.w}px`, height: `${line.h}px` });
  drag.target?.card?.classList.add("drop");
}

const rectOf = (node) => node.getBoundingClientRect();
const middle = (rect) => rect.top + rect.height / 2;
const distance = (rect, y) => (y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0);
const nearest = (nodes, measure) => nodes.reduce((best, node) => (best && measure(best) <= measure(node) ? best : node), null);

/** 板块要落在哪：返回移动后的顺序和栏。 */
function sectionTarget() {
  const bands = [...root.querySelectorAll(".hm-band")];
  if (!bands.length) return null;
  const order = sections.map((section) => section.id).filter((id) => id !== drag.id);
  const insert = (id, after = 0) => order.splice(order.indexOf(id) + after, 0, drag.id);
  const body = rectOf(root.querySelector(".hm-body"));
  const columns = Number(root.dataset.columns);
  const column = Math.max(0, Math.min(columns - 1, Math.floor(((drag.x - body.left) / body.width) * columns)));
  const band = nearest(bands, (node) => distance(rectOf(node), drag.y));
  const cards = [...band.querySelectorAll(".hm-card")].filter((card) => card !== drag.node);
  const full = drag.node.classList.contains("full");
  const gap = (Number.parseFloat(getComputedStyle(root).getPropertyValue("--gap")) * scale) / 2;

  if (band.classList.contains("full")) {
    if (!cards.length) return null; // 就在原位
    const rect = rectOf(cards[0]);
    const after = drag.y > middle(rect);
    insert(cards[0].dataset.id, after ? 1 : 0);
    const y = after ? rect.bottom + gap : rect.top - gap;
    const width = body.width / columns;
    return full
      ? { order, column: null, line: { x: rect.left, y: y - 2, w: rect.width, h: 4 } }
      : { order, column, line: { x: body.left + column * width, y: y - 2, w: width, h: 4 } };
  }

  if (full) {
    // 跨栏卡片插进多栏区域：上半部分的卡片留在前面，其余接到后面
    if (!cards.length) return null;
    const ids = new Set(cards.map((card) => card.dataset.id));
    const above = new Set(cards.filter((card) => middle(rectOf(card)) < drag.y).map((card) => card.dataset.id));
    const start = order.findIndex((id) => ids.has(id));
    const inside = order.filter((id) => ids.has(id));
    const rest = order.filter((id) => !ids.has(id));
    rest.splice(start, 0, ...inside.filter((id) => above.has(id)), drag.id, ...inside.filter((id) => !above.has(id)));
    const area = rectOf(band);
    const y = above.size === 0 ? area.top - gap : above.size === ids.size ? area.bottom + gap : drag.y;
    return { order: rest, column: null, line: { x: area.left, y: y - 2, w: area.width, h: 4 } };
  }

  const columnNode = band.children[column];
  const area = rectOf(columnNode);
  const own = cards.filter((card) => card.parentElement === columnNode);
  const next = own.find((card) => middle(rectOf(card)) > drag.y);
  let y = area.top;
  if (next) {
    insert(next.dataset.id);
    y = rectOf(next).top - gap;
  } else if (own.length) {
    insert(own.at(-1).dataset.id, 1);
    y = rectOf(own.at(-1)).bottom + gap;
  } else if (cards.length) {
    const ids = new Set(cards.map((card) => card.dataset.id));
    insert(order.findLast((id) => ids.has(id)), 1);
  } else return null;
  return { order, column, line: { x: area.left, y: y - 2, w: area.width, h: 4 } };
}

/** 指令要落在哪：哪个板块、哪条指令之前。 */
function commandTarget() {
  const cards = [...root.querySelectorAll(".hm-card")];
  const card = nearest(cards, (node) => {
    const rect = rectOf(node);
    const dx = drag.x < rect.left ? rect.left - drag.x : drag.x > rect.right ? drag.x - rect.right : 0;
    return Math.hypot(dx, distance(rect, drag.y));
  });
  if (!card) return null;
  const list = card.querySelector(".hm-list");
  const area = rectOf(list);
  const items = [...list.children].filter((item) => item !== drag.node);
  const target = { card, section: card.dataset.id, before: null, line: null };
  let last = null;
  for (const item of items) {
    const rect = rectOf(item);
    // 一行能放多条时按左右判断，否则按上下判断
    const inline = rect.width < area.width * 0.8;
    const before = inline
      ? drag.y < rect.top || (drag.y <= rect.bottom && drag.x < rect.left + rect.width / 2)
      : drag.y < middle(rect);
    if (before) {
      target.before = item.dataset.ref;
      target.line = inline
        ? { x: rect.left - 4, y: rect.top, w: 3, h: rect.height }
        : { x: rect.left, y: rect.top - 1, w: rect.width, h: 3 };
      return target;
    }
    last = { rect, inline };
  }
  if (last) {
    const { rect, inline } = last;
    target.line = inline
      ? { x: rect.right + 1, y: rect.top, w: 3, h: rect.height }
      : { x: rect.left, y: rect.bottom - 2, w: rect.width, h: 3 };
  }
  return target;
}

function finish(commit) {
  if (!drag) return;
  const { active, target, kind, id, node, controller, timer, scrolling, ghost, line } = drag;
  clearTimeout(timer);
  cancelAnimationFrame(scrolling);
  controller.abort();
  drag = null;
  if (!active) return;
  ghost.remove();
  line.remove();
  document.body.classList.remove("dragging");
  node?.classList.remove("dragging");
  for (const card of root.querySelectorAll(".hm-card.drop")) card.classList.remove("drop");
  // 松手后浏览器还会补发一次 click，不能当成点击
  suppressClick = true;
  setTimeout(() => (suppressClick = false), 0);
  if (!commit || !target) return;
  if (kind === "section") moveSection(id, target.order, target.column);
  else moveCommand(id, target.section, target.before);
}
