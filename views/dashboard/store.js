// 编辑器状态：正在编辑的排版、撤销记录，以及对排版的各种修改

import { MISC, collectEntries, gridSize, resolve } from "./canvas/resolve.js";
import { bestPlan } from "./packing.js";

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
const MAX_WIDTH = 2400; // 固定栏数时画布宽度的上限，和 schema.py 一致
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
    // 刚把栏数改少时，记下的位置还是改之前的，可能超出现在的栏数；画布重排后会更新
    const place = [column, columnsOf.get(id)].find((index) => index != null && index < columns) ?? 0;
    row[place].push(id);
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

/** 整份替换（导入、自动排版），可以撤销。 */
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
    layout.theme.width = Math.min(MAX_WIDTH, width);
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
  const { span } = section;
  Object.assign(section, { title: "", subtitle: "", icon: "", span: "auto", commands: [] });
  // 固定排版时各板块的颜色是按自动排版的顺序记下的，按当前位置重新分配会和别的板块撞色
  const fresh = resolve({ scan: state.scan, layout: { ...layout, sections: [] } }).sections.find((item) => item.id === id);
  if (section.color !== null) section.color = fresh ? fresh.color : null;
  // 宽度本来就和自动判断的一样时不动；不一样时，固定排版要像别的板块一样记下结果
  const auto = resolve({ scan: state.scan, layout }, { keepEmpty: true }).sections.find((item) => item.id === id);
  if (!auto) return;
  const natural = auto.full ? "full" : "normal";
  if (span === natural) section.span = span;
  else if (span !== "auto" && layout.theme.columns) section.span = natural;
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

// 自动排版时可以分别勾选的内容。前两项重新计算，其余恢复默认
const RESETS = {
  customCommands(layout) {
    layout.custom_commands = [];
    layout.hidden_commands = layout.hidden_commands.filter((ref) => !ref.startsWith("custom:"));
    for (const section of layout.sections) section.commands = section.commands.filter((ref) => !ref.startsWith("custom:"));
  },
  texts(layout) {
    layout.command_overrides = {};
  },
  visibility(layout) {
    layout.hidden_commands = [];
    layout.shown_commands = [];
    layout.hidden_plugins = [];
    layout.theme.show_admin = state.defaults.theme.show_admin;
  },
  look(layout) {
    const { columns, width, show_admin } = layout.theme; // 这几项归「分栏」和「显示与隐藏」管
    layout.theme = { ...clone(state.defaults.theme), columns, width, show_admin };
  },
  banner(layout) {
    layout.header = clone(state.defaults.header);
  },
  customSections(layout) {
    layout.sections = layout.sections.filter((section) => !section.id.startsWith("custom:"));
    for (const item of layout.custom_commands) if (item.section.startsWith("custom:")) item.section = MISC;
  },
  grouping(layout) {
    const all = collectEntries(state.scan, layout);
    for (const section of layout.sections) {
      if (section.id.startsWith("custom:")) continue; // 自建板块里的指令就是它的内容，由「自建板块」管
      const own = (ref) => (all.has(ref) ? all.get(ref).home === section.id : section.id === `plugin:${ref.split("/")[0]}`);
      section.commands = section.commands.filter(own);
    }
  },
  commandOrder(layout) {
    const all = collectEntries(state.scan, layout);
    const rank = new Map([...all.keys()].map((ref, index) => [ref, index]));
    const { sections } = resolve({ scan: state.scan, layout }, { keepEmpty: true, keepHidden: true });
    for (const section of layout.sections) {
      const items = sections.find((item) => item.id === section.id)?.items || [];
      const missing = section.commands.filter((ref) => !all.has(ref));
      const guest = (item) => !section.id.startsWith("custom:") && item.home !== section.id;
      // 只有自己的指令时不用记，跟着插件走；有移进来的指令就排在后面
      const refs = [...items].sort((a, b) => guest(a) - guest(b) || rank.get(a.ref) - rank.get(b.ref)).map((item) => item.ref);
      section.commands = items.every((item) => item.home === section.id) ? missing : [...refs, ...missing];
    }
  },
  style(layout) {
    for (const section of layout.sections)
      if (!section.id.startsWith("custom:")) Object.assign(section, { title: "", subtitle: "", icon: "", color: null });
  },
};

/** 默认的先后：指令多的在前，一样多按插件本来的顺序，空板块和「未分类」在最后。 */
function sortSections(sections) {
  const rank = new Map(state.scan.plugins.map((plugin, index) => [`plugin:${plugin.name}`, index]));
  const last = (section) => (section.items.length ? 0 : 2) + (section.id === MISC ? 1 : 0);
  return [...sections].sort(
    (a, b) => last(a) - last(b) || b.items.length - a.items.length || (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1),
  );
}

const visibleSections = (layout) => resolve({ scan: state.scan, layout }, { keepEmpty: true }).sections;

function replan(layout, picks, measure) {
  const [order, columns] = [picks.has("order"), picks.has("columns")];
  const ids = (list) => JSON.stringify(list.map((section) => section.id));
  let list = visibleSections(layout);
  if (order) {
    const sorted = sortSections(list);
    // 栏不动时把跨栏的放最前面，其余卡片连成一片，各栏才不会被隔断
    const target = columns ? sorted : [...sorted.filter((section) => section.full), ...sorted.filter((section) => !section.full)];
    if (!columns && ids(target) === ids(list)) return;
    list = target;
  }
  pin(layout);

  if (columns) {
    Object.assign(layout.theme, { columns: 0, width: state.defaults.theme.width });
    // 自动栏数和哪些板块跨栏有关，先清掉原来指定的
    for (const section of layout.sections) Object.assign(section, { span: "auto", column: null });
    const grid = resolve({ scan: state.scan, layout }, { keepEmpty: true });
    const fixed = { columns: grid.columns, width: Math.min(MAX_WIDTH, grid.width) };
    const filled = list.filter((section) => section.items.length);
    const heights = filled.length ? measure({ ...layout, theme: { ...layout.theme, ...fixed } }) : new Map();
    const cards = filled.map(({ id, items }) => ({ id, count: items.length, ...heights.get(id) }));
    const plan = bestPlan(cards, grid.columns, layout.theme.gap, order);
    if (order) {
      const byId = new Map(list.map((section) => [section.id, section]));
      list = [...plan.order.map((id) => byId.get(id)), ...list.filter((section) => !section.items.length)];
    }
    for (const section of layout.sections) section.column = plan.columnOf?.get(section.id) ?? null;
    // 宽度和自动判断的一样，又不用指定栏，就不固定
    const natural = visibleSections(layout).every((section) => section.full === plan.wide.has(section.id));
    if (plan.columnOf || !natural)
      for (const { id } of filled) find(layout, id).span = plan.wide.has(id) ? "full" : "normal";
    const settled = resolve({ scan: state.scan, layout }, { keepEmpty: true });
    if (plan.columnOf || settled.columns !== grid.columns) Object.assign(layout.theme, fixed);
  }

  if (order) {
    const rank = new Map(list.map((section, index) => [section.id, index]));
    layout.sections.sort((a, b) => (rank.get(a.id) ?? list.length) - (rank.get(b.id) ?? list.length));
  }
  if (picks.has("style")) RESETS.style(layout); // 固定位置时记下的颜色不留

  // 和全自动的结果完全一样就不记，以后增减插件还能自动重排
  const untouched = layout.sections.every(
    ({ id, title, subtitle, icon, color, commands }) =>
      !id.startsWith("custom:") && !title && !subtitle && !icon && typeof color !== "string" && !commands.length,
  );
  if (!order || !columns || layout.theme.columns || !untouched) return;
  const brief = (value) => JSON.stringify(visibleSections(value).map(({ id, color, full }) => [id, color, full]));
  if (brief(layout) === brief({ ...layout, sections: [] })) layout.sections = [];
}

/**
 * 自动排版：只动 picks 里勾选的内容，没勾的保持原样。picks 可以有 order、columns 和 RESETS 里的各项。
 * measure(layout) 返回每个板块在一栏宽和跨栏时的高度。返回有没有变化。
 */
export function tidy(picks, measure) {
  const layout = clone(state.layout);
  for (const [name, reset] of Object.entries(RESETS)) if (picks.has(name)) reset(layout);
  if (picks.has("order") || picks.has("columns")) replan(layout, picks, measure);
  if (same(layout, state.layout)) return false;
  replace(layout);
  return true;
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
    if (columns) layout.theme.width = Math.max(640, Math.min(MAX_WIDTH, Math.round(width)));
    for (const section of layout.sections) section.column = null;
  });
}

// ---------- 指令 ----------

const isOff = (layout, entry) =>
  layout.hidden_plugins.includes(entry.plugin) || (entry.admin && !layout.theme.show_admin);

const toggleIn = (list, value, on) => (on ? [...new Set([...list, value])] : list.filter((item) => item !== value));

function show(layout, ref, visible) {
  const off = isOff(layout, collectEntries(state.scan, layout).get(ref));
  layout.hidden_commands = toggleIn(layout.hidden_commands, ref, !visible && !off);
  layout.shown_commands = toggleIn(layout.shown_commands, ref, visible && off);
}

export const setVisible = (ref, visible) => edit((layout) => show(layout, ref, visible));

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
  // 放回原处不算移动，否则自动排版会被固定下来
  const items = current().sections.find((section) => section.id === sectionId)?.items || [];
  const index = items.findIndex((item) => item.ref === ref);
  if (index >= 0 && (items[index + 1]?.ref ?? null) === beforeRef) return;
  edit((layout) => {
    place(layout, ref, sectionId, beforeRef);
    // 从指令池拖进来的隐藏指令，放下就表示要显示
    if (!collectEntries(state.scan, layout).get(ref).visible) show(layout, ref, true);
  });
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 保存对一条指令的修改，撤销时一起还原。和插件原本一样的文案不记录，插件更新后会跟着变。 */
export function updateCommand(ref, values, sectionId, visible) {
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
    if (visible !== undefined && visible !== collectEntries(state.scan, layout).get(ref).visible) show(layout, ref, visible);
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

const newId = () => Math.random().toString(36).slice(2, 10);

export { MISC };
