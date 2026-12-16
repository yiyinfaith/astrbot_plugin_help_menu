// 成图入口：在文转图服务的浏览器里运行，同步画完整张图。数据在 window.HELP_MENU

import { arrange, createCanvas } from "./canvas.js";

/** 用二进制数据创建的字体会立即就绪，不用等待，量出来的高度就是准的。 */
function addFonts(fonts) {
  for (const { family, weight, range, data } of fonts) {
    const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    const options = {};
    if (weight) options.weight = weight;
    if (range) options.unicodeRange = range;
    document.fonts.add(new FontFace(family, bytes.buffer, options));
  }
}

const payload = window.HELP_MENU;
addFonts(payload.fonts);
const { root } = createCanvas(payload);
root.classList.add("page");
document.body.append(root);
arrange(root);
// 个别浏览器里字体不会立即就绪，就绪后再排一次
document.fonts.ready.then(() => arrange(root));
// 画好了才换掉占位的底色，后端据此判断脚本有没有跑完
document.documentElement.style.background = getComputedStyle(root).backgroundColor;
