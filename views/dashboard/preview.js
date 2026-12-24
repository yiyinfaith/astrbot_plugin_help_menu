// 右侧预览画布：和出图共用同一套模板，外面加一层缩放、拖拽和悬停工具

import { arrange, createCanvas, useFont } from "./canvas/canvas.js";
import { bridge } from "./bridge.js";
import { createSorter, landCard, liftCard, settle } from "./sorting.js";
import { MISC, hidePluginSection, moveCommand, moveSection, setColumnsOf, state, updateSection } from "./store.js";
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
let landing = null; // 松手后正在滑进空位的卡片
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
  if (!missing.length) return;
  schedule();
  handlers.onAssets?.();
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
  // 拖动和松手的动画期间不重建画布，结束后再补
  const hold = landing || (drag?.active && drag);
  if (hold) return void (hold.redraw = true);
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
  const hold = landing || (drag?.active && drag);
  if (hold) return void (hold.stale = true);
  settle(root);
  arrange(root);
  const columnsOf = new Map();
  for (const column of root.querySelectorAll(".hm-column"))
    for (const card of column.children) columnsOf.set(card.dataset.id, Number(column.dataset.column));
  setColumnsOf(columnsOf);
  fit();
  handlers.onLayout?.();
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
  // 刚改过排版时画布要到下一帧才重建，排在它后面
  requestAnimationFrame(() => {
    const card = root.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!card) return;
    card.scrollIntoView({ block: "center", behavior: "smooth" });
    card.classList.add("flash");
    setTimeout(() => card.classList.remove("flash"), 1200);
  });
}

/** 在看不见的地方各画一遍一栏宽和跨栏的卡片，量出高度，给自动排版用。 */
export function measureCards(layout) {
  const { scan, assets, prefix, version } = state;
  const result = new Map();
  for (const span of ["normal", "full"]) {
    const copy = { ...layout, sections: layout.sections.map((section) => ({ ...section, span, column: null })) };
    const canvas = createCanvas({ scan, layout: copy, assets, prefix, version });
    const holder = h("div", { style: "position:absolute;left:0;top:0;visibility:hidden;pointer-events:none" }, canvas.root);
    shadow.append(holder);
    arrange(canvas.root);
    // 补齐底边会拉高最后一张，量之前去掉
    for (const column of canvas.root.querySelectorAll(".level")) column.classList.remove("level");
    for (const card of canvas.root.hmCards) result.set(card.dataset.id, { ...result.get(card.dataset.id), [span]: card.offsetHeight });
    holder.remove();
  }
  return result;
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
      !section.custom && button("", { iconName: "reset", title: "还原默认设置", small: true, onclick: () => handlers.resetSection(id) }),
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
  let { target } = event;
  if (landing) {
    endLanding(); // 画布可能刚重建，重新找指针下面的元素
    target = shadow.elementFromPoint(event.clientX, event.clientY) || target;
  }
  const item = target.closest(".hm-item");
  const card = target.closest(".hm-card");
  if (item) startDrag(event, { kind: "command", id: item.dataset.ref, node: item, label: item.querySelector(".hm-name").textContent });
  else if (card) startDrag(event, { kind: "section", id: card.dataset.id, node: card, label: card.querySelector("h2").textContent });
}

/** 指令池也用它把指令拖到画布上。 */
export function startDrag(event, source) {
  if (drag) return;
  endLanding();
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
  if (drag.kind === "section") liftSection();
  else {
    drag.ghost = h("div", { class: "drag-ghost" }, icon("commands", 16), drag.label);
    drag.line = h("div", { class: "drop-line", hidden: true });
    document.body.append(drag.ghost, drag.line);
  }
  drag.node?.classList.add("dragging");
  drag.scrolling = requestAnimationFrame(autoScroll);
  track();
}

function liftSection() {
  const { node, rect, height } = liftCard(root, drag.node, scale, Math.max(160, scroller.clientHeight * 0.45));
  drag.lift = node;
  drag.grabX = drag.startX - rect.left;
  drag.grabY = Math.min(drag.startY - rect.top, height - 16);
  node.style.transformOrigin = `${drag.grabX}px ${drag.grabY}px`;
  shadow.append(node);
  root.classList.add("sorting");
  drag.sorter = createSorter(root, drag.node, scale, state.columnsOf);
  requestAnimationFrame(() => node.classList.add("up"));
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

/** slack 为上下边缘放宽的距离：拖到边上自动滚动时，指针常会越过一点。 */
function insideCanvas(slack = 0) {
  const box = scroller.getBoundingClientRect();
  return drag.x >= box.left && drag.x <= box.right && drag.y >= box.top - slack && drag.y <= box.bottom + slack;
}

function trackSection() {
  const top = drag.y - drag.grabY;
  drag.lift.style.transform = `translate(${drag.x - drag.grabX}px, ${top}px)`;
  const body = rectOf(root.querySelector(".hm-body"));
  // 从卡片上沿往下一点算起，大约是标题的位置
  const changed = insideCanvas(60)
    ? drag.sorter.move((drag.x - body.left) / body.width, (top - body.top) / scale + 20)
    : drag.sorter.leave();
  if (changed) stage.style.height = `${root.offsetHeight * scale}px`;
}

function track() {
  if (drag.kind === "section") return trackSection();
  drag.ghost.style.transform = `translate(${drag.x + 12}px, ${drag.y + 10}px)`;
  drag.target = insideCanvas() ? commandTarget() : null;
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
  const done = drag;
  clearTimeout(done.timer);
  cancelAnimationFrame(done.scrolling);
  done.controller.abort();
  drag = null;
  if (!done.active) return;
  document.body.classList.remove("dragging");
  // 松手后浏览器还会补发一次 click，不能当成点击
  suppressClick = true;
  setTimeout(() => (suppressClick = false), 0);
  if (done.kind === "section") dropSection(done, commit);
  else {
    done.ghost.remove();
    done.line.remove();
    done.node?.classList.remove("dragging");
    for (const card of root.querySelectorAll(".hm-card.drop")) card.classList.remove("drop");
    if (commit && done.target) moveCommand(done.id, done.target.section, done.target.before);
  }
  if (landing) Object.assign(landing, { redraw: landing.redraw || done.redraw, stale: done.stale });
  else refresh(done);
}

/** 补上拖动期间推迟的重画。 */
function refresh({ redraw, stale }) {
  if (redraw) render();
  else if (stale) relayout();
}

function dropSection({ id, node, lift, sorter }, commit) {
  const moved = commit && sorter.result();
  if (!moved) {
    sorter.restore();
    stage.style.height = `${root.offsetHeight * scale}px`;
  }
  landing = { node, lift };
  landing.animation = landCard(lift, rectOf(node), scale, endLanding);
  if (moved) moveSection(id, moved.order, moved.column);
}

function endLanding() {
  if (!landing) return;
  const done = landing;
  landing = null;
  done.animation.onfinish = null;
  done.lift.remove();
  done.node.classList.remove("dragging");
  root.classList.remove("sorting");
  refresh(done);
}
