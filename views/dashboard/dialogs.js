// 指令和板块的编辑对话框

import { PALETTE_SIZE, iconSvg } from "./canvas/canvas.js";
import { ICONS } from "./canvas/icons.js";
import {
  MISC,
  addCommand,
  addSection,
  current,
  entries,
  isDefaultSection,
  pluginOf,
  removeCommand,
  removeSection,
  resetSection,
  sectionChoices,
  sectionOf,
  setVisible,
  state,
  updateCommand,
  updateSection,
} from "./store.js";
import { button, confirm, dialog, h, icon, select, tags, toast, toggle } from "./ui.js";

const field = (label, control, hint) =>
  h("div", { class: "field" }, h("span", { class: "field-label" }, label), control, hint && h("span", { class: "muted" }, hint));

const input = (value, label, limit, placeholder) =>
  Object.assign(h("input", { type: "text", class: "input", "aria-label": label, maxlength: String(limit), placeholder }), { value });

// ---------- 指令 ----------

/** ref 为空时新增自定义指令。 */
export async function editCommand(ref = "", defaultSection = MISC) {
  const entry = ref ? entries().get(ref) : null;
  if (ref && !entry) return;
  const section = ref ? sectionOf(ref) : defaultSection;
  const name = input(entry?.name || "", "指令", 80, entry?.original?.name || "例如：天气 <城市>");
  const desc = h("textarea", { class: "input", "aria-label": "说明", maxlength: "400", placeholder: "一句话说明这条指令做什么" });
  desc.value = entry?.desc || "";
  let aliases = [...(entry?.aliases || [])];
  let target = section;
  let visible = entry?.visible ?? true;
  const aliasHolder = h("div");
  const drawAliases = () =>
    aliasHolder.replaceChildren(tags(aliases, (list) => (aliases = list), { label: "别名", placeholder: "输入后按回车" }));
  drawAliases();
  const source = entry?.plugin ? pluginOf(entry.plugin)?.title : "";
  const result = await dialog({
    title: ref ? "编辑指令" : "新增自定义指令",
    width: 480,
    body: [
      source && h("p", { class: "muted" }, `来自「${source}」，原指令：${entry.original.name}`),
      field("指令", name),
      field("别名", aliasHolder),
      field("说明", desc, "留空则只显示指令名"),
      field("所属板块", select(sectionChoices(), target, (value) => (target = value), { label: "所属板块" })),
      ref && h("label", { class: "inline-switch" }, h("span", {}, "显示在图上"), toggle(visible, (on) => (visible = on), "显示在图上")),
      entry?.edited &&
        button("恢复插件原本的文案", {
          iconName: "undo",
          small: true,
          kind: "tonal",
          onclick: () => {
            name.value = entry.original.name;
            desc.value = entry.original.desc;
            aliases = [...entry.original.aliases];
            drawAliases();
          },
        }),
    ],
    actions: [
      entry?.custom && { label: "删除", value: "remove", kind: "text-danger" },
      { label: "取消", value: null },
      { label: ref ? "确定" : "添加", value: "save", kind: "primary" },
    ].filter(Boolean),
  });
  if (result === "remove") return removeCommand(ref);
  if (result !== "save") return;
  const values = {
    name: name.value.trim() || entry?.original?.name || "",
    aliases: aliases.map((alias) => alias.trim()).filter(Boolean),
    desc: desc.value.replace(/\s+/g, " ").trim(),
  };
  if (!values.name) return toast("指令不能为空", "error");
  if (!ref) return void addCommand(values, target);
  updateCommand(ref, values, target);
  if (visible !== entry.visible) setVisible(ref, visible);
}

// ---------- 板块 ----------

function iconPicker(value, title, plugin, onchange) {
  const holder = h("div", { class: "icon-picker" });
  const emoji = input(value && !value.startsWith("i:") && !["logo", "none"].includes(value) ? value : "", "表情图标", 24, "或输入一个表情");
  const pick = (next) => {
    value = next;
    onchange(next);
    if (next.startsWith("i:") || ["", "logo", "none"].includes(next)) emoji.value = "";
    draw();
  };
  emoji.addEventListener("input", () => {
    value = emoji.value.trim();
    onchange(value);
    draw();
  });
  const grid = h("div", { class: "icon-grid" });
  const choice = (next, label, content) =>
    h(
      "button",
      { type: "button", class: value === next ? "active" : "", title: label, "aria-label": label, "aria-pressed": String(value === next), onclick: () => pick(next) },
      content,
    );
  const draw = () => {
    grid.replaceChildren(
      choice("", "自动", h("span", { class: "icon-text" }, "自动")),
      choice("none", "不要图标", h("span", { class: "icon-text" }, "无")),
      ...(plugin?.logo ? [choice("logo", "插件图标", h("img", { src: plugin.logo, alt: "" }))] : []),
      ...Object.keys(ICONS).map((name) => choice(`i:${name}`, name, iconSvg(name))),
    );
  };
  draw();
  holder.append(grid, emoji);
  return holder;
}

function colorPicker(value, onchange) {
  const row = h("div", { class: "swatches" });
  const custom = h("input", { type: "color", "aria-label": "自定义颜色" });
  custom.value = typeof value === "string" ? value : "#3c96ca";
  custom.addEventListener("input", () => {
    value = custom.value;
    onchange(value);
    draw();
  });
  const draw = () => {
    const swatches = Array.from({ length: PALETTE_SIZE }, (_, index) =>
      h("button", {
        type: "button",
        class: `swatch${typeof value === "number" && value % PALETTE_SIZE === index ? " active" : ""}`,
        style: `--swatch: var(--${state.layout.theme.preset}-${index + 1})`,
        "aria-label": `颜色 ${index + 1}`,
        onclick: () => {
          value = index;
          onchange(index);
          draw();
        },
      }),
    );
    row.replaceChildren(
      ...swatches,
      h("label", { class: `swatch custom${typeof value === "string" ? " active" : ""}`, title: "自定义颜色", style: `--swatch: ${typeof value === "string" ? value : "transparent"}` }, icon("plus", 14), custom),
    );
  };
  draw();
  return row;
}

/** 插件展示名，括号里是目录名，例如「多模态处理器（astrbot_plugin_multimodal_processor）」。 */
function ownerLabel(name) {
  const plugin = pluginOf(name);
  const folder = plugin?.folder || name;
  return plugin && plugin.title !== folder ? `${plugin.title}（${folder}）` : folder;
}

/** id 为空时新建板块。 */
export async function editSection(id = "") {
  const section = id ? current().sections.find((item) => item.id === id) : null;
  if (id && !section) return;
  const saved = state.layout.sections.find((item) => item.id === id);
  const plugin = id.startsWith("plugin:") ? pluginOf(id.slice(7)) : null;
  const fallback = plugin?.title || (id === MISC ? "未分类" : "");
  const title = input(saved?.title || section?.title || "", "标题", 60, fallback || "例如：常用功能");
  const subtitle = input(saved?.subtitle || "", "副标题", 120, "可以不填");
  const before = { icon: saved?.icon || "", color: section?.color ?? 0, span: section?.full ? "full" : "normal" };
  const values = { ...before };
  const result = await dialog({
    title: id ? "编辑板块" : "新建板块",
    width: 520,
    body: [
      // 只在编辑器里看，方便认出改过标题的板块，不画进图里
      id.startsWith("plugin:") && field("所属插件", h("div", { class: "readonly" }, ownerLabel(id.slice("plugin:".length)))),
      field("标题", title),
      field("副标题", subtitle),
      field("图标", iconPicker(values.icon, section?.title || "", plugin, (value) => (values.icon = value))),
      field(
        "颜色",
        colorPicker(values.color, (value) => (values.color = value)),
        state.layout.theme.primary_color && "外观里设置了统一的主题色，这里只有自定义颜色会生效",
      ),
      field(
        "宽度",
        select(
          [
            { value: "normal", label: "一栏宽" },
            { value: "full", label: "跨栏全宽" },
          ],
          values.span,
          (value) => (values.span = value),
          { label: "宽度" },
        ),
      ),
    ],
    actions: [
      section?.custom && { label: "删除", value: "remove", kind: "text-danger" },
      section && !section.custom && { label: "还原默认", value: "reset", kind: "text-danger" },
      { label: "取消", value: null },
      { label: id ? "确定" : "新建", value: "save", kind: "primary" },
    ].filter(Boolean),
  });
  if (result === "remove") return askRemoveSection(id);
  if (result === "reset") return askResetSection(id);
  if (result !== "save") return;
  const text = title.value.replace(/\s+/g, " ").trim();
  const copy = { title: text === fallback ? "" : text, subtitle: subtitle.value.replace(/\s+/g, " ").trim() };
  if (!id) {
    return addSection({ ...copy, title: text || "新板块", icon: values.icon, color: values.color, span: values.span });
  }
  const changes = {};
  if (copy.title !== (saved?.title || "")) changes.title = copy.title || (section.custom ? section.title : "");
  if (copy.subtitle !== (saved?.subtitle || "")) changes.subtitle = copy.subtitle;
  for (const key of Object.keys(before)) if (values[key] !== before[key]) changes[key] = values[key];
  if (Object.keys(changes).length) updateSection(id, changes);
}

export async function askRemoveSection(id) {
  const section = current().sections.find((item) => item.id === id);
  const text = section.items.length
    ? "里面的插件指令会回到所属插件的板块，自定义指令会移到「未分类」。"
    : "这个板块里没有指令。";
  if (await confirm(`删除板块「${section.title}」？`, text, "删除", true)) removeSection(id);
}

/** 还原插件板块或「未分类」的默认设置，自建板块没有默认设置。 */
export async function askResetSection(id) {
  const section = current().sections.find((item) => item.id === id);
  if (!section || section.custom) return;
  if (isDefaultSection(id)) return toast(`「${section.title}」已经是默认设置`);
  const strays = id !== MISC && state.layout.custom_commands.some((item) => item.section === id);
  const text =
    id === MISC
      ? "标题、图标、颜色、宽度和指令顺序恢复原样，隐藏的自定义指令重新显示，移进来的插件指令回到所属插件。"
      : "标题、图标、颜色、宽度和指令顺序恢复原样，改过的指令名称、别名、说明和显示开关也一起还原；" +
        `别的插件移进来的指令回到原处${strays ? "，自定义指令移到「未分类」" : ""}，本插件移出去的指令回到这里。`;
  if (await confirm(`还原「${section.title}」的默认设置？`, `${text}板块位置不变，可以撤销，点保存后才会生效。`, "还原")) resetSection(id);
}

// ---------- 自动排版 ----------

const TIDY = [
  [
    "重新排版",
    [
      ["order", "板块顺序", "指令多的排在前面"],
      ["columns", "分栏", "重新决定栏数、每个板块放哪一栏、哪些跨栏，让图片最矮、底部最齐"],
    ],
  ],
  [
    "恢复默认",
    [
      ["grouping", "指令归类", "移到别的板块里的插件指令回到所属插件"],
      ["commandOrder", "指令顺序", "板块里的指令按插件原来的顺序排列"],
      ["customSections", "自建板块", "删除自建板块，里面的插件指令回到所属插件"],
      ["style", "板块样式", "插件板块的标题、副标题、图标和颜色"],
      ["texts", "指令文案", "改过的指令名称、别名和说明"],
      ["visibility", "显示与隐藏", "隐藏或单独打开的指令、关闭的插件"],
      ["customCommands", "自定义指令", "删除自己新增的指令"],
      ["look", "外观", "主题、间距、字体、颜色和背景图，不含栏数"],
      ["banner", "横幅", "标题、徽章、图片和颜色"],
    ],
  ],
];
const TIDY_KEYS = TIDY.flatMap(([, items]) => items.map(([key]) => key));
let lastPicks = ["order", "columns"]; // 记住上次的选择，刷新页面后还原

/** 选择自动排版要动哪些内容，返回勾选的集合，取消返回 null。 */
export async function askTidy() {
  const picks = new Set(lastPicks);
  const boxes = new Map();
  const sync = () => {
    for (const [key, box] of boxes) box.checked = picks.has(key);
    all.textContent = picks.size === TIDY_KEYS.length ? "全不选" : "全选";
    const apply = body.closest(".dialog")?.querySelector(".dialog-actions .primary");
    if (apply) apply.disabled = !picks.size;
  };
  const all = h("button", {
    type: "button",
    class: "btn text small",
    onclick: () => {
      const full = picks.size === TIDY_KEYS.length;
      for (const key of TIDY_KEYS) full ? picks.delete(key) : picks.add(key);
      sync();
    },
  });
  const option = ([key, label, hint]) => {
    const box = h("input", {
      type: "checkbox",
      onchange: () => {
        box.checked ? picks.add(key) : picks.delete(key);
        sync();
      },
    });
    boxes.set(key, box);
    return h("label", { class: "option" }, box, h("span", {}, label, h("span", { class: "muted" }, hint)));
  };
  const body = h(
    "div",
    { class: "tidy" },
    h("div", { class: "tidy-head" }, h("p", { class: "muted" }, "只调整勾选的内容，没勾的保持原样。可以撤销，点保存后才会生效。"), all),
    TIDY.map(([title, items]) => h("fieldset", { class: "options" }, h("legend", {}, title), items.map(option))),
  );
  sync();
  const done = await dialog({
    title: "自动排版",
    width: 640,
    body,
    actions: [
      { label: "取消", value: false },
      { label: "开始", value: true, kind: "primary" },
    ],
  });
  if (!done) return null;
  lastPicks = [...picks];
  return picks;
}
