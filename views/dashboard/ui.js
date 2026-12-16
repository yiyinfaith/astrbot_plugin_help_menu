// 通用组件：元素创建、图标、按钮、下拉框、开关、标签输入、提示条和对话框

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "html") el.innerHTML = value;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key in el && key !== "list" && typeof value !== "string") el[key] = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

// 界面图标：取自 Lucide（ISC 许可）
const PATHS = {
  commands: '<path d="M12 19h8"/><path d="m4 17 6-6-6-6"/>',
  sections: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  look: '<path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z"/><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/>',
  banner: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13"/>',
  upload: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M12 12v6"/><path d="m15 15-3-3-3 3"/>',
  download: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.8 10.8 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
  save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  grip: '<circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/>',
  edit: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  trash: '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  wide: '<path d="M12 10V8"/><path d="M12 16v-2"/><path d="M12 22v-2"/><path d="M12 4V2"/><path d="m19 15 3-3-3-3"/><path d="M22 12h-6"/><path d="m5 15-3-3 3-3"/><path d="M8 12H2"/>',
  narrow: '<path d="M12 10V8"/><path d="M12 16v-2"/><path d="M12 22v-2"/><path d="M12 4V2"/><path d="M16 12h6"/><path d="m19 15-3-3 3-3"/><path d="M2 12h6"/><path d="m5 15 3-3-3-3"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  picture: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  magic: '<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>',
  up: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  down: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  fit: '<path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/>',
  lock: '<circle cx="12" cy="16" r="1"/><rect x="3" y="10" width="18" height="12" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
};

export function icon(name, size = 18) {
  const span = h("span", { class: "icon", "aria-hidden": "true" });
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`;
  return span;
}

export function button(label, { kind = "text", iconName, onclick, title, small, disabled } = {}) {
  return h(
    "button",
    {
      type: "button",
      class: `btn ${kind}${small ? " small" : ""}${label ? "" : " icon-only"}`,
      title,
      "aria-label": label ? undefined : title,
      disabled,
      onclick,
    },
    iconName && icon(iconName, small ? 16 : 18),
    label && h("span", {}, label),
  );
}

/** 执行异步操作期间禁用按钮并显示进度，避免重复提交。 */
export async function busy(btn, task) {
  if (btn.classList.contains("busy")) return undefined;
  btn.classList.add("busy");
  btn.disabled = true;
  try {
    return await task();
  } finally {
    btn.classList.remove("busy");
    btn.disabled = false;
  }
}

// ---------- 提示条 ----------

let snackTimer = 0;

export function toast(message, kind = "success") {
  const bar = document.getElementById("snackbar");
  bar.className = `snackbar show ${kind}`;
  bar.setAttribute("role", kind === "error" ? "alert" : "status");
  bar.replaceChildren(
    h("span", { class: "snackbar-text" }, message),
    h(
      "button",
      { type: "button", "aria-label": "关闭提示", onclick: () => bar.classList.remove("show") },
      icon("close", 16),
    ),
  );
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => bar.classList.remove("show"), kind === "error" ? 6000 : 3000);
}

// ---------- 对话框 ----------

export function dialog({ title, body, actions, width = 440 }) {
  return new Promise((resolve) => {
    const before = document.activeElement;
    const finish = (value) => {
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
      resolve(value);
    };
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        finish(null);
      } else if (event.key === "Tab") {
        // 焦点留在对话框里
        const items = [...box.querySelectorAll("button, input, textarea")].filter((x) => !x.disabled);
        const edge = event.shiftKey ? items[0] : items.at(-1);
        if (document.activeElement === edge || !box.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? items.at(-1) : items[0])?.focus();
        }
      }
    };
    const box = h(
      "div",
      { class: "dialog", role: "dialog", "aria-modal": "true", "aria-label": title, style: `max-width:${width}px` },
      h("h3", {}, title),
      h("div", { class: "dialog-body" }, body),
      h(
        "div",
        { class: "dialog-actions" },
        actions.map(({ label, value, kind }) =>
          h(
            "button",
            {
              type: "button",
              class: `btn pill ${kind || "text"}`,
              onclick: () => finish(typeof value === "function" ? value() : value),
            },
            label,
          ),
        ),
      ),
    );
    const overlay = h("div", { class: "overlay", onmousedown: (e) => e.target === overlay && finish(null) }, box);
    document.body.append(overlay);
    document.addEventListener("keydown", onKey, true);
    (box.querySelector("input") || box.querySelector(".dialog-actions .btn:last-child"))?.focus();
  });
}

export function confirm(title, text, label = "确定", danger = false) {
  return dialog({
    title,
    body: h("p", {}, text),
    actions: [
      { label: "取消", value: false },
      { label, value: true, kind: danger ? "danger" : "primary" },
    ],
  });
}

// ---------- 表单控件 ----------

export function toggle(checked, onchange, label) {
  const input = h("input", {
    type: "checkbox",
    role: "switch",
    "aria-label": label,
    onchange: () => onchange(input.checked),
  });
  input.checked = checked;
  return h("label", { class: "switch" }, input, h("span", { class: "track" }));
}

let openMenu = null;

function closeMenu() {
  openMenu?.();
  openMenu = null;
}
document.addEventListener("click", closeMenu);
window.addEventListener("resize", closeMenu);

/** 自绘下拉框：原生 select 隐藏保留，作为数据源。options: [{value, label}] */
export function select(options, value, onchange, { label, small, width } = {}) {
  const native = h(
    "select",
    { class: "sr-only", tabIndex: -1, "aria-hidden": "true" },
    options.map((o) => h("option", { value: String(o.value) }, o.label)),
  );
  native.value = String(value);
  const text = h("span", { class: "select-text" });
  const trigger = h(
    "button",
    { type: "button", class: "select-trigger", "aria-haspopup": "listbox", "aria-expanded": "false", "aria-label": label },
    text,
    icon("chevron", 16),
  );
  const root = h(
    "div",
    { class: `select${small ? " small" : ""}`, style: width ? `width:${width}px` : undefined },
    native,
    trigger,
  );
  const sync = () => {
    text.textContent = options[native.selectedIndex]?.label ?? "";
  };
  sync();

  const open = () => {
    closeMenu();
    let focused = Math.max(0, native.selectedIndex);
    const items = options.map((option, index) =>
      h(
        "button",
        {
          type: "button",
          role: "option",
          tabIndex: -1,
          class: index === native.selectedIndex ? "selected" : "",
          "aria-selected": String(index === native.selectedIndex),
          onmouseenter: () => mark(index),
          onclick: (event) => {
            event.stopPropagation();
            pick(index);
          },
        },
        option.label,
      ),
    );
    const menu = h("div", { class: "select-menu", role: "listbox" }, items);
    const mark = (index) => {
      items[focused]?.classList.remove("focused");
      focused = (index + items.length) % items.length;
      items[focused].classList.add("focused");
    };
    const pick = (index) => {
      closeMenu();
      trigger.focus();
      if (index === native.selectedIndex) return;
      native.selectedIndex = index;
      sync();
      onchange(options[index].value);
    };
    // 菜单挂在 body 上，避免被卡片的滚动区域裁掉
    const rect = trigger.getBoundingClientRect();
    menu.style.minWidth = `${rect.width}px`;
    menu.style.visibility = "hidden";
    document.body.append(menu);
    const below = window.innerHeight - rect.bottom;
    const height = Math.min(menu.offsetHeight, 300);
    menu.style.top = `${below < height + 12 && rect.top > below ? rect.top - height - 4 : rect.bottom + 4}px`;
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.visibility = "";
    mark(focused);
    items[focused].scrollIntoView({ block: "nearest" });
    trigger.setAttribute("aria-expanded", "true");
    root.classList.add("open");
    const onKey = (event) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step) {
        event.preventDefault();
        mark(focused + step);
        items[focused].scrollIntoView({ block: "nearest" });
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        pick(focused);
      } else if (event.key === "Escape" || event.key === "Tab") closeMenu();
    };
    // 菜单是固定定位，触发按钮被滚走时就收起来
    const onScroll = () => Math.abs(trigger.getBoundingClientRect().top - rect.top) > 2 && closeMenu();
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("scroll", onScroll, true);
    openMenu = () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("scroll", onScroll, true);
      menu.remove();
      root.classList.remove("open");
      trigger.setAttribute("aria-expanded", "false");
    };
  };
  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    if (root.classList.contains("open")) closeMenu();
    else open();
  });
  return root;
}

export function number(value, onchange, { min = 0, max, step = 1, label, suffix, width = 110 } = {}) {
  const input = h("input", { type: "number", class: "input", min: String(min), step: String(step), "aria-label": label });
  if (max !== undefined) input.max = String(max);
  input.value = String(value);
  input.addEventListener("input", () => {
    const parsed = Number(input.value);
    const valid = input.value !== "" && Number.isFinite(parsed) && parsed >= min && (max === undefined || parsed <= max);
    input.classList.toggle("invalid", !valid);
    // 空值或越界也要交出去，由保存时统一提示，不能悄悄沿用旧值
    onchange(valid ? parsed : null);
  });
  return h("span", { class: "with-suffix", style: `--w:${width}px` }, input, suffix && h("span", { class: "suffix" }, suffix));
}

const TAG_LIMIT = 200;

/** 标签输入：回车、空格或逗号分隔，粘贴多个会自动拆开。 */
export function tags(values, onchange, { label, placeholder, describe } = {}) {
  let list = [...values];
  let expanded = false;
  const box = h("div", { class: "tags", onclick: (e) => e.target === box && input.focus() });
  const input = h("input", { type: "text", "aria-label": label, placeholder });
  const merged = () => [...new Set([...list, ...input.value.split(/[\s,，]+/).filter(Boolean)])];
  const commit = () => {
    const typed = input.value;
    list = merged();
    input.value = "";
    if (!typed.trim()) return;
    draw();
    onchange([...list]);
  };
  const draw = () => {
    const shown = expanded ? list : list.slice(0, TAG_LIMIT);
    const focused = document.activeElement === input;
    box.replaceChildren(
      ...shown.map((word) =>
        h(
          "span",
          { class: "tag", title: describe?.(word) || word },
          h("span", {}, word),
          h(
            "button",
            {
              type: "button",
              "aria-label": `移除 ${word}`,
              onclick: () => {
                list = list.filter((x) => x !== word);
                draw();
                onchange([...list]);
              },
            },
            icon("close", 12),
          ),
        ),
      ),
      ...(shown.length < list.length
        ? [
            h(
              "button",
              {
                type: "button",
                class: "tag more",
                onclick: () => {
                  expanded = true;
                  draw();
                },
              },
              `还有 ${list.length - shown.length} 个`,
            ),
          ]
        : []),
      input,
    );
    if (focused) input.focus();
  };
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter" || event.key === "," || event.key === "，" || event.key === " ") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && !input.value && list.length) {
      list = list.slice(0, -1);
      draw();
      onchange([...list]);
    }
  });
  // 没按回车也算数，直接点保存不会丢
  input.addEventListener("input", (event) => !event.isComposing && onchange(merged()));
  input.addEventListener("compositionend", () => onchange(merged()));
  input.addEventListener("paste", () => setTimeout(commit));
  input.addEventListener("blur", commit);
  draw();
  return box;
}

/** 配置行：左侧标题和说明，右侧控件；stack 为上下排列。 */
export function row(title, hint, control, { stack } = {}) {
  return h(
    "div",
    { class: `config-row${stack ? " stack" : ""}` },
    h("div", { class: "config-copy" }, h("div", { class: "config-title" }, title), hint && h("div", { class: "config-hint" }, hint)),
    h("div", { class: "config-control" }, control),
  );
}

export function empty(text, extra) {
  return h("div", { class: "empty" }, icon("info", 28), h("p", {}, text), extra);
}
