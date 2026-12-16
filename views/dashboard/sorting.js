// 拖动板块：被拖的卡片跟着指针走，其余卡片实时让位

import { level } from "./canvas/canvas.js";

const GLIDE = "glide";
const EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const time = (ms) => (reduced.matches ? 0 : ms);

// ---------- 让位动画 ----------

/** 每张卡片此刻看起来在哪（含正在播放的动画），相对画布主体。 */
export function positions(root) {
  const body = root.querySelector(".hm-body").getBoundingClientRect();
  return new Map(
    root.hmCards.map((card) => {
      const rect = card.getBoundingClientRect();
      return [card.dataset.id, { x: rect.left - body.left, y: rect.top - body.top }];
    }),
  );
}

/** 停掉让位动画。重新排版要量真实位置，量之前必须先停。 */
export function settle(root) {
  for (const card of root.hmCards)
    for (const animation of card.getAnimations()) if (animation.id === GLIDE) animation.cancel();
}

/** 从原来的位置滑到现在的位置。滑动前后都在屏幕外的卡片不用动。 */
export function glide(root, before, scale, skip) {
  const after = positions(root);
  const { top } = root.querySelector(".hm-body").getBoundingClientRect();
  for (const card of root.hmCards) {
    const { id } = card.dataset;
    const from = before.get(id);
    if (!from || id === skip) continue;
    const x = (from.x - after.get(id).x) / scale;
    const y = (from.y - after.get(id).y) / scale;
    if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue;
    const edges = [from.y + top, after.get(id).y + top];
    if (Math.min(...edges) > innerHeight || Math.max(...edges) + card.offsetHeight * scale < 0) continue;
    card.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], {
      id: GLIDE,
      duration: time(260),
      easing: EASING,
    });
  }
}

// ---------- 落点 ----------

function sync(parent, nodes) {
  nodes.forEach((node, index) => parent.children[index] !== node && parent.insertBefore(node, parent.children[index] || null));
  while (parent.children.length > nodes.length) parent.lastElementChild.remove();
}

/**
 * 把画布排成 cards 的样子，结果和 arrange() 一样，但只挪动位置变了的卡片。
 * 拖动时要反复重排，把几十张卡片全部拆下重装会卡。每张普通卡片都要已经定好栏。
 */
function rebuild(root, cards) {
  const body = root.querySelector(".hm-body");
  const count = Number(root.dataset.columns);
  const spare = [...body.querySelectorAll(".hm-band:not(.full)")];
  const bands = [];
  let columns = null;
  for (const card of cards) {
    if (card.classList.contains("full")) {
      columns = null;
      let band = card.parentElement;
      if (!band) {
        band = document.createElement("div");
        band.className = "hm-band full";
        band.append(card);
      }
      bands.push({ band });
      continue;
    }
    if (!columns) {
      columns = Array.from({ length: count }, () => []);
      bands.push({ band: spare.shift() || newBand(count), columns });
    }
    columns[card.hmColumn].push(card);
  }
  sync(body, bands.map(({ band }) => band));
  for (const { band, columns: lists } of bands) lists?.forEach((list, index) => sync(band.children[index], list));
  level(root);
}

function newBand(count) {
  const band = document.createElement("div");
  band.className = "hm-band";
  for (let index = 0; index < count; index += 1) {
    const column = document.createElement("div");
    column.className = "hm-column";
    column.dataset.column = index;
    band.append(column);
  }
  return band;
}

/**
 * 落点按“拿走这张卡片后的版面”计算，只和指针位置有关。
 * 如果按让位后的版面算，卡片一动落点又变，会来回抖。
 */
export function createSorter(root, node, scale, columnsOf) {
  settle(root);
  const { id } = node.dataset;
  const full = node.classList.contains("full");
  const cards = root.hmCards;
  const saved = cards.map((card) => card.hmColumn);
  const columns = Number(root.dataset.columns);
  // 其他卡片固定在现在的栏，不会因为高度变化换栏
  for (const card of cards) card.hmColumn = columnsOf.get(card.dataset.id) ?? card.hmColumn;

  const others = cards.filter((card) => card !== node);
  const indexOf = (item) => others.findIndex((card) => card.dataset.id === item.id);
  node.remove();
  rebuild(root, others);
  const top = root.querySelector(".hm-body").getBoundingClientRect().top;
  const box = (card) => {
    const rect = card.getBoundingClientRect();
    return { id: card.dataset.id, middle: (rect.top + rect.height / 2 - top) / scale };
  };
  // 跨栏卡片把版面隔成几段，每段内分栏
  const areas = [{ full: null, columns: [] }];
  for (const band of root.querySelectorAll(".hm-band")) {
    if (band.classList.contains("full")) areas.push({ full: box(band.firstElementChild), columns: [] });
    else areas.at(-1).columns = [...band.children].map((column) => [...column.children].map(box));
  }

  const place = (list, column) => {
    node.hmColumn = column;
    root.hmCards = list;
    node.remove(); // 先拿走再放，其他卡片就不用动
    rebuild(root, list);
  };
  const home = { key: "", cards, column: node.hmColumn };
  place(home.cards, home.column);

  function locate(x, y) {
    const area = areas.findLast((item) => !item.full || item.full.middle < y);
    const start = area.full ? indexOf(area.full) + 1 : 0;
    const members = area.columns.flat();
    if (full) {
      // 跨栏卡片插进分栏区域：上面的卡片留在前面，其余接到后面
      const above = new Set(members.filter((item) => item.middle < y).map((item) => item.id));
      const inside = others.slice(start, start + members.length);
      const list = [
        ...others.slice(0, start),
        ...inside.filter((card) => above.has(card.dataset.id)),
        node,
        ...inside.filter((card) => !above.has(card.dataset.id)),
        ...others.slice(start + members.length),
      ];
      return { cards: list, column: null };
    }
    const column = Math.max(0, Math.min(columns - 1, Math.floor(x * columns)));
    const own = area.columns[column] || [];
    const next = own.find((item) => item.middle > y);
    const index = next ? indexOf(next) : own.length ? indexOf(own.at(-1)) + 1 : start + members.length;
    return { cards: [...others.slice(0, index), node, ...others.slice(index)], column };
  }
  const keyOf = (spot) => `${spot.column}|${spot.cards.map((card) => card.dataset.id).join("|")}`;

  let origin = "";
  let shown = home;
  const show = (spot) => {
    if (spot.key === shown.key) return false;
    const before = positions(root);
    settle(root);
    place(spot.cards, spot.column);
    glide(root, before, scale, id);
    shown = spot;
    return true;
  };
  return {
    /** x 是画布主体内的横向比例，y 是卡片上沿的位置。返回版面有没有变。 */
    move(x, y) {
      const spot = locate(x, y);
      const key = keyOf(spot);
      origin ||= key; // 刚拿起来时的落点就是原位
      return show(key === origin ? home : { ...spot, key });
    },
    leave: () => show(home),
    /** 移动后的顺序和栏；还在原位时为 null。 */
    result: () => (shown === home ? null : { order: shown.cards.map((card) => card.dataset.id), column: shown.column }),
    /** 放弃移动，各卡片回到原来的分栏方式。 */
    restore() {
      show(home);
      cards.forEach((card, index) => (card.hmColumn = saved[index]));
    },
  };
}

// ---------- 跟着指针的卡片 ----------

/** 卡片很长时只露出上半截，免得把画布全挡住。 */
export function liftCard(root, node, scale, limit) {
  const rect = node.getBoundingClientRect();
  const height = Math.min(rect.height, limit);
  const copy = node.cloneNode(true);
  copy.style.height = `${node.offsetHeight}px`;
  const skin = root.cloneNode(false);
  skin.classList.add("lift-skin");
  skin.classList.toggle("cut", height < rect.height);
  skin.style.width = `${node.offsetWidth}px`;
  skin.style.height = `${height / scale}px`;
  skin.append(copy);
  const lift = document.createElement("div");
  lift.className = "lift";
  lift.style.width = `${rect.width}px`;
  lift.style.height = `${height}px`;
  lift.style.borderRadius = `calc(${getComputedStyle(node).borderTopLeftRadius} * ${scale})`;
  lift.append(skin);
  return { node: lift, rect, height };
}

/** 松手后滑进空位，结束时调用 done。 */
export function landCard(lift, rect, scale, done) {
  const skin = lift.firstElementChild;
  skin.classList.remove("cut");
  skin.style.height = `${rect.height / scale}px`;
  lift.classList.remove("up");
  const from = { transform: lift.style.transform, height: lift.style.height };
  const to = { transform: `translate(${rect.left}px, ${rect.top}px)`, height: `${rect.height}px` };
  const animation = lift.animate([from, to], { duration: time(260), easing: EASING, fill: "forwards" });
  animation.onfinish = done;
  return animation;
}
