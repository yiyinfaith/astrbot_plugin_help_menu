// 左侧四个设置面板：指令、板块、外观、横幅

import { bridge, pickFile } from "./bridge.js";
import { headerArt } from "./canvas/art.js";
import { askRemoveSection, askResetSection, editCommand, editSection } from "./dialogs.js";
import { hideSection, revealSection, startDrag } from "./preview.js";
import {
  MISC,
  balanceColumns,
  current,
  entries,
  moveSection,
  setColumns,
  setHeader,
  setPluginVisible,
  setTheme,
  setVisible,
  state,
  updateSection,
} from "./store.js";
import { button, busy, confirm, empty, h, icon, select, toast, toggle } from "./ui.js";

// ---------- 通用控件 ----------

const group = (title, ...children) => h("section", { class: "group" }, h("h3", {}, title), children);

const line = (label, control, hint) =>
  h(
    "div",
    { class: "line" },
    h("div", { class: "line-copy" }, h("span", {}, label), hint && h("span", { class: "muted" }, hint)),
    control,
  );

function slider(label, value, min, max, step, suffix, onchange) {
  const text = h("output", {}, `${value}${suffix}`);
  const range = h("input", { type: "range", min: String(min), max: String(max), step: String(step), "aria-label": label });
  range.value = String(value);
  const paint = () => range.style.setProperty("--fill", `${((range.value - min) / (max - min)) * 100}%`);
  paint();
  range.addEventListener("input", () => {
    text.textContent = `${range.value}${suffix}`;
    paint();
    onchange(Number(range.value));
  });
  return h("div", { class: "slider" }, h("div", { class: "slider-head" }, h("span", {}, label), text), range);
}

function textField(label, value, limit, onchange, { multiline, placeholder } = {}) {
  const node = h(multiline ? "textarea" : "input", {
    class: "input",
    "aria-label": label,
    maxlength: String(limit),
    placeholder,
    ...(multiline ? {} : { type: "text" }),
  });
  node.value = value;
  node.addEventListener("input", () => onchange(node.value));
  return h("div", { class: "field" }, h("span", { class: "field-label" }, label), node);
}

/** 颜色：空值表示跟随主题。 */
function colorField(label, value, onchange) {
  const holder = h("div", { class: "color-field" });
  const draw = () => {
    const input = h("input", { type: "color", "aria-label": label });
    input.value = value || "#3c96ca";
    input.addEventListener("input", () => {
      value = input.value;
      onchange(value);
      text.textContent = value;
      chip.style.setProperty("--swatch", value);
      chip.classList.remove("auto");
      clear.hidden = false;
    });
    const chip = h("label", { class: `swatch${value ? "" : " auto"}`, title: "选择颜色", style: `--swatch: ${value || "transparent"}` }, input);
    const text = h("span", { class: "muted" }, value || "跟随主题");
    const clear = button("", {
      iconName: "close",
      small: true,
      title: `${label}恢复跟随主题`,
      onclick: () => {
        value = "";
        onchange("");
        draw();
      },
    });
    clear.hidden = !value;
    holder.replaceChildren(text, clear, chip);
  };
  draw();
  return line(label, holder);
}

function imageField(label, id, onchange, hint) {
  const holder = h("div", { class: "image-field" });
  const draw = () => {
    const choose = button(id ? "更换" : "上传图片", {
      iconName: "upload",
      small: true,
      kind: "tonal",
      onclick: async () => {
        const file = await pickFile("image/png,image/jpeg,image/webp");
        if (!file) return;
        await busy(choose, async () => {
          try {
            const result = await bridge.upload("assets/upload", file);
            state.assets[result.id] = result.url;
            id = result.id;
            onchange(id);
          } catch (error) {
            toast(error.message, "error");
          }
        });
        draw();
      },
    });
    holder.replaceChildren(
      id ? h("div", { class: "thumb", "data-asset": id, style: `background-image: url("${state.assets[id] || ""}")` }) : "",
      choose,
      id
        ? button("移除", {
            small: true,
            kind: "text-danger",
            onclick: () => {
              id = "";
              onchange("");
              draw();
            },
          })
        : "",
    );
  };
  draw();
  return h("div", { class: "field" }, h("span", { class: "field-label" }, label), holder, hint && h("span", { class: "muted" }, hint));
}

const options = (pairs) => pairs.map(([value, label]) => ({ value, label }));
const choice = (label, pairs, value, onchange) => line(label, select(options(pairs), value, onchange, { label, small: true, width: 132 }));
const check = (label, value, onchange, hint) => line(label, toggle(value, onchange, label), hint);

// ---------- 指令 ----------

let query = "";
const opened = new Set();

export function commandsPanel() {
  const list = h("div", { class: "pool" });
  const search = h("input", { type: "search", placeholder: "搜索指令", "aria-label": "搜索指令、别名或说明" });
  search.value = query;
  search.addEventListener("input", () => {
    query = search.value;
    draw();
  });

  const draw = () => {
    const all = [...entries().values()];
    const word = query.trim().toLowerCase();
    const matches = (entry, title) =>
      !word || [entry.name, entry.original?.name || "", entry.desc, title, ...entry.aliases].some((text) => text.toLowerCase().includes(word));
    const groups = state.scan.plugins.map((plugin) => ({
      id: plugin.name,
      title: plugin.title,
      items: all.filter((entry) => entry.plugin === plugin.name),
    }));
    groups.sort((a, b) => b.items.length - a.items.length);
    const custom = all.filter((entry) => entry.custom);
    if (custom.length) groups.unshift({ id: "", title: "自定义指令", items: custom });
    const nodes = groups
      .map(({ id, title, items }) => {
        const shown = items.filter((entry) => matches(entry, title));
        return shown.length ? poolGroup(id, title, items, shown, Boolean(word)) : null;
      })
      .filter(Boolean);
    list.replaceChildren(...(nodes.length ? nodes : [empty(word ? "没有找到匹配的指令" : "没有扫描到指令")]));
  };
  draw();

  const node = h(
    "div",
    { class: "panel-body" },
    h("div", { class: "panel-tools" }, h("label", { class: "search" }, icon("search", 16), search), button("新增指令", { iconName: "plus", kind: "tonal", small: true, onclick: () => editCommand() })),
    check("显示管理员指令", state.layout.theme.show_admin, (on) => setTheme("show_admin", on), "关闭时仍可单独打开某一条"),
    list,
  );
  return { node, refresh: draw };
}

function poolGroup(id, title, items, shown, searching) {
  const visible = items.filter((entry) => entry.visible).length;
  const isOpen = searching || opened.has(id);
  const body = h("div", { class: "pool-items", hidden: !isOpen });
  if (isOpen) body.append(...shown.map(poolItem));
  const head = h(
    "div",
    { class: "pool-head" },
    h(
      "button",
      {
        type: "button",
        class: `pool-title${isOpen ? " open" : ""}`,
        "aria-expanded": String(isOpen),
        onclick: (event) => {
          if (searching) return;
          const open = !opened.has(id);
          if (open) opened.add(id);
          else opened.delete(id);
          body.hidden = !open;
          if (open && !body.children.length) body.append(...shown.map(poolItem));
          event.currentTarget.classList.toggle("open", open);
          event.currentTarget.setAttribute("aria-expanded", String(open));
        },
      },
      icon("chevron", 16),
      h("span", { class: "pool-name" }, title),
      h("span", { class: "muted" }, `${visible}/${items.length}`),
    ),
    id && toggle(visible > 0, (on) => setPluginVisible(id, on), `显示「${title}」`),
  );
  return h("div", { class: `pool-group${visible ? "" : " off"}` }, head, body);
}

function poolItem(entry) {
  const grip = h("span", { class: "grip", title: "拖到右侧画布", "aria-hidden": "true" }, icon("grip", 16));
  grip.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    startDrag(event, { kind: "command", id: entry.ref, node: null, label: entry.name });
  });
  return h(
    "div",
    { class: `pool-item${entry.visible ? "" : " off"}` },
    grip,
    h(
      "button",
      { type: "button", class: "pool-copy", title: "编辑", onclick: () => editCommand(entry.ref) },
      h("span", { class: "pool-command" }, entry.name, entry.admin && h("em", {}, "管理"), entry.edited && h("em", {}, "已改")),
      entry.desc && h("span", { class: "muted" }, entry.desc),
    ),
    button("", {
      iconName: entry.visible ? "eye" : "eyeOff",
      small: true,
      title: entry.visible ? `隐藏 ${entry.name}` : `显示 ${entry.name}`,
      onclick: () => setVisible(entry.ref, !entry.visible),
    }),
  );
}

// ---------- 板块 ----------

export function sectionsPanel() {
  const list = h("div", { class: "section-list" });
  const draw = () => {
    const { sections } = current();
    const order = sections.map((section) => section.id);
    const move = (index, step) => {
      const { id, full } = sections[index];
      const column = state.columnsOf.get(id) ?? null;
      // 越过别的栏的板块时画面没有变化，所以一直移到越过同一栏或跨栏的板块为止
      const passes = (item) => full || item.full || state.columnsOf.get(item.id) === column;
      let target = index + step;
      while (sections[target] && !passes(sections[target])) target += step;
      if (!sections[target]) return toast(`「${sections[index].title}」已经在这一栏的最${step < 0 ? "上" : "下"}面`);
      const next = [...order];
      next.splice(index, 1);
      next.splice(target, 0, id);
      moveSection(id, next, column);
      revealSection(id);
    };
    list.replaceChildren(
      ...sections.map((section, index) =>
        h(
          "div",
          { class: "section-item" },
          h("i", {
            class: "dot",
            style: `--swatch: ${typeof section.color === "string" ? section.color : `var(--${state.layout.theme.preset}-${(section.color % 8) + 1})`}`,
          }),
          h(
            "button",
            { type: "button", class: "section-name", title: "在画布中定位", onclick: () => revealSection(section.id) },
            h("span", {}, section.title),
            h("span", { class: "muted" }, `${section.items.length} 条${section.full ? "，跨栏" : ""}`),
          ),
          button("", { iconName: "up", small: true, title: `上移 ${section.title}`, disabled: index === 0, onclick: () => move(index, -1) }),
          button("", { iconName: "down", small: true, title: `下移 ${section.title}`, disabled: index === sections.length - 1, onclick: () => move(index, 1) }),
          button("", {
            iconName: section.full ? "narrow" : "wide",
            small: true,
            title: section.full ? "改为一栏宽" : "改为跨栏全宽",
            onclick: () => updateSection(section.id, { span: section.full ? "normal" : "full" }),
          }),
          button("", { iconName: "edit", small: true, title: `编辑 ${section.title}`, onclick: () => editSection(section.id) }),
          button("", {
            iconName: "reset",
            small: true,
            disabled: section.custom,
            title: section.custom ? "自建板块没有默认设置" : `还原 ${section.title} 的默认设置`,
            onclick: () => askResetSection(section.id),
          }),
          button("", {
            iconName: section.custom ? "trash" : "eyeOff",
            small: true,
            disabled: section.id === MISC,
            title: section.custom ? `删除 ${section.title}` : `隐藏 ${section.title}`,
            onclick: () => (section.custom ? askRemoveSection(section.id) : hideSection(section)),
          }),
        ),
      ),
    );
    if (!sections.length) list.append(empty("还没有板块"));
  };
  draw();
  const node = h(
    "div",
    { class: "panel-body" },
    h(
      "div",
      { class: "panel-tools" },
      button("新建板块", { iconName: "plus", kind: "tonal", small: true, onclick: () => editSection() }),
      button("均衡各栏", { iconName: "magic", small: true, title: "保持顺序，重新分配到各栏，让高度接近", onclick: balanceColumns }),
    ),
    h("p", { class: "muted" }, "也可以直接在右侧画布上拖动卡片标题来移动。"),
    list,
  );
  return { node, refresh: draw };
}

// ---------- 外观 ----------

const PRESETS = [
  ["sky", "极简晴空"],
  ["paper", "柔和暖纸"],
  ["night", "暗夜磨砂"],
];

export function lookPanel(redraw) {
  const { theme } = state.layout;
  const set = (key) => (value) => setTheme(key, value);

  const presets = h(
    "div",
    { class: "presets" },
    PRESETS.map(([id, label]) =>
      h(
        "button",
        {
          type: "button",
          class: `preset ${id}${theme.preset === id ? " active" : ""}`,
          "aria-pressed": String(theme.preset === id),
          onclick: () => {
            setTheme("preset", id);
            redraw();
          },
        },
        h("span", { class: "preset-art" }, h("i", {}, headerArt(id)), h("b"), h("b"), h("b")),
        label,
      ),
    ),
  );

  return {
    node: h(
      "div",
      { class: "panel-body" },
      group("主题", presets),
      group(
        "布局",
        choice(
          "栏数",
          [[0, "自动"], ...[1, 2, 3, 4, 5, 6].map((count) => [count, `${count} 栏`])],
          theme.columns,
          (value) => {
            setColumns(value);
            redraw();
          },
        ),
        theme.columns ? slider("画布宽度", theme.width, 640, 2400, 20, " px", set("width")) : h("p", { class: "muted" }, "栏数自动时，画布宽度随栏数变化。"),
        slider("卡片间距", theme.gap, 8, 48, 2, " px", set("gap")),
        slider("圆角", theme.radius, 0, 36, 1, " px", set("radius")),
        choice("行距", [["compact", "紧凑"], ["normal", "标准"], ["loose", "宽松"]], theme.density, set("density")),
      ),
      group(
        "卡片",
        choice("色条", [["top", "顶部"], ["left", "左侧"], ["none", "不显示"]], theme.accent_bar, set("accent_bar")),
        choice("板块图标", [["line", "线条图标"], ["logo", "插件图标"], ["none", "不显示"]], theme.icon_style, set("icon_style")),
        check("指令数量", theme.show_count, set("show_count")),
        check("指令分隔线", theme.separators, set("separators")),
        slider("最多显示几个别名", theme.max_aliases, 0, 20, 1, " 个", set("max_aliases")),
        slider("说明最多几行", theme.desc_lines, 0, 6, 1, " 行", set("desc_lines")),
        textField("指令前面加上", theme.command_prefix, 8, set("command_prefix"), { placeholder: "例如 /，留空不加" }),
      ),
      group("字体", fontField(redraw), slider("字号", theme.font_scale, 70, 150, 5, "%", set("font_scale"))),
      group(
        "颜色",
        colorField("主题色", theme.primary_color, set("primary_color")),
        colorField("背景色", theme.background_color, set("background_color")),
        colorField("卡片色", theme.card_color, set("card_color")),
        colorField("文字色", theme.text_color, set("text_color")),
      ),
      group(
        "背景图",
        imageField("图片", theme.background_image, (id) => {
          setTheme("background_image", id);
          redraw();
        }),
        theme.background_image && choice("铺法", [["cover", "铺满裁切"], ["tile", "按宽度重复"]], theme.background_fit, set("background_fit")),
        theme.background_image && slider("遮罩", theme.background_mask, 0, 100, 5, "%", set("background_mask")),
        slider("卡片不透明度", theme.card_opacity, 20, 100, 5, "%", set("card_opacity")),
      ),
      group("页脚", textField("文字", theme.footer, 200, set("footer"), { multiline: true, placeholder: "留空不显示" })),
    ),
  };
}

function fontField(redraw) {
  const { theme } = state.layout;
  const list = [{ value: "", label: "默认字体（思源黑体）" }, ...state.fonts.map((font) => ({ value: font.id, label: font.title }))];
  if (theme.font && !state.fonts.some((font) => font.id === theme.font)) list.push({ value: theme.font, label: `${theme.font}（文件不存在）` });
  const chosen = state.fonts.find((font) => font.id === theme.font);
  const upload = button("上传字体", {
    iconName: "upload",
    small: true,
    kind: "tonal",
    onclick: async () => {
      const file = await pickFile(".ttf,.otf,.woff,.woff2");
      if (!file) return;
      await busy(upload, async () => {
        try {
          const result = await bridge.upload("fonts/upload", file);
          state.fonts = result.fonts;
          setTheme("font", result.id);
          toast("字体已上传并选用，记得保存");
        } catch (error) {
          toast(error.message, "error");
        }
      });
      redraw();
    },
  });
  const remove = button("删除这个字体", {
    small: true,
    kind: "text-danger",
    onclick: async () => {
      if (!(await confirm(`删除字体「${chosen.title}」？`, "文件会从服务器上删除。已保存的排版如果用了它，会改用默认字体。", "删除", true))) return;
      try {
        state.fonts = (await bridge.apiPost("fonts/remove", { id: chosen.id })).fonts;
        setTheme("font", "");
      } catch (error) {
        toast(error.message, "error");
      }
      redraw();
    },
  });
  return h(
    "div",
    { class: "field" },
    select(
      list,
      theme.font,
      (value) => {
        setTheme("font", value);
        redraw();
      },
      { label: "字体" },
    ),
    h("div", { class: "inline" }, upload, chosen && remove),
    h("span", { class: "muted" }, "支持 TTF、OTF、WOFF、WOFF2，最大 40 MB。字体里没有的字用默认字体补上。"),
  );
}

// ---------- 横幅 ----------

const BADGES = [
  ["plugins", "插件数量"],
  ["commands", "指令数量"],
  ["prefix", "指令前缀"],
  ["version", "AstrBot 版本"],
];

export function bannerPanel(redraw) {
  const { header } = state.layout;
  const set = (key) => (value) => setHeader(key, value);
  const setImage = (key) => (id) => {
    setHeader(key, id);
    redraw();
  };
  return {
    node: h(
      "div",
      { class: "panel-body" },
      group(
        "内容",
        check("显示横幅", header.show, set("show")),
        textField("标题", header.title, 60, set("title")),
        textField("副标题", header.subtitle, 200, set("subtitle"), { multiline: true }),
        choice("对齐", [["left", "靠左"], ["center", "居中"]], header.align, set("align")),
      ),
      group(
        "统计徽章",
        BADGES.map(([key, label]) =>
          check(label, header.badges.includes(key), (on) => {
            const next = BADGES.map(([name]) => name).filter((name) => (name === key ? on : state.layout.header.badges.includes(name)));
            setHeader("badges", next);
          }),
        ),
      ),
      group(
        "图片",
        imageField("头像或 Logo", header.logo, setImage("logo")),
        imageField("横幅背景图", header.image, setImage("image")),
        header.image && slider("图片上下位置", header.image_position, 0, 100, 5, "%", set("image_position")),
        header.image && slider("遮罩", header.mask, 0, 100, 5, "%", set("mask")),
      ),
      group(
        "颜色",
        colorField("渐变起始色", header.color_from, set("color_from")),
        colorField("渐变结束色", header.color_to, set("color_to")),
        colorField("文字颜色", header.text_color, set("text_color")),
      ),
    ),
  };
}
