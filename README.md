# AstrBot指令帮助菜单

<img src="https://raw.githubusercontent.com/yiyinfaith/astrbot_plugin_help_menu/main/logo.png" width="96" alt="AstrBot指令帮助菜单">

自动收集所有插件的指令，排成一张帮助图。图片提前渲染好，收到「帮助」直接发送；排版、文案、主题和字体都在网页里改，拖动卡片就能调整。

![三套主题](https://raw.githubusercontent.com/yiyinfaith/astrbot_plugin_help_menu/main/assets/preview-themes.jpg)

## 安装

在 AstrBot 插件市场安装，或把仓库放到 `data/plugins/astrbot_plugin_help_menu` 后安装 `requirements.txt` 并重载插件。需要 AstrBot 4.30 或更高版本。

图片用本机 Chromium 渲染。没有找到可用的浏览器时会自动下载一次（约 150 MB）；Linux 缺少系统库时，在 AstrBot 的 Python 环境里执行 `playwright install-deps chromium`。本机浏览器用不了时，默认改用 AstrBot 自带的文转图。

## 指令

| 指令 | 说明 | 权限 |
| --- | --- | --- |
| `帮助` | 发送帮助图（别名 `菜单`、`helps`、`功能`） | 不限 |
| `帮助 refresh` | 重新扫描指令并渲染（也可以写 `helps refresh` 或 `帮助 刷新`） | AstrBot 管理员 |

平时不需要手动刷新：安装、更新、启用、停用、卸载插件以及保存排版后，都会在后台自动更新图片。

开启 `enable_llm_tool` 后，用户问「你有哪些功能」「发一下菜单」时，大模型会调用 `send_help_menu` 工具直接发图。

## 帮助菜单编辑器

打开「插件 → AstrBot指令帮助菜单 → 帮助菜单编辑器」。右侧是画布，看到的就是最终发送的样子；修改后点「保存」生效，保存前可以撤销和重做。

![编辑器](https://raw.githubusercontent.com/yiyinfaith/astrbot_plugin_help_menu/main/assets/preview-editor.jpg)

- **移动**：拖动卡片标题移动整个板块，拖动指令可以换顺序或放进别的板块；手机上长按再拖。
- **指令**：搜索、隐藏或显示指令，点击指令修改名称、别名、说明和所属板块，也可以新增自己的指令。管理员指令默认不显示，可以全部打开或单独打开某一条。
- **板块**：新建板块，调整顺序、标题、图标、颜色和宽度。删除自建板块后，里面的插件指令回到所属插件的板块。
- **外观**：主题（极简晴空、柔和暖纸、暗夜磨砂）、栏数、间距、圆角、行距、色条、图标、字体、颜色、背景图和页脚。
- **横幅**：标题、副标题、对齐方式、统计徽章、头像、背景图和颜色。
- **自动排版**：只恢复排版，或者全部恢复默认。

新装的插件会自动接在排版后面，不影响已经排好的板块；卸载的插件不再显示，重新安装后位置和文案都还在。

### 分享排版

「导出」得到一个 JSON 文件，包含板块、文案、外观和图片，可以选择附带上传的字体。别人用「导入」载入，确认效果后点保存即可套用。没有安装的插件会自动跳过；文件里不合法的内容会改回默认值，不是排版的文件会被拒绝，不影响现有排版。

### 字体

默认使用自带的思源黑体，包含繁体、生僻字和彩色表情。在「外观 → 字体」可以上传 TTF、OTF、WOFF、WOFF2 字体，最大 40 MB；上传的字体里没有的字用默认字体补上。

## 插件配置

排版和外观在编辑器里设置，插件配置只管下面几项：

| 配置 | 默认值 | 说明 |
| --- | --- | --- |
| `enable_llm_tool` | 开 | 允许大模型调用 `send_help_menu` 发图 |
| `image.format` | `auto` | 图片格式。`auto` 优先用 PNG，图片很大时（约 4 MB 以上）改用 JPEG；也可以固定为 `png`、`webp` 或 `jpeg` |
| `image.scale` | `2` | 清晰度倍率，1～3。指令很多时会自动缩小，图片不超过 3200 万像素 |
| `image.quality` | `90` | WebP 和 JPEG 的压缩质量，50～100 |
| `image.engine` | `auto` | `auto` 先用本机 Chromium，失败时改用文转图；`browser` 只用本机；`t2i` 只用文转图 |
| `image.auto_install_browser` | 开 | 没有可用的浏览器时自动下载 Chromium |
| `image.extra_font_dir` | 空 | 服务器上的字体目录，里面的字体会出现在编辑器的字体列表里 |
| `web_server.enabled` | 关 | 启用独立页面，不经过 AstrBot 面板打开编辑器 |
| `web_server.host` | `127.0.0.1` | 监听地址；需要从外部访问（包括 Docker 映射端口）时填 `0.0.0.0` |
| `web_server.port` | `6196` | 端口 |
| `web_server.token` | 空 | 访问密钥；留空自动生成，保存在数据目录的 `web_token` |

- AstrBot 的文转图默认使用远程服务，会把指令列表发过去，而且用不了上传的字体。不希望这样时把 `image.engine` 设为 `browser`。
- 独立页面使用 HTTP，需要公开访问时请放在 HTTPS 反向代理后面。
- 排版、图片、字体和缓存保存在 `data/plugin_data/astrbot_plugin_help_menu/`，更新插件不会丢失。

## 交流与反馈

使用问题、Bug 反馈和功能建议欢迎加群交流：

<table>
  <thead>
    <tr><th>吟枢苑✨吟窝（插件反馈群）</th></tr>
  </thead>
  <tbody>
    <tr><td align="center">群号：1059351824</td></tr>
    <tr><td align="center"><img src="https://raw.githubusercontent.com/yiyinfaith/astrbot_plugin_help_menu/main/assets/qq-group-chat.jpg" width="320" alt="吟枢苑插件反馈群二维码"></td></tr>
  </tbody>
</table>

## 参考与许可

基于 [AstrBot](https://github.com/AstrBotDevs/AstrBot) 插件接口开发，指令收集和帮助图的思路参考 [tinkerbellqwq/astrbot_plugin_help](https://github.com/tinkerbellqwq/astrbot_plugin_help)，感谢原作者。以 [AGPL-3.0](LICENSE) 许可发布，字体和图标的许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
