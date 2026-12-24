// 帮助图画布：按合并后的板块生成 DOM 并做分栏排布。只用 textContent 写入文字，不拼接 HTML。

import { headerArt } from "./art.js";
import { ICONS } from "./icons.js";
import { resolve } from "./resolve.js";

const HEX = /^#[0-9a-f]{6}$/i;
export const PALETTE_SIZE = 8;

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const child of children) if (child) node.append(child);
  return node;
}

export function iconSvg(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [key, value] of Object.entries({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  }))
    svg.setAttribute(key, value);
  svg.innerHTML = ICONS[name] || ICONS.puzzle;
  return svg;
}

function sectionIcon(section, theme) {
  const tile = el("span", "hm-icon");
  const picture = (src) => {
    const image = el("img");
    image.src = src;
    image.alt = "";
    tile.classList.add("picture");
    tile.append(image);
  };
  if (section.icon === "none" || (!section.icon && theme.icon_style === "none")) return null;
  if (section.icon.startsWith("i:")) tile.append(iconSvg(section.icon.slice(2)));
  else if (section.icon && section.icon !== "logo") {
    tile.classList.add("emoji");
    tile.textContent = section.icon;
  } else if (section.logo && (section.icon === "logo" || theme.icon_style === "logo")) picture(section.logo);
  else tile.append(iconSvg(section.autoIcon));
  return tile;
}

function commandItem(item, theme) {
  const node = el("li", "hm-item");
  node.dataset.ref = item.ref;
  const line = el("div", "hm-line");
  const name = el("span", "hm-name");
  name.textContent = theme.command_prefix + item.name;
  line.append(name);
  if (item.admin) {
    const badge = el("span", "hm-admin");
    badge.textContent = "管理";
    line.append(badge);
  }
  const limit = theme.max_aliases;
  const hasDesc = Boolean(item.desc && theme.desc_lines);
  // 只有一个名称的指令不用独占一行，可以并排
  if (!hasDesc && !item.admin && !(limit && item.aliases.length) && !theme.separators) node.classList.add("bare");
  for (const alias of item.aliases.slice(0, limit)) {
    const tag = el("span", "hm-alias");
    tag.textContent = alias;
    line.append(tag);
  }
  if (limit && item.aliases.length > limit) {
    const more = el("span", "hm-alias more");
    more.textContent = `+${item.aliases.length - limit}`;
    line.append(more);
  }
  node.append(line);
  if (hasDesc) {
    const desc = el("p", "hm-desc");
    desc.textContent = item.desc;
    node.append(desc);
  }
  return node;
}

function card(section, theme) {
  const node = el("section", `hm-card${section.full ? " full" : ""}`);
  node.dataset.id = section.id;
  node.hmColumn = section.column;
  if (typeof section.color === "number")
    node.style.setProperty("--c", `var(--c${(((section.color % PALETTE_SIZE) + PALETTE_SIZE) % PALETTE_SIZE) + 1})`);
  else if (HEX.test(section.color)) node.style.setProperty("--c", section.color);
  const title = el("h2");
  title.textContent = section.title;
  const titles = el("div", "hm-titles", title);
  if (section.subtitle) {
    const subtitle = el("p");
    subtitle.textContent = section.subtitle;
    titles.append(subtitle);
  }
  const head = el("div", "hm-card-head", sectionIcon(section, theme), titles);
  if (theme.show_count) {
    const count = el("span", "hm-count");
    count.textContent = section.items.length;
    head.append(count);
  }
  const list = el("ul", "hm-list");
  for (const item of section.items) list.append(commandItem(item, theme));
  if (list.children.length && [...list.children].every((item) => item.classList.contains("bare"))) list.classList.add("cloud");
  node.append(head, list);
  return node;
}

const BADGES = {
  plugins: (ctx) => [`${ctx.stats.plugins}`, "个插件"],
  commands: (ctx) => [`${ctx.stats.commands}`, "条指令"],
  prefix: (ctx) => (ctx.prefix ? [ctx.prefix, "指令前缀"] : null),
  version: (ctx) => (ctx.version ? [ctx.version, "AstrBot"] : null),
};

/** 浅色返回 true，用来决定横幅上的字用深色还是白色。 */
function isLight(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 165;
}

function headerNode(header, ctx, assets) {
  if (!header.show) return null;
  const { theme } = ctx.layout;
  const node = el("header", `hm-header ${header.align}`);
  const tone = header.color_from || theme.primary_color;
  if (tone) node.style.setProperty("--h-text", isLight(tone) ? "#2b2420" : "#ffffff");
  if (header.color_from) node.style.setProperty("--h1", header.color_from);
  if (header.color_to) node.style.setProperty("--h2", header.color_to);
  if (header.text_color) node.style.setProperty("--h-text", header.text_color);
  if (assets[header.image]) {
    const picture = el("div", "hm-header-image");
    picture.style.backgroundImage = `url("${assets[header.image]}")`;
    picture.style.backgroundPosition = `center ${header.image_position}%`;
    const mask = el("div", "hm-header-mask");
    mask.style.opacity = header.mask / 100;
    node.classList.add("has-image");
    node.append(picture, mask);
  } else node.append(el("div", "hm-header-art", headerArt(theme.preset)));
  const copy = el("div", "hm-header-copy");
  if (header.title) {
    const title = el("h1");
    title.textContent = header.title;
    copy.append(title);
  }
  if (header.subtitle) {
    const subtitle = el("p");
    subtitle.textContent = header.subtitle;
    copy.append(subtitle);
  }
  const main = el("div", "hm-header-main");
  if (assets[header.logo]) {
    const logo = el("img", "hm-logo");
    logo.src = assets[header.logo];
    logo.alt = "";
    main.append(logo);
  }
  main.append(copy);
  node.append(main);
  // 统计放在文字下面，右侧留给插画
  const badges = header.badges.map((key) => BADGES[key]?.(ctx)).filter(Boolean);
  if (badges.length) {
    const row = el("div", "hm-badges");
    for (const [value, label] of badges) {
      const strong = el("b");
      strong.textContent = value;
      const text = el("span");
      text.textContent = label;
      row.append(el("div", "hm-badge", strong, text));
    }
    copy.append(row);
  }
  return node;
}

/** 按顺序把卡片放进各栏：指定了栏的放指定栏，没指定的放当前最矮的一栏；跨栏卡片另起一段。 */
export function arrange(root) {
  const body = root.querySelector(".hm-body");
  const columns = Number(root.dataset.columns);
  let band = null;
  const cards = root.hmCards;
  body.replaceChildren();
  for (const node of cards) {
    if (node.classList.contains("full")) {
      band = null;
      body.append(el("div", "hm-band full", node));
      continue;
    }
    if (!band) {
      band = el("div", "hm-band");
      for (let index = 0; index < columns; index += 1) {
        const column = el("div", "hm-column");
        column.dataset.column = index;
        band.append(column);
      }
      body.append(band);
    }
    const cols = [...band.children];
    let index = node.hmColumn;
    if (index === null || index >= columns) {
      const heights = cols.map((column) => [...column.children].reduce((sum, child) => sum + child.offsetHeight + 1, 0));
      index = heights.indexOf(Math.min(...heights));
    }
    cols[index].append(node);
  }
  level(root);
}

/** 同一段内各栏只差一点时补齐底边，看起来更整齐；差得多就保持原样，不留大块空白。 */
export function level(root) {
  const limit = 110;
  for (const item of root.querySelectorAll(".hm-band:not(.full)")) {
    item.classList.remove("level");
    const bottoms = [...item.children].map((column) => column.lastElementChild?.getBoundingClientRect().bottom ?? null);
    const known = bottoms.filter((value) => value !== null);
    const scale = item.getBoundingClientRect().width / item.offsetWidth || 1;
    const edge = Math.max(...known);
    [...item.children].forEach((column, index) =>
      column.classList.toggle("level", bottoms[index] !== null && (edge - bottoms[index]) / scale <= limit),
    );
  }
}

/**
 * 生成画布节点。payload: {scan, layout, assets, prefix, version}
 * 放进文档后要调用 arrange()，字体加载完再调用一次。
 */
export function createCanvas(payload, options = {}) {
  const { layout, assets = {} } = payload;
  const { theme, header } = layout;
  const resolved = resolve(payload, options);
  const root = el("div", "hm");
  root.dataset.theme = theme.preset;
  root.dataset.bar = theme.accent_bar;
  root.dataset.density = theme.density;
  root.dataset.columns = resolved.columns;
  if (theme.separators) root.classList.add("separators");
  const vars = {
    "--w": `${resolved.width}px`,
    // 画布越宽横幅越高、标题越大，比例才协调
    "--hs": Math.max(1, Math.min(1.7, resolved.width / 1240)).toFixed(3),
    "--cols": resolved.columns,
    "--gap": `${theme.gap}px`,
    "--radius": `${theme.radius}px`,
    "--fs": theme.font_scale / 100,
    "--desc-lines": theme.desc_lines,
    "--bg": theme.background_color,
    "--card-solid": theme.card_color,
    "--text": theme.text_color,
    "--card-alpha": `${theme.card_opacity}%`,
  };
  for (const [key, value] of Object.entries(vars)) if (value !== "") root.style.setProperty(key, value);
  if (theme.primary_color) {
    // 指定主题色后全部板块统一用它
    for (let index = 1; index <= PALETTE_SIZE; index += 1) root.style.setProperty(`--c${index}`, theme.primary_color);
    root.style.setProperty("--h1", theme.primary_color);
    root.style.setProperty("--h2", `color-mix(in srgb, ${theme.primary_color} 72%, #fff)`);
    root.classList.add("tinted");
  }
  if (theme.font) root.classList.add("custom-font");
  if (theme.background_color) root.classList.add("flat-bg");

  const backdrop = el("div", "hm-backdrop");
  if (assets[theme.background_image]) {
    const picture = el("div", `hm-backdrop-image ${theme.background_fit}`);
    picture.style.backgroundImage = `url("${assets[theme.background_image]}")`;
    const mask = el("div", "hm-backdrop-mask");
    mask.style.opacity = theme.background_mask / 100;
    backdrop.append(picture, mask);
  }
  const ctx = { ...payload, stats: resolved.stats };
  root.append(backdrop);
  const top = headerNode(header, ctx, assets);
  if (top) root.append(top);
  root.append(el("main", "hm-body"));
  if (theme.footer) {
    const footer = el("footer", "hm-footer");
    footer.textContent = theme.footer;
    root.append(footer);
  }
  root.hmCards = resolved.sections.map((section) => card(section, theme));
  return { root, resolved };
}

export const CUSTOM_FONT = "HM Custom";
let loadedFont = { key: "", face: null };
let fontTurn = 0;

/** 加载用户上传的字体；source 为地址或 ArrayBuffer。加载失败时回到默认字体。 */
export async function useFont(key, source) {
  fontTurn += 1;
  const turn = fontTurn;
  if (loadedFont.key === key) return true;
  if (loadedFont.face) document.fonts.delete(loadedFont.face);
  loadedFont = { key: "", face: null };
  if (!key) return true;
  const face = new FontFace(CUSTOM_FONT, typeof source === "string" ? `url("${source}")` : source);
  try {
    await face.load();
  } catch {
    return turn !== fontTurn;
  }
  if (turn !== fontTurn) return true; // 加载期间又换了别的字体
  document.fonts.add(face);
  loadedFont = { key, face };
  return true;
}
