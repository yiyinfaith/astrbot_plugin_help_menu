// 和后端通信用的 bridge 由 AstrBot 面板注入

import { h } from "./ui.js";

export const bridge = window.AstrBotPluginView;

/** 选一个本地文件。 */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept, hidden: true });
    input.addEventListener("change", () => {
      resolve(input.files[0] || null);
      input.remove();
    });
    input.addEventListener("cancel", () => {
      resolve(null);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}
