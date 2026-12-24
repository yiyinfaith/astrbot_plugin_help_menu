// 把扫描到的指令和用户保存的排版合并成最终要画的板块。网页预览和后端出图都用这一份。

export const MISC = "misc";
export const pluginSection = (plugin) => `plugin:${plugin}`;

const ICON_RULES = [
  [/内置|系统|builtin|管理员/i, "settings"],
  [/鱼|fish/i, "fish"],
  [/精灵|宠物|宝可梦|poke|pet/i, "paw"],
  [/修仙|修真|仙|cultivat|xiuxian/i, "swords"],
  [/狼人|杀|海龟汤|悬疑|werewolf/i, "ghost"],
  [/扫雷|炸弹|mine/i, "bomb"],
  [/棋|骰|抽签|运势|wuziqi|dice/i, "dice"],
  [/邮/i, "mail"],
  [/社交|群管|好友|成员|social|group_admin/i, "users"],
  [/统计|排行|发言|数据|stat/i, "chart"],
  [/分析|画像|总结|portrayal|analysis/i, "search"],
  [/表情|meme|emoji/i, "smile"],
  [/图库|相册|gallery/i, "images"],
  [/b站|bili|直播|番剧|影视/i, "tv"],
  [/视频|video|多模态|media/i, "video"],
  [/点歌|音乐|歌|music/i, "music"],
  [/语音|tts|voice/i, "mic"],
  [/绘图|画图|图片|image|draw/i, "image"],
  [/世界书|知识|书|book/i, "book"],
  [/空间|动态|说说|qzone/i, "star"],
  [/广播|公告|通知|broadcast/i, "megaphone"],
  [/提醒|日程|待办|remind|todo/i, "bell"],
  [/课|日历|calendar/i, "calendar"],
  [/天气|weather/i, "weather"],
  [/翻译|translat/i, "languages"],
  [/搜索|search/i, "search"],
  [/解析|下载|链接|parse|download/i, "link"],
  [/决策|记忆|brain|memory/i, "brain"],
  [/(^|[^a-z])ai([^a-z]|$)|大模型|llm|gpt|agent|生成/i, "sparkles"],
  [/漂流瓶|聊天|对话|回复|chat|message/i, "messages"],
  [/老婆|情侣|love|wife/i, "heart"],
  [/签到|抽奖|礼|gift|sign/i, "gift"],
  [/钱|股|币|crypto|coin/i, "coins"],
  [/api|聚合|接口/i, "globe"],
  [/戳|touch|poke/i, "zap"],
  [/游戏|玩|game/i, "gamepad"],
  [/工具|综合|tool|util/i, "wrench"],
];

// 自动栏数：指令越多栏越多，免得图片拉得太长。[指令数上限, 栏数]
const AUTO_COLUMNS = [
  [24, 2],
  [130, 3],
  [260, 4],
  [400, 5],
  [Infinity, 6],
];
const AUTO_COLUMN_WIDTH = 360;
export const PAGE_PADDING = 40;

/** 栏数为 0 表示自动，此时画布宽度也跟着栏数走。 */
export function gridSize(theme, total) {
  if (theme.columns) return { columns: theme.columns, width: theme.width };
  const columns = AUTO_COLUMNS.find(([limit]) => total <= limit)[1];
  return { columns, width: PAGE_PADDING * 2 + columns * AUTO_COLUMN_WIDTH + (columns - 1) * theme.gap };
}

/**
 * 定下哪些板块跨栏，返回实际栏数。没指定宽度的板块占了大半指令时跨栏，避免一栏特别长。
 * auto 表示栏数是自动的：剩下的板块坐不满就减少栏数，只剩一个就让它也跨栏，不留空栏。画布宽度不变。
 */
function fitColumns(sections, total, columns, auto) {
  for (const section of sections) {
    section.full =
      section.span === "full" ||
      (section.span === "auto" && columns > 1 && section.items.length > Math.max(8, (total / columns) * 1.1));
  }
  const narrow = sections.filter((section) => !section.full && section.items.length);
  if (!auto || !narrow.length || narrow.length >= columns) return columns;
  if (narrow.length > 1) return fitColumns(sections, total, columns - 1, auto);
  if (narrow[0].span === "auto") narrow[0].full = true;
  return columns;
}

/** 板块没有指定图标时，按标题和插件名猜一个。 */
export function guessIcon(title, plugin = "") {
  const hit = (text) => ICON_RULES.find(([rule]) => rule.test(text))?.[1];
  return hit(title) || hit(plugin.replace(/^astrbot_plugin_/, "")) || "puzzle";
}

/** 所有指令：扫描到的在前，自定义的在后；已经套用了用户改过的名称、别名和说明。 */
export function collectEntries(scan, layout) {
  const entries = new Map();
  const hidden = new Set(layout.hidden_commands);
  const shown = new Set(layout.shown_commands);
  const offPlugins = new Set(layout.hidden_plugins);
  for (const plugin of scan.plugins) {
    for (const command of plugin.commands) {
      const override = layout.command_overrides[command.ref] || {};
      const off = offPlugins.has(plugin.name) || (command.admin && !layout.theme.show_admin);
      entries.set(command.ref, {
        ...command,
        name: override.name ?? command.name,
        aliases: override.aliases ?? command.aliases,
        desc: override.desc ?? command.desc,
        original: command,
        edited: Object.keys(override).length > 0,
        plugin: plugin.name,
        home: pluginSection(plugin.name),
        visible: shown.has(command.ref) || (!hidden.has(command.ref) && !off),
      });
    }
  }
  for (const item of layout.custom_commands) {
    const ref = `custom:${item.id}`;
    entries.set(ref, {
      ref,
      name: item.name,
      aliases: item.aliases,
      desc: item.desc,
      admin: false,
      custom: true,
      plugin: "",
      home: item.section || MISC,
      visible: !hidden.has(ref),
    });
  }
  return entries;
}

/**
 * 合并出板块列表。
 * - 用户排过的板块按保存的顺序，其余插件按指令数从多到少接在后面；
 * - 指令先归到明确放置它的板块，没放置过的回到所属插件的板块，所以新指令会自动出现；
 * - 已卸载插件的指令在 entries 里不存在，自然被跳过。
 * keepEmpty 保留空的自定义板块，keepHidden 连隐藏的指令一起返回，都只给编辑器用。
 */
export function resolve({ scan, layout }, { keepEmpty = false, keepHidden = false } = {}) {
  const entries = collectEntries(scan, layout);
  const plugins = new Map(scan.plugins.map((plugin) => [plugin.name, plugin]));
  const sections = new Map();
  const claimed = new Set();

  const add = (id, saved = {}) => {
    const plugin = id.startsWith("plugin:") ? plugins.get(id.slice(7)) : undefined;
    if (id.startsWith("plugin:") && !plugin && !(saved.commands || []).some((ref) => entries.get(ref)?.visible)) return;
    const title = saved.title || plugin?.title || (id === MISC ? "未分类" : id.replace(/^\w+:/, ""));
    sections.set(id, {
      id,
      title,
      subtitle: saved.subtitle || "",
      icon: saved.icon || "",
      autoIcon: guessIcon(title, plugin?.name),
      logo: plugin?.logo || "",
      color: saved.color ?? null,
      span: saved.span || "auto",
      column: saved.column ?? null,
      custom: id.startsWith("custom:"),
      saved: Boolean(saved.id),
      items: [],
    });
  };

  for (const saved of layout.sections) {
    if (sections.has(saved.id)) continue;
    add(saved.id, saved);
    const section = sections.get(saved.id);
    if (!section) continue;
    for (const ref of saved.commands) {
      if (!entries.has(ref) || claimed.has(ref)) continue;
      claimed.add(ref);
      section.items.push(entries.get(ref));
    }
  }

  const rest = new Map();
  for (const entry of entries.values()) {
    if (claimed.has(entry.ref)) continue;
    const known = sections.has(entry.home) || plugins.has(entry.home.replace(/^plugin:/, ""));
    const home = known ? entry.home : MISC;
    if (!rest.has(home)) rest.set(home, []);
    rest.get(home).push(entry);
  }
  const visibleCount = (items) => items.filter((item) => item.visible).length;
  // 一样多时按插件本来的顺序，未分类放最后
  const fresh = [...scan.plugins.map((plugin) => pluginSection(plugin.name)), MISC].filter((id) => rest.has(id) && !sections.has(id));
  fresh.sort((a, b) => (a === MISC) - (b === MISC) || visibleCount(rest.get(b)) - visibleCount(rest.get(a)));
  for (const id of fresh) add(id);
  for (const [id, items] of rest) sections.get(id)?.items.push(...items);

  const result = [];
  let slot = 0;
  for (const section of sections.values()) {
    if (!keepHidden) section.items = section.items.filter((item) => item.visible);
    if (!section.items.length && !(keepEmpty && section.custom)) continue;
    if (section.color === null) section.color = slot;
    if (section.items.length) slot += 1; // 空板块不出现在图上，不占颜色
    result.push(section);
  }

  const total = result.reduce((sum, section) => sum + section.items.length, 0);
  const grid = gridSize(layout.theme, total);
  const { width } = grid;
  const columns = fitColumns(result, total, grid.columns, !layout.theme.columns);

  const usedPlugins = new Set(result.flatMap((section) => section.items.map((item) => item.plugin).filter(Boolean)));
  return { sections: result, columns, width, stats: { plugins: usedPlugins.size, commands: total, sections: result.length } };
}
