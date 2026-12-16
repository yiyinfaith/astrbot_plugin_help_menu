// 后端出图入口：读取 window.HELP_MENU，画好后把尺寸写到 window.HELP_MENU_READY

import { arrange, createCanvas, useFont } from "./canvas.js";

async function settle() {
  // 读取布局会触发字体切片开始下载，等它们全部就绪再量高度
  document.body.getBoundingClientRect();
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  await document.fonts.ready;
}

async function main() {
  const payload = window.HELP_MENU;
  let fontOk = true;
  if (payload.fontUrl) fontOk = await useFont("custom", payload.fontUrl);
  const { root, resolved } = createCanvas(payload);
  document.body.append(root);
  arrange(root);
  await Promise.all([...root.querySelectorAll("img")].map((image) => image.decode().catch(() => {})));
  await settle();
  arrange(root);
  await settle();
  window.HELP_MENU_READY = {
    width: root.offsetWidth,
    height: root.offsetHeight,
    stats: resolved.stats,
    fontOk,
  };
}

main().catch((error) => {
  window.HELP_MENU_READY = { error: String(error?.stack || error) };
});
