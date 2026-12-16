// 横幅插画：每套主题一幅，用 SVG 画，靠右下对齐，左侧留给标题

const STARS = [
  [300, 40, 1.4], [372, 128, 1], [436, 66, 1.8], [512, 28, 1.1], [548, 112, 1.3], [612, 58, 1], [668, 24, 1.7], [700, 96, 1.1],
  [742, 48, 1.3], [792, 18, 1], [826, 82, 1.9], [872, 40, 1.2], [908, 104, 1], [946, 26, 1.5], [1074, 24, 1.1], [1110, 98, 1.4],
  [1146, 46, 1.2], [1180, 112, 1], [220, 92, 1], [160, 30, 1.2], [90, 70, 1], [40, 24, 1.3],
];

const sparkle = (x, y, size) =>
  `<path d="M${x} ${y - size}Q${x} ${y} ${x + size} ${y}Q${x} ${y} ${x} ${y + size}Q${x} ${y} ${x - size} ${y}Q${x} ${y} ${x} ${y - size}Z" fill="#fff"/>`;

const cloud = (x, y, scale, opacity) =>
  `<g transform="translate(${x} ${y}) scale(${scale})" fill="#fff" opacity="${opacity}"><path d="M18 46a18 18 0 0 1-1-36 27 27 0 0 1 50-8 21 21 0 0 1 33 14 15.5 15.5 0 0 1 1 30Z"/></g>`;

const pine = (x, y, h) =>
  `<path d="M${x} ${y - h}l${h * 0.2} ${h * 0.4}h-${h * 0.09}l${h * 0.17} ${h * 0.32}h-${h * 0.1}l${h * 0.15} ${h * 0.28}h-${h * 0.66}l${h * 0.15}-${h * 0.28}h-${h * 0.1}l${h * 0.17}-${h * 0.32}h-${h * 0.09}Z"/>`;

const SCENES = {
  // 晴空：太阳、云海和一架纸飞机
  sky: () => `
    <defs>
      <radialGradient id="hm-sun"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".3" stop-color="#fff" stop-opacity=".42"/><stop offset=".65" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      <linearGradient id="hm-mist" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff" stop-opacity=".45"/></linearGradient>
    </defs>
    <circle cx="1010" cy="86" r="150" fill="url(#hm-sun)"/>
    <circle cx="1010" cy="86" r="34" fill="#fffbe9"/>
    ${cloud(816, 34, 0.62, 0.5)}${cloud(1094, 22, 0.72, 0.62)}${cloud(604, 92, 0.5, 0.28)}
    <path d="M560 168C600 120 652 150 676 116S724 66 772 70" fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="2 8" stroke-linecap="round" opacity=".75"/>
    <g transform="translate(776 44) rotate(6)"><path d="M0 20 54 0 34 40 22 27Z" fill="#fff"/><path d="M22 27 54 0 16 23Z" fill="#cfe6f8"/><path d="M22 27l1 15 7-9Z" fill="#a9cfec"/></g>
    <path d="M420 200c40-22 74-20 102-8 18-30 66-38 96-12 22-26 70-28 94 0 26-34 84-34 108-2 30-38 96-36 118 0 24-28 70-28 92-4 28-34 96-34 120-2 14-10 32-12 50-8v36Z" fill="#fff" opacity=".28"/>
    <path d="M600 200c30-16 62-14 84-2 22-26 66-26 88 0 24-30 82-32 108-2 28-30 86-30 110 2 26-24 72-22 92 2 30-26 86-24 118 0Z" fill="url(#hm-mist)"/>`,
  // 暖纸：落日、远山和树
  paper: () => `
    <defs>
      <linearGradient id="hm-dusk" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#e2683c"/><stop offset="1" stop-color="#efa46a"/></linearGradient>
      <linearGradient id="hm-far" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#d9ab7c"/><stop offset="1" stop-color="#eccfa4"/></linearGradient>
      <linearGradient id="hm-mid" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#b98a5a"/><stop offset="1" stop-color="#dcb684"/></linearGradient>
      <linearGradient id="hm-near" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#6f7c4c"/><stop offset="1" stop-color="#97a06a"/></linearGradient>
    </defs>
    <circle cx="936" cy="84" r="78" fill="#e2683c" opacity=".1"/>
    <circle cx="936" cy="84" r="50" fill="url(#hm-dusk)"/>
    <g fill="none" stroke="#5a4028" stroke-width="2.2" stroke-linecap="round" opacity=".6"><path d="M776 50q8-9 15 0 8-9 15 0M822 74q6-7 11 0 6-7 11 0M742 80q5-6 9 0 5-6 9 0"/></g>
    <path d="M500 200C590 176 640 150 704 124c34-14 54 6 84 22 40-44 74-60 108-34 32 24 48 30 74 8 42-36 78-56 116-26 40 32 70 42 114 30v76Z" fill="url(#hm-far)" opacity=".8"/>
    <path d="M590 200c70-10 112-34 160-50 38-12 62 14 94 18 52 6 78-42 128-44 46-2 66 34 106 30 44-4 74-34 122-28v74Z" fill="url(#hm-mid)" opacity=".85"/>
    <path d="M700 200c56-4 96-24 142-26 50-2 74 14 118 8 52-8 82-32 134-30 42 2 70 14 106 12v36Z" fill="url(#hm-near)"/>
    <g fill="none" stroke="#5d6a3d" stroke-width="1.5" stroke-linecap="round" opacity=".55"><path d="M812 186c44-6 84 4 130 0s76-18 118-20M900 196c50 0 92-16 142-18s76 8 116 8"/></g>
    <g><path d="M1086 152v22M1112 156v18M1066 162v13" stroke="#6b4a2c" stroke-width="3.5" stroke-linecap="round"/><ellipse cx="1086" cy="132" rx="17" ry="25" fill="#55693a"/><ellipse cx="1112" cy="142" rx="12" ry="18" fill="#667a45"/><ellipse cx="1066" cy="152" rx="9" ry="13" fill="#7d8c54"/></g>`,
  // 夜色：极光、弯月、雪山和松林
  night: () => `
    <defs>
      <linearGradient id="hm-aurora" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#3fe0b0" stop-opacity="0"/><stop offset=".35" stop-color="#3fe0b0" stop-opacity=".75"/><stop offset=".7" stop-color="#6aa8ff" stop-opacity=".65"/><stop offset="1" stop-color="#b57bff" stop-opacity=".5"/></linearGradient>
      <linearGradient id="hm-peak" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#47648a"/><stop offset="1" stop-color="#1d3049"/></linearGradient>
      <radialGradient id="hm-moon"><stop stop-color="#fdf3d0" stop-opacity=".5"/><stop offset="1" stop-color="#fdf3d0" stop-opacity="0"/></radialGradient>
      <filter id="hm-blur" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="11"/></filter>
    </defs>
    <g filter="url(#hm-blur)" fill="none" stroke="url(#hm-aurora)" stroke-linecap="round">
      <path d="M420 120C560 30 660 130 800 70S1040 20 1230 78" stroke-width="30" opacity=".75"/>
      <path d="M520 150C660 70 760 150 900 104S1090 70 1230 116" stroke-width="18" opacity=".6"/>
    </g>
    <g fill="#fff">${STARS.map(([x, y, r], index) => `<circle cx="${x}" cy="${y}" r="${r}" opacity="${0.5 + (index % 4) * 0.14}"/>`).join("")}</g>
    ${sparkle(760, 34, 8)}${sparkle(588, 84, 5)}${sparkle(1130, 62, 6)}
    <circle cx="1020" cy="62" r="74" fill="url(#hm-moon)"/>
    <path d="M1030 32a31 31 0 1 0 20 46 25 25 0 0 1-20-46Z" fill="#fdf1c8"/>
    <path d="M560 200 664 132l38 22 78-62 60 48 40-26 76 58 58-40 66 46 50-32 70 54v10Z" fill="url(#hm-peak)"/>
    <path d="m780 92 60 48-22-4-12 12-16-16-16 12-12-8-18 4ZM664 132l38 22-20 0-12 8-12-10-20 8Z" fill="#dce9f7" opacity=".8"/>
    <path d="M620 200c60-18 120-10 170-20s90-20 150-10 100 2 150-8 80-4 110 2v36Z" fill="#0c1624"/>
    <g fill="#0c1624">${[[846, 182, 34], [868, 180, 46], [892, 180, 32], [1062, 178, 40], [1086, 176, 56], [1112, 174, 42], [1136, 172, 30], [700, 190, 26], [716, 190, 34]].map((tree) => pine(...tree)).join("")}</g>`,
};

/** 返回一个铺满容器的 SVG 节点。 */
export function headerArt(preset) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 1200 200");
  svg.setAttribute("preserveAspectRatio", "xMaxYMax slice");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = (SCENES[preset] || SCENES.sky)();
  return svg;
}
