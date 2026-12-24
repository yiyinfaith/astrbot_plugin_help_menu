// 编辑器的「还原板块默认设置」：直接跑 store.js，由 test_editor.py 调用，默认排版从标准输入传进来

import { readFileSync } from "node:fs";

const S = await import(process.argv[2]);
const defaults = JSON.parse(readFileSync(0, "utf8"));
const assert = (ok, msg) => {
  if (!ok) {
    console.error("FAIL", msg);
    process.exitCode = 1;
  }
};
const cmd = (p, i, admin = false) => ({ ref: `${p}:c${i}`, name: `${p}${i}`, aliases: [], desc: "d", admin });
const plugin = (name, n, admin = false) => ({ name, title: name.toUpperCase(), logo: "", commands: Array.from({ length: n }, (_, i) => cmd(name, i, admin)) });
S.state.scan = { plugins: [plugin("a", 6), plugin("b", 5), plugin("c", 4), plugin("adm", 3, true)] };
S.state.defaults = defaults;
const fresh = () => { S.load(JSON.parse(JSON.stringify(defaults))); S.state.columnsOf = new Map(); };
const J = (x) => JSON.stringify(x);
const ids = () => S.current().sections.map((s) => s.id);
const refs = (id) => S.current().sections.find((s) => s.id === id)?.items.map((i) => i.ref);

// 1. 自动排版下改乱 a 再还原
fresh();
assert(["plugin:a", "plugin:b", "plugin:c"].every(S.isDefaultSection), "untouched sections are default");
S.updateSection("plugin:a", { title: "X", subtitle: "s", icon: "fish", color: "#ff0000", span: "full" });
S.updateCommand("a:c1", { name: "zz", aliases: ["q"], desc: "d" });
S.setVisible("a:c2", false);
S.moveCommand("b:c0", "plugin:a", "a:c0");
S.moveCommand("a:c3", "plugin:b");
S.moveCommand("a:c5", "plugin:a", "a:c0");
const cid = S.addCommand({ name: "my", aliases: [], desc: "" }, "plugin:a");
assert(!S.isDefaultSection("plugin:a"), "dirty a not default");
S.resetSection("plugin:a");
const a = S.current().sections.find((s) => s.id === "plugin:a");
assert(a.title === "A" && !a.subtitle && !a.icon && typeof a.color === "number", "a look reset");
assert(J(refs("plugin:a")) === J(["a:c0", "a:c1", "a:c2", "a:c3", "a:c4", "a:c5"]), "a commands back in order: " + refs("plugin:a"));
assert(refs("plugin:b").includes("b:c0") && !refs("plugin:b").includes("a:c3"), "b got its command back, lost a's");
assert(refs("misc")?.includes(cid), "custom command moved to misc");
assert(!S.state.layout.command_overrides["a:c1"] && !S.state.layout.hidden_commands.includes("a:c2"), "overrides and hidden cleared");
assert(S.isDefaultSection("plugin:a"), "a default after reset");
S.undo();
assert(!S.isDefaultSection("plugin:a") && refs("plugin:a").includes("b:c0"), "undo restores");

// 2. 固定排版后，没动过的板块仍算默认；还原后位置不变
fresh();
S.state.columnsOf = new Map([["plugin:a", 0], ["plugin:b", 1], ["plugin:c", 1], ["plugin:adm", 0], ["misc", 0]]);
S.moveSection("plugin:c", ["plugin:c", "plugin:a", "plugin:b"], 1);
assert(S.state.layout.sections.length > 0, "layout pinned");
assert(["plugin:a", "plugin:b", "plugin:c"].every(S.isDefaultSection), "pinned untouched still default");
S.updateSection("plugin:c", { title: "C2", color: 5, span: "full" });
S.resetSection("plugin:c");
const c = S.state.layout.sections.find((s) => s.id === "plugin:c");
assert(ids()[0] === "plugin:c" && c.span === "normal" && !c.title, "pinned position kept, span back: " + J(c));
assert(S.isDefaultSection("plugin:c"), "c default after reset in pinned layout");

// 3. 全是管理员指令的插件：还原后不消失
fresh();
S.setPluginVisible("adm", true);
assert(refs("plugin:adm")?.length === 3, "adm shown");
S.updateCommand("adm:c0", { name: "x", aliases: [], desc: "d" });
S.resetSection("plugin:adm");
assert(refs("plugin:adm")?.length === 3 && !S.state.layout.command_overrides["adm:c0"], "adm still visible after reset");

// 4. 未分类
fresh();
const m1 = S.addCommand({ name: "m1", aliases: [], desc: "" }, "misc");
const m2 = S.addCommand({ name: "m2", aliases: [], desc: "" }, "misc");
S.setVisible(m1, false);
S.moveCommand(m2, "misc", m1);
S.moveCommand("c:c0", "misc");
S.updateSection("misc", { title: "其他" });
S.resetSection("misc");
assert(J(refs("misc")) === J([m1, m2]) && refs("plugin:c").includes("c:c0"), "misc reset: " + refs("misc"));
assert(S.current().sections.find((s) => s.id === "misc").title === "未分类", "misc title");

// 5. 固定排版：还原的板块颜色和自动排版时一样，不和别的板块撞色
fresh();
S.state.columnsOf = new Map([["plugin:a", 0], ["plugin:b", 1], ["plugin:c", 1]]);
S.moveSection("plugin:c", ["plugin:c", "plugin:a", "plugin:b"], 1);
S.updateSection("plugin:c", { color: 7 });
S.resetSection("plugin:c");
const colors = S.current().sections.map((s) => s.color);
assert(J(colors) === J([2, 0, 1]), "colors kept distinct: " + J(colors));
S.updateSection("plugin:c", { title: "x" });
S.resetSection("plugin:c");
assert(S.state.layout.sections.find((s) => s.id === "plugin:c").column === 1, "column kept");

// 6. 栏数自动、但保存过板块：没改过的仍算默认
fresh();
S.load({ ...JSON.parse(J(defaults)), sections: ["a", "b", "c"].map((name) => ({ id: `plugin:${name}`, title: "", subtitle: "", icon: "", color: null, span: "auto", column: null, commands: [] })) });
assert(S.isDefaultSection("plugin:a"), "saved but untouched section is default");
S.updateSection("plugin:a", { span: "full" });
S.resetSection("plugin:a");
assert(S.state.layout.sections[0].span === "auto" && S.isDefaultSection("plugin:a"), "width back to automatic");

// 7. 指令放回原处不算修改；一次编辑只要撤销一次
fresh();
S.moveCommand("a:c1", "plugin:a", "a:c2");
S.moveCommand("a:c5", "plugin:a");
assert(!S.canUndo() && !S.state.layout.sections.length, "dropping in place changes nothing");
S.updateCommand("a:c1", { name: "new", aliases: [], desc: "d" }, "plugin:b", false);
assert(!S.entries().get("a:c1").visible && S.sectionOf("a:c1") === "plugin:b", "edited in one go");
S.undo();
assert(!S.canUndo() && S.entries().get("a:c1").visible && S.sectionOf("a:c1") === "plugin:a", "undone in one go");
