// 改栏数：画布重排之前，记下的板块位置还是旧栏数的，判断有没有修改时不能出错

import { readFileSync } from "node:fs";

const S = await import(process.argv[2]);
const defaults = JSON.parse(readFileSync(0, "utf8"));
const assert = (ok, msg) => {
  if (!ok) {
    console.error("FAIL", msg);
    process.exitCode = 1;
  }
};
const plugin = (name) => ({ name, title: name, logo: "", commands: [{ ref: `${name}:1`, name, aliases: [], desc: "", admin: false }] });
const names = ["a", "b", "c", "d", "e", "f"];
S.state.scan = { plugins: names.map(plugin) };
S.state.defaults = defaults;

for (const pinned of [false, true]) {
  const layout = JSON.parse(JSON.stringify(defaults));
  layout.theme.columns = 6;
  layout.sections = names.map((name, index) => ({ id: `plugin:${name}`, title: "", subtitle: "", icon: "", color: null, span: "auto", column: pinned ? index : null, commands: [] }));
  S.load(layout);
  S.setColumnsOf(new Map(names.map((name, index) => [`plugin:${name}`, index])));
  assert(!S.isDirty(), "clean after load");
  for (const columns of [4, 1, 5, 2, 0, 3]) {
    S.setColumns(columns);
    assert(S.isDirty(), `dirty with ${columns} columns`);
    if (columns) assert(S.current().columns === columns, `resolved ${columns} columns`);
  }
  for (let count = 0; count < 6; count += 1) {
    S.undo();
    S.isDirty();
  }
  assert(!S.isDirty() && S.current().columns === 6, "undo back to saved");
}

// 固定排版时记下的宽度不能超过上限，否则保存后会变
S.state.scan = { plugins: names.map((name) => ({ ...plugin(name), commands: Array.from({ length: 70 }, (_, i) => ({ ...plugin(name).commands[0], ref: `${name}:${i}`, name: `${name}${i}` })) })) };
S.load(JSON.parse(JSON.stringify(defaults)));
S.setTheme("gap", 48);
S.moveSection("plugin:b", ["b", "a", "c", "d", "e", "f"].map((name) => `plugin:${name}`), 0);
assert(S.state.layout.theme.columns === 6 && S.state.layout.theme.width === 2400, "pinned width stays in range");
