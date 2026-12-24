// 自动排版：直接跑 store.js 和 packing.js，由 test_editor.py 调用，默认排版从标准输入传进来

import { readFileSync } from "node:fs";

const S = await import(process.argv[2]);
const { bestPlan, pack } = await import(new URL("./packing.js", process.argv[2]));
const defaults = JSON.parse(readFileSync(0, "utf8"));
const assert = (ok, msg) => {
  if (!ok) {
    console.error("FAIL", msg);
    process.exitCode = 1;
  }
};
const J = JSON.stringify;
const clone = (value) => JSON.parse(J(value));

// ---------- 分栏算法 ----------

let seed = 1;
const random = (limit) => (seed = (seed * 48271) % 2147483647) % limit;
const tallest = (heights, place, columns, gap) => {
  const loads = Array(columns).fill(0);
  heights.forEach((height, index) => (loads[place[index]] += height + gap));
  return Math.max(...loads);
};
for (let round = 0; round < 60; round += 1) {
  const columns = 2 + random(2);
  const heights = Array.from({ length: 3 + random(6) }, () => 80 + random(900));
  const place = pack(heights, columns, 20);
  let best = Infinity;
  for (let code = 0; code < columns ** heights.length; code += 1)
    best = Math.min(best, tallest(heights, heights.map((_, i) => Math.floor(code / columns ** i) % columns), columns, 20));
  assert(tallest(heights, place, columns, 20) <= best * 1.01, `pack near optimal: ${heights} / ${columns}`);
  assert(place[0] === 0 && J(place) === J(pack(heights, columns, 20)), "pack is stable and starts from the left");
}
assert(pack([], 3, 20).length === 0 && J(pack([5, 6], 1, 20)) === "[0,0]", "pack edges");

const cardOf = (id, count, columns) => ({ id, count, normal: 60 + count * 40, full: 60 + Math.ceil(count / columns) * 40 });
const giant = bestPlan([cardOf("a", 5, 3), cardOf("big", 60, 3), cardOf("b", 5, 3), cardOf("c", 6, 3)], 3, 20, true);
assert(giant.order[0] === "big" && giant.wide.has("big") && giant.wide.size === 1, "a giant card spans all columns and goes first");
const even = bestPlan(["a", "b", "c", "d", "e", "f"].map((id) => cardOf(id, 10, 3)), 3, 20, true);
assert(!even.wide.size && even.columnOf === null, "even cards stay automatic");
for (const counts of [[5], [7, 32], [32, 30], [32, 5, 5, 5], [77, 44, 10, 2, 1]]) {
  const plan = bestPlan(counts.map((count, i) => cardOf(`n${i}`, count, 3)), 3, 20, true);
  const left = counts.length - plan.wide.size;
  assert(!left || left >= 3, `no empty column: ${counts}`);
}

// 高度差不多但底部参差时，要用算出来的分栏
for (let round = 0; round < 60; round += 1) {
  const cards = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, count: 5, normal: 100 + random(700), full: 100 })).sort((a, b) => b.normal - a.normal);
  const plan = bestPlan(cards, 4, 20, true);
  const spread = (place) => {
    const loads = Array(4).fill(0);
    cards.forEach((card, index) => (loads[place(card, index, loads)] += card.normal + 20));
    return Math.max(...loads) - Math.min(...loads);
  };
  const natural = spread((card, index, loads) => loads.indexOf(Math.min(...loads)));
  const packed = pack(cards.map((card) => card.normal), 4, 20);
  if (!plan.columnOf) assert(natural <= Math.max(110, spread((card, index) => packed[index])) + 4, `even bottoms: ${natural}`);
}

// ---------- 勾选 ----------

const cmd = (p, i, admin = false) => ({ ref: `${p}/c${i}`, name: `${p}${i}`, aliases: [], desc: "d", admin });
const plugin = (name, n, admins = 0) => ({
  name,
  title: name.toUpperCase(),
  logo: "",
  commands: Array.from({ length: n }, (_, i) => cmd(name, i, i < admins)),
});
S.state.scan = { plugins: [plugin("a", 9), plugin("b", 14), plugin("c", 4), plugin("d", 7), plugin("e", 11), plugin("f", 3), plugin("g", 6, 2)] };
S.state.defaults = defaults;
const measure = (layout) => {
  const copy = { ...layout, sections: layout.sections.map((section) => ({ ...section })) };
  const keep = S.state.layout;
  S.state.layout = copy;
  const { sections, columns } = S.current();
  S.state.layout = keep;
  return new Map(sections.map(({ id, items }) => [id, cardOf(id, items.length, columns)]));
};
const ids = () => S.current().sections.map((section) => section.id);
const refs = (id) => S.current().sections.find((section) => section.id === id)?.items.map((item) => item.ref);
const saved = (id) => S.state.layout.sections.find((section) => section.id === id);
const tidy = (...picks) => S.tidy(new Set(picks), measure);
const paint = () => {
  // 代替预览：没指定栏的依次放进最矮的一栏
  const { sections, columns } = S.current();
  const loads = Array(columns).fill(0);
  const place = new Map();
  for (const section of sections) {
    if (section.full) continue;
    const column = section.column ?? loads.indexOf(Math.min(...loads));
    loads[column] += 61 + section.items.length * 40;
    place.set(section.id, column);
  }
  S.setColumnsOf(place);
};
const ALL = ["order", "columns", "grouping", "commandOrder", "customSections", "style", "texts", "visibility", "customCommands", "look", "banner"];

S.load(clone(defaults));
paint();
assert(!tidy("order") && J(S.state.layout) === J(defaults), "automatic layout is already in order");

/** 每一项都改乱。 */
let custom;
function mess() {
  S.load(clone(defaults));
  paint();
  S.moveSection("plugin:f", ["plugin:f", "plugin:c", "plugin:b", "plugin:e", "plugin:a", "plugin:d", "plugin:g"], 0);
  paint();
  custom = S.addSection({ title: "常用", color: 3 });
  S.moveCommand("a/c0", custom);
  S.moveCommand("a/c1", "plugin:c", "c/c0");
  S.moveCommand("b/c5", "plugin:b", "b/c0");
  S.addCommand({ name: "my", aliases: [], desc: "" }, custom);
  S.updateSection("plugin:d", { title: "改名", icon: "fish", color: "#ff0000", span: "full" });
  S.updateCommand("e/c0", { name: "新名", aliases: [], desc: "d" });
  S.setVisible("e/c1", false);
  S.setPluginVisible("f", false);
  S.setTheme("show_admin", true);
  S.setTheme("gap", 40);
  S.setHeader("title", "标题");
  paint();
  return clone(S.state.layout);
}

// 每次只勾一项：勾选的变成默认，其他的不变
const parts = {
  texts: (x) => x.command_overrides,
  visibility: (x) => [x.hidden_commands, x.shown_commands, x.hidden_plugins, x.theme.show_admin],
  look: (x) => ({ ...x.theme, columns: 0, width: 0, show_admin: 0 }),
  banner: (x) => x.header,
  customCommands: (x) => x.custom_commands.map(({ name }) => name),
  style: (x) => x.sections.filter(({ id }) => id !== custom).map(({ id, title, icon, color }) => [id, title, icon, color]).sort(),
  order: (x) => x.sections.map(({ id }) => id).filter((id) => id !== custom),
  columns: (x) => [x.theme.columns, x.theme.width, x.sections.filter(({ id }) => id !== custom).map(({ id, column, span }) => [id, column, span]).sort()],
  customSections: (x) => x.sections.some(({ id }) => id === custom),
};
for (const pick of ALL) {
  const before = mess();
  assert(tidy(pick), `${pick} changes something`);
  for (const [name, read] of Object.entries(parts)) {
    const kept = J(read(S.state.layout)) === J(read(before));
    assert(kept === (name !== pick), `${pick} ${name === pick ? "resets" : "keeps"} ${name}`);
  }
  for (const name of ["texts", "visibility", "look", "banner", "customCommands"])
    if (name === pick) assert(J(parts[name](S.state.layout)) === J(parts[name](defaults)), `${pick} is default`);
  paint();
  assert(!tidy(pick), `${pick} twice changes nothing`);
  S.undo();
  assert(J(S.state.layout) === J(before), `${pick} can be undone`);
}

mess();
tidy("grouping");
assert(!refs("plugin:c").includes("a/c1") && refs("plugin:a").includes("a/c1"), "grouping returns commands");
assert(refs(custom).includes("a/c0"), "grouping leaves custom sections alone");
mess();
tidy("commandOrder");
assert(refs("plugin:b")[0] === "b/c0" && J(refs("plugin:c")) === J(["c/c0", "c/c1", "c/c2", "c/c3", "a/c1"]), "command order: " + refs("plugin:c"));
mess();
tidy("customSections");
assert(refs("plugin:a").includes("a/c0") && refs("misc")?.length === 1, "custom section removed, its commands go home");

// 只排顺序：每个板块留在原来的栏，跨栏的在最前面
mess();
const columnsBefore = new Map(S.state.layout.sections.map(({ id, column }) => [id, column]));
tidy("order");
assert(ids()[0] === "plugin:d", "spanning card first: " + ids());
assert(S.state.layout.sections.every(({ id, column }) => column === columnsBefore.get(id) || columnsBefore.get(id) === null), "columns kept");
assert(ids().indexOf("plugin:b") < ids().indexOf("plugin:c"), "bigger first");

// 只分栏：顺序不变
mess();
const orderBefore = ids();
tidy("columns");
assert(J(ids()) === J(orderBefore) && saved("plugin:d").span !== "full", "order kept, needless span removed");

// 全选等于恢复默认，之后继续跟着插件自动变化
mess();
tidy(...ALL);
const plain = clone(S.state.layout);
assert(J({ ...plain, sections: [], theme: 0 }) === J({ ...defaults, sections: [], theme: 0 }), "everything else is default");
assert(plain.sections.every(({ title, commands, color }) => !title && !commands.length && color === null), "sections are plain");
paint();
assert(!tidy(...ALL), "all twice changes nothing");

// 没有任何指令时不出错
S.state.scan = { plugins: [] };
S.load(clone(defaults));
assert(!tidy(...ALL), "empty scan");
