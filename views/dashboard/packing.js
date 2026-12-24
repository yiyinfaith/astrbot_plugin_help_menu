// 自动排版的计算：已知每张卡片的高度，决定哪些跨栏、各放哪一栏，让整张图最矮、各栏底部最齐

const WIDE_PENALTY = 0.03; // 跨栏卡片太多不好看，每多一张至少要让图矮这么多才值得
const MAX_WIDE = 4;
const MIN_WIDE_ITEMS = 9; // 指令太少的卡片跨栏会很空
const CLOSE_ENOUGH = 1.01;
const LEVEL_LIMIT = 110; // 各栏底部相差不到这么多时画布会自己补齐，见 canvas.js 的 level

const better = (a, b) => a.max < b.max - 0.5 || (a.max < b.max + 0.5 && a.square < b.square - 1);

function measure(loads) {
  return { max: Math.max(...loads), square: loads.reduce((sum, load) => sum + load * load, 0) };
}

/** 把 heights 分到 columns 栏，返回每张卡片的栏号。结果是确定的，同样的输入总得到同样的排法。 */
export function pack(heights, columns, gap) {
  const sizes = heights.map((height) => height + gap);
  const indexes = sizes.map((_, index) => index);
  const improve = (place) => {
    const loads = Array(columns).fill(0);
    place.forEach((column, index) => (loads[column] += sizes[index]));
    // 各栏高度的平方和越小越均匀；每次挪一张或交换两张，直到不能再小
    for (let moved = true; moved; ) {
      moved = false;
      for (const a of indexes) {
        for (let to = 0; to < columns; to += 1) {
          const from = place[a];
          if (to === from || loads[to] + sizes[a] >= loads[from] - 1e-6) continue;
          loads[from] -= sizes[a];
          loads[to] += sizes[a];
          place[a] = to;
          moved = true;
        }
        for (let b = a + 1; b < sizes.length; b += 1) {
          const [x, y] = [place[a], place[b]];
          const change = sizes[a] - sizes[b];
          if (x === y || change * (loads[x] - loads[y] - change) <= 1e-6) continue;
          loads[x] -= change;
          loads[y] += change;
          [place[a], place[b]] = [y, x];
          moved = true;
        }
      }
    }
    return { place, ...measure(loads) };
  };

  // 先从高到低依次放进最矮的一栏
  const loads = Array(columns).fill(0);
  const start = Array(sizes.length).fill(0);
  for (const index of [...indexes].sort((a, b) => sizes[b] - sizes[a] || a - b)) {
    const column = loads.indexOf(Math.min(...loads));
    start[index] = column;
    loads[column] += sizes[index];
  }
  let best = improve(start);
  // 再打乱几张重试，跳出局部最优
  let seed = 7;
  const random = (limit) => (seed = (seed * 48271) % 2147483647) % limit;
  const rounds = columns > 1 && sizes.length > columns && sizes.length <= 80 ? 60 : 0;
  for (let round = 0; round < rounds; round += 1) {
    const place = [...best.place];
    for (let count = 0; count < 4; count += 1) place[random(place.length)] = random(columns);
    const next = improve(place);
    if (better(next, best)) best = next;
  }

  // 栏的左右次序不影响高度，让排在前面的卡片靠左
  const names = new Map();
  for (const column of best.place) if (!names.has(column)) names.set(column, names.size);
  return best.place.map((column) => names.get(column));
}

/** 不指定栏时画布自己的排法：依次放进当前最矮的一栏。和 canvas.js 的 arrange 一致。 */
function flow(heights, columns) {
  const loads = Array(columns).fill(0);
  return heights.map((height) => {
    const column = loads.indexOf(Math.min(...loads));
    loads[column] += height + 1;
    return column;
  });
}

/** 按顺序切成几段：跨栏卡片单独一段，其余连续的卡片一段。 */
function bands(cards, wide) {
  const result = [];
  let run = null;
  for (const card of cards) {
    if (wide.has(card.id)) {
      result.push({ full: card });
      run = null;
    } else if (run) run.cards.push(card);
    else result.push((run = { cards: [card] }));
  }
  return result;
}

/** 一段卡片里最高的一栏有多高，各栏底部最多差多少。 */
function shape(cards, place, columns, gap) {
  const loads = Array(columns).fill(0);
  cards.forEach((card, index) => (loads[place[index]] += card.normal + gap));
  const used = loads.filter(Boolean);
  return { height: Math.max(...used) - gap, spread: Math.max(...used) - Math.min(...used) };
}

/**
 * cards 按显示顺序给出：{id, count, normal, full}，后两个是一栏宽和跨栏时的高度。
 * wideFirst 表示顺序也可以动，跨栏的放到最前面，其余卡片就能连成一片一起分配。
 * 返回 {order, wide, columnOf}；columnOf 为 null 表示让画布自己分栏就够好，以后增减指令还能自动适应。
 */
export function bestPlan(cards, columns, gap, wideFirst) {
  if (!cards.length) return { order: [], wide: new Set(), columnOf: null };
  const bySize = [...cards].filter((card) => card.count >= MIN_WIDE_ITEMS).sort((a, b) => b.normal - a.normal);
  const plans = [];
  for (let count = 0; count <= (columns > 1 ? Math.min(MAX_WIDE, bySize.length) : 0); count += 1) {
    const wide = new Set(bySize.slice(0, count).map((card) => card.id));
    // 只剩一张时让它也跨栏，免得旁边全空着
    if (columns > 1 && cards.length - count === 1) for (const card of cards) wide.add(card.id);
    plans.push(wide);
  }
  // 剩下的卡片坐不满各栏的排法会留空栏，有别的排法就不用
  const seated = plans.filter((wide) => wide.size === cards.length || cards.length - wide.size >= columns);
  let best = null;
  for (const wide of seated.length ? seated : plans) {
    const order = wideFirst ? [...cards.filter((card) => wide.has(card.id)), ...cards.filter((card) => !wide.has(card.id))] : cards;
    const parts = bands(order, wide);
    const columnOf = new Map();
    const evaluate = (place) => {
      const shapes = parts.map((part) => (part.full ? { height: part.full.full, spread: 0 } : shape(part.cards, place(part.cards), columns, gap)));
      return {
        height: shapes.reduce((sum, item) => sum + item.height + gap, -gap),
        spread: Math.max(...shapes.map((item) => item.spread)),
      };
    };
    const packed = evaluate((list) => {
      const result = pack(list.map((card) => card.normal), columns, gap);
      list.forEach((card, index) => columnOf.set(card.id, result[index]));
      return result;
    });
    const natural = evaluate((list) => flow(list.map((card) => card.normal), columns));
    const enough = natural.height <= packed.height * CLOSE_ENOUGH && natural.spread <= Math.max(LEVEL_LIMIT, packed.spread);
    const score = packed.height * (1 + WIDE_PENALTY * wide.size);
    if (best && score >= best.score) continue;
    best = { score, order: order.map((card) => card.id), wide, columnOf: enough ? null : columnOf };
  }
  return best;
}
