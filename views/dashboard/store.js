// 编辑器状态：正在编辑的排版、撤销记录，以及对排版的各种修改

import { MISC, collectEntries, gridSize, resolve } from "./canvas/resolve.js";

export const state = {
  scan: { plugins: [] },
  layout: null,
  defaults: null,
  fonts: [],
  prefix: "",
  version: "",
  assets: {}, // 图片编号 → data URL
  columnsOf: new Map(), // 预览里每个板块当前所在的栏
};

const HISTORY_LIMIT = 60;
const listeners = new Set();
let savedText = "";
let savedLook = "";
let undoStack = [];
let redoStack = [];
let lastKey = "";
let lastTime = 0;

export const onChange = (listener) => listeners.add(listener);
const notify = (reason) => listeners.forEach((listener) => listener(reason));
const clone = (value) => JSON.parse(JSON.stringify(value));

/** 排出来一样就不算修改：比如把板块移走又移回来，记录的内容会变，画面没变。 */
export const isDirty = () => JSON.stringify(state.layout) !== savedText && look() !== savedLook;
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;

/** 当前排版的画面内容。板块只看实际摆放的位置，不看记录的方式；看不到的设置也算，免得改了没提示。 */
function look() {
  const { scan, layout, columnsOf } = state;
  const { sections, columns, width } = resolve({ scan, layout }, { keepEmpty: true });
  const rows = [];
  let row = null;
  for (const { id, full, column } of sections) {
    if (full) {
      rows.push(id);
      row = null;
      continue;
    }
    if (!row) rows.push((row = Array.from({ length: columns }, () => [])));
    row[(column !== null && column < columns ? column : columnsOf.get(id)) ?? 0].push(id);
  }
  const byKey = (list) => list.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const all = resolve({ scan, layout }, { keepEmpty: true, keepHidden: true }).sections;
  return JSON.stringify([
    rows,
    byKey(sections.map(({ id, color }) => [id, color])),
    byKey(all.map(({ id, title, subtitle, icon, items }) => [id, title, subtitle, icon, items.map((item) => item.ref)])),
    { ...layout.theme, columns, width },
    layout.header,
    byKey(Object.entries(layout.command_overrides)),
    byKey(layout.custom_commands.map(({ id, name, aliases, desc }) => [id, name, aliases, desc])),
    ...["hidden_commands", "hidden_plugins", "shown_commands"].map((key) => [...layout[key]].sort()),
  ]);
}

/** 预览排好后记下每个板块所在的栏。自动分栏要量高度，只有排完才知道。 */
export function setColumnsOf(columnsOf) {
  state.columnsOf = columnsOf;
  if (JSON.stringify(state.layout) === savedText) savedLook = look();
}

/** 载入后端返回的排版。keepHistory 用于保存后的同步，不清空撤销记录。 */
export function load(layout, { saved = true, keepHistory = false } = {}) {
  if (!keepHistory) {
    undoStack = [];
    redoStack = [];
  }
  const text = JSON.stringify(layout);
  const changed = text !== JSON.stringify(state.layout);
  if (changed) state.layout = layout;
  if (saved) savedText = text;
  lastKey = "";
  // 保存后内容通常没变，不重画左侧面板，正在输入的光标不会丢
  notify(changed ? "load" : "saved");
}

/** 修改排版。key 相同的连续修改（比如一直在打字）合并成一次撤销。 */
export function edit(change, key = "") {
  const before = JSON.stringify(state.layout);
  change(state.layout);
  if (JSON.stringify(state.layout) === before) return;
  const now = Date.now();
  if (!key || key !== lastKey || now - lastTime > 1500) {
    undoStack.push(before);
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
  }
  lastKey = key;
  lastTime = now;
  redoStack = [];
  notify(key || "edit");
}

/** 整份替换（导入、恢复默认），可以撤销。 */
export function replace(layout) {
  undoStack.push(JSON.stringify(state.layout));
  redoStack = [];
  lastKey = "";
  state.layout = layout;
  notify("load");
}

function travel(from, to) {
  if (!from.length) return;
  to.push(JSON.stringify(state.layout));
  state.layout = JSON.parse(from.pop());
  lastKey = "";
  notify("load");
}
export const undo = () => travel(undoStack, redoStack);
export const redo = () => travel(redoStack, undoStack);

// ---------- 查询 ----------

export const current = () => resolve({ scan: state.scan, layout: state.layout }, { keepEmpty: true });
export const entries = () => collectEntries(state.scan, state.layout);
export const pluginOf = (name) => state.scan.plugins.find((plugin) => plugin.name === name);

// ---------- 板块 ----------

const blank = (id) => ({ id, title: "", subtitle: "", icon: "", color: null, span: "auto", column: null, commands: [] });

/**
 * 把当前看到的自动排版固定下来，写进 layout.sections，之后才能单独移动某一张。
 * 暂时看不到的板块（插件没启用、指令全隐藏）保留在原来的相对位置。
 */
function pin(layout) {
  const { sections, columns, width } = resolve({ scan: state.scan, layout }, { keepEmpty: true });
  const saved = new Map(layout.sections.map((section) => [section.id, section]));
  const result = sections.map((section) => ({
    ...(saved.get(section.id) || blank(section.id)),
    color: section.color,
    span: section.full ? "full" : "normal",
    column: section.full ? null : (state.columnsOf.get(section.id) ?? section.column),
  }));
  layout.sections.forEach((section, index) => {
    if (result.some((item) => item.id === section.id)) return;
    const previous = index ? result.findIndex((item) => item.id === layout.sections[index - 1].id) : -1;
    result.splice(previous + 1, 0, section);
  });
  layout.sections = result;
  if (!layout.theme.columns) {
    // 位置固定后栏数也要固定，否则指令一多栏数变了，排好的位置就乱了
    layout.theme.columns = columns;
    layout.theme.width = width;
  }
}

const find = (layout, id) => layout.sections.find((section) => section.id === id);

function ensure(layout, id) {
  if (!find(layout, id)) pin(layout);
  if (!find(layout, id)) layout.sections.push(blank(id));
  return find(layout, id);
}

/** order 为移动后全部可见板块的顺序。 */
export function moveSection(id, order, column) {
  edit((layout) => {
    pin(layout);
    const visible = new Set(order);
    const queue = order.map((item) => find(layout, item)).filter(Boolean);
    layout.sections = layout.sections.map((section) => (visible.has(section.id) ? queue.shift() : section));
    const section = find(layout, id);
    if (section.span !== "full") section.column = column;
  });
}

export function updateSection(id, changes, key) {
  edit((layout) => {
    const section = ensure(layout, id);
    Object.assign(section, changes);
    if (changes.span === "full") section.column = null;
  }, key);
}

export function addSection(values) {
  const id = `custom:${newId()}`;
  edit((layout) => {
    pin(layout);
    layout.sections.unshift({ ...blank(id), span: "normal", column: 0, ...values });
  });
  return id;
}

/**
 * 还原插件板块或「未分类」的默认设置：标题、图标、颜色、宽度、指令顺序，以及本板块指令的文案和显示开关。
 * 移进来的指令回到原来的板块，移出去的回到这里，放进插件板块的自定义指令移到「未分类」；位置不变。
 */
function resetIn(layout, id) {
  const name = id.startsWith("plugin:") ? id.slice("plugin:".length) : "";
  const own = new Set(name ? pluginOf(name)?.commands.map((command) => command.ref) : []);
  for (const item of layout.custom_commands) {
    if (id === MISC && item.section === MISC) own.add(`custom:${item.id}`);
    else if (name && item.section === id) item.section = MISC;
  }
  for (const section of layout.sections) section.commands = section.commands.filter((ref) => !own.has(ref));
  for (const ref of own) delete layout.command_overrides[ref];
  layout.hidden_commands = layout.hidden_commands.filter((ref) => !own.has(ref));
  layout.shown_commands = layout.shown_commands.filter((ref) => !own.has(ref));
  if (name) {
    layout.hidden_plugins = layout.hidden_plugins.filter((item) => item !== name);
    // 全是管理员指令的插件，还原后不能整块消失
    const all = collectEntries(state.scan, layout);
    if (![...own].some((ref) => all.get(ref).visible)) layout.shown_commands.push(...own);
  }
  const section = find(layout, id);
  if (!section) return;
  Object.assign(section, { title: "", subtitle: "", icon: "", span: "auto", commands: [] });
  // 固定排版时各板块的颜色是按自动排版的顺序记下的，按当前位置重新分配会和别的板块撞色
  const fresh = resolve({ scan: state.scan, layout: { ...layout, sections: [] } }).sections.find((item) => item.id === id);
  if (section.color !== null) section.color = fresh ? fresh.color : null;
  // 宽度和别的固定下来的板块一样，记成自动判断的结果
  const auto = resolve({ scan: state.scan, layout }, { keepEmpty: true }).sections.find((item) => item.id === id);
  if (auto) section.span = auto.full ? "full" : "normal";
}

/** 板块是不是已经是默认设置。 */
export function isDefaultSection(id) {
  const copy = clone(state.layout);
  resetIn(copy, id);
  return JSON.stringify(copy) === JSON.stringify(state.layout);
}

export const resetSection = (id) => edit((layout) => resetIn(layout, id));

/** 删除自定义板块：里面的插件指令回到所属插件，自定义指令归到「未分类」。 */
export function removeSection(id) {
  edit((layout) => {
    layout.sections = layout.sections.filter((section) => section.id !== id);
    for (const item of layout.custom_commands) if (item.section === id) item.section = MISC;
  });
}

/** 恢复自动排版：清掉顺序、分栏和归类，保留文案、隐藏名单、自定义指令和外观。 */
export function autoArrange() {
  edit((layout) => {
    layout.sections = [];
    layout.theme.columns = 0;
    for (const item of layout.custom_commands) if (item.section.startsWith("custom:")) item.section = MISC;
  });
}

/** 保留板块和归类，只重新分配各栏。 */
export function balanceColumns() {
  edit((layout) => {
    for (const section of layout.sections) section.column = null;
  });
}

export function setColumns(columns) {
  edit((layout) => {
    const { width } = gridSize(layout.theme, current().stats.commands);
    layout.theme.columns = columns;
    if (columns) layout.theme.width = Math.max(640, Math.min(2400, Math.round(width)));
    for (const section of layout.sections) section.column = null;
  });
}

// ---------- 指令 ----------

const isOff = (layout, entry) =>
  layout.hidden_plugins.includes(entry.plugin) || (entry.admin && !layout.theme.show_admin);

const toggleIn = (list, value, on) => (on ? [...new Set([...list, value])] : list.filter((item) => item !== value));

export function setVisible(ref, visible) {
  edit((layout) => {
    const entry = collectEntries(state.scan, layout).get(ref);
    const off = isOff(layout, entry);
    layout.hidden_commands = toggleIn(layout.hidden_commands, ref, !visible && !off);
    layout.shown_commands = toggleIn(layout.shown_commands, ref, visible && off);
  });
}

export function setPluginVisible(name, visible) {
  edit((layout) => {
    const refs = new Set(pluginOf(name)?.commands.map((command) => command.ref));
    layout.hidden_plugins = toggleIn(layout.hidden_plugins, name, !visible);
    if (visible) {
      layout.hidden_commands = layout.hidden_commands.filter((ref) => !refs.has(ref));
      // 全是管理员指令的插件，单独打开这些指令，否则开关点了没有反应
      const all = collectEntries(state.scan, layout);
      if (![...refs].some((ref) => all.get(ref).visible)) layout.shown_commands = [...new Set([...layout.shown_commands, ...refs])];
    } else layout.shown_commands = layout.shown_commands.filter((ref) => !refs.has(ref));
  });
}

/** 隐藏插件自带的板块：关掉这个插件，从别处移进来的指令回到原来的板块。 */
export function hidePluginSection(id) {
  const name = id.slice("plugin:".length);
  edit((layout) => {
    const section = find(layout, id);
    const own = new Set(pluginOf(name)?.commands.map((command) => command.ref));
    if (section) section.commands = section.commands.filter((ref) => own.has(ref) || !entries().has(ref));
    for (const item of layout.custom_commands) if (item.section === id) item.section = MISC;
    layout.hidden_plugins = toggleIn(layout.hidden_plugins, name, true);
    layout.shown_commands = layout.shown_commands.filter((ref) => !own.has(ref));
  });
}

function place(layout, ref, sectionId, beforeRef) {
  // 先记下目标板块现在的完整顺序（含隐藏的），再插入
  const all = resolve({ scan: state.scan, layout }, { keepEmpty: true, keepHidden: true });
  const order = (all.sections.find((section) => section.id === sectionId)?.items || []).map((item) => item.ref);
  const target = ensure(layout, sectionId);
  const missing = target.commands.filter((item) => !order.includes(item));
  const next = order.filter((item) => item !== ref);
  const index = beforeRef ? next.indexOf(beforeRef) : -1;
  next.splice(index < 0 ? next.length : index, 0, ref);
  for (const section of layout.sections) section.commands = section.commands.filter((item) => item !== ref);
  target.commands = [...next, ...missing.filter((item) => item !== ref)];
  const custom = layout.custom_commands.find((item) => `custom:${item.id}` === ref);
  if (custom) custom.section = sectionId;
}

export function moveCommand(ref, sectionId, beforeRef = null) {
  if (beforeRef === ref) return;
  edit((layout) => {
    place(layout, ref, sectionId, beforeRef);
    // 从指令池拖进来的隐藏指令，放下就表示要显示
    const entry = collectEntries(state.scan, layout).get(ref);
    if (!entry.visible) {
      layout.hidden_commands = toggleIn(layout.hidden_commands, ref, false);
      layout.shown_commands = toggleIn(layout.shown_commands, ref, isOff(layout, entry));
    }
  });
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 保存指令文案。和插件原本一样的字段不记录，插件更新后会跟着变。 */
export function updateCommand(ref, values, sectionId) {
  edit((layout) => {
    const custom = layout.custom_commands.find((item) => `custom:${item.id}` === ref);
    if (custom) Object.assign(custom, values);
    else {
      const { original } = collectEntries(state.scan, layout).get(ref);
      const changes = {};
      for (const field of ["name", "aliases", "desc"])
        if (!same(values[field], original[field])) changes[field] = values[field];
      if (Object.keys(changes).length) layout.command_overrides[ref] = changes;
      else delete layout.command_overrides[ref];
    }
    if (sectionId && sectionId !== sectionOf(ref)) place(layout, ref, sectionId, null);
  });
}

/** 指令现在在哪个板块。 */
export function sectionOf(ref) {
  const all = resolve({ scan: state.scan, layout: state.layout }, { keepEmpty: true, keepHidden: true });
  return all.sections.find((section) => section.items.some((item) => item.ref === ref))?.id || "";
}

/** 可以选择的板块，含暂时没有可见指令的。 */
export function sectionChoices() {
  const all = resolve({ scan: state.scan, layout: state.layout }, { keepEmpty: true, keepHidden: true }).sections;
  const list = all.map((section) => ({ value: section.id, label: section.title }));
  if (!list.some((item) => item.value === MISC)) list.push({ value: MISC, label: "未分类" });
  return list;
}

export function addCommand(values, sectionId) {
  const id = newId();
  edit((layout) => {
    layout.custom_commands.push({ id, ...values, section: sectionId });
    // 目标板块已经手动排过顺序时，新指令会自动接在最后，不用另外处理
  });
  return `custom:${id}`;
}

export function removeCommand(ref) {
  edit((layout) => {
    layout.custom_commands = layout.custom_commands.filter((item) => `custom:${item.id}` !== ref);
    layout.hidden_commands = layout.hidden_commands.filter((item) => item !== ref);
    for (const section of layout.sections) section.commands = section.commands.filter((item) => item !== ref);
  });
}

export const setTheme = (key, value) => edit((layout) => (layout.theme[key] = value), `theme.${key}`);
export const setHeader = (key, value) => edit((layout) => (layout.header[key] = value), `header.${key}`);

/** 全部恢复默认（可撤销）。 */
export const resetAll = () => replace(clone(state.defaults));

const newId = () => Math.random().toString(36).slice(2, 10);

export { MISC };
