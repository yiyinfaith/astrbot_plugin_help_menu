# 指令帮助菜单

<img src="https://raw.githubusercontent.com/yiyinfaith/astrbot_plugin_help_menu/main/logo.png" width="96" alt="指令帮助菜单">

自动收集所有插件的指令，排成一张帮助图。图片提前画好，收到「帮助」直接发送；排版、文案、主题和字体都在网页里改，拖动卡片就能调整。

![三套主题](https://raw.githubusercontent.com/yiyinfaith/astrbot_plugin_help_menu/main/assets/preview-themes.jpg)

## 安装

在 AstrBot 插件市场安装，或把仓库放到 `data/plugins/astrbot_plugin_help_menu` 后安装 `requirements.txt` 并重载插件。需要 AstrBot 4.30 或更高版本。

图片由 AstrBot 自带的文转图服务生成，不需要安装浏览器。

## 指令

| 指令 | 说明 | 权限 |
| --- | --- | --- |
| `帮助` | 发送帮助图（别名 `菜单`、`helps`、`功能`） | 不限 |
| `菜单刷新` | 重新扫描指令并重画帮助图 | AstrBot 管理员 |

用户问「你有哪些功能」「发一下菜单」时，大模型也会调用 `send_help_menu` 工具直接发图。

### 什么时候重画

平时不需要手动刷新，帮助图会自己保持最新：

- 在编辑器里点「保存」后立即重画。
- 安装、更新、启用、停用、卸载插件后，等指令列表稳定 5 秒再画。短时间内反复操作时只画最后一次，画到一半的旧图会停掉；越频繁，等得越久，最多 2 分钟。
- 在 AstrBot 面板里修改指令名、别名、开关、权限或唤醒前缀后，同样会自动更新。这是监听到修改才触发，不是定时检查。
- 每次都先比较内容，帮助图会用到的指令、排版和字体都没变就沿用原来的图，重启 AstrBot 也一样。
- 只保留当前这一张图，新图画好后删除旧图。

## 帮助菜单编辑器

打开「插件 → 指令帮助菜单 → 帮助菜单编辑器」。右侧是画布，看到的就是最终发送的样子；修改后点「保存」生效，保存前可以撤销和重做。

![编辑器](https://raw.githubusercontent.com/yiyinfaith/astrbot_plugin_help_menu/main/assets/preview-editor.jpg)

- **移动**：拖动卡片标题移动整个板块，周围的板块会自动让位；拖动指令可以换顺序或放进别的板块；手机上长按再拖。
- **指令**：搜索、隐藏或显示指令，点击指令修改名称、别名、说明和所属板块，也可以新增自己的指令。管理员指令默认不显示，可以全部打开或单独打开某一条。
- **板块**：新建板块，调整顺序、标题、图标、颜色和宽度。删除自建板块后，里面的插件指令回到所属插件的板块。
- **外观**：主题（极简晴空、柔和暖纸、暗夜磨砂）、栏数、画布宽度、间距、圆角、行距、色条、图标、字体、颜色、背景图和页脚。
- **横幅**：标题、副标题、对齐方式、统计徽章、头像、背景图和颜色。
- **自动排版**：只恢复排版，或者全部恢复默认。

新装的插件会自动接在排版后面，不影响已经排好的板块；卸载的插件不再显示，重新安装后位置和文案都还在。

### 栏数

「外观 → 布局 → 栏数」默认为自动，按显示的指令数决定，画布宽度跟着变：

| 指令数 | 24 条以内 | 25～130 | 131～260 | 261～400 | 400 以上 |
| --- | --- | --- | --- | --- | --- |
| 栏数 | 2 | 3 | 4 | 5 | 6 |

也可以固定为 1～6 栏并调整画布宽度。手动把卡片拖到别的栏后，会固定为当时的栏数，避免以后打乱排好的位置。

### 分享排版

「导出」得到一个 JSON 文件，包含板块、文案、外观和图片，可以选择附带上传的字体。别人用「导入」载入，确认效果后点保存即可套用。没有安装的插件会自动跳过；文件里不合法的内容会改回默认值，不是排版的文件会被拒绝，不影响现有排版。

### 字体

默认使用自带的思源黑体，包含繁体、生僻字和彩色表情。在「外观 → 字体」可以上传 TTF、OTF、WOFF、WOFF2 字体，最大 40 MB，不用时可以在同一处删除；上传的字体里没有的字用默认字体补上。

## 插件配置

排版、外观和字体在编辑器里设置，插件配置只管图片输出：

| 配置 | 默认值 | 说明 |
| --- | --- | --- |
| `image.format` | `auto` | 图片格式。`auto` 在指令不超过 150 条时用 PNG，更多时用体积更小的 JPEG；也可以固定为 `png` 或 `jpeg` |
| `image.clarity` | `auto` | 清晰度：`normal`（1 倍）、`high`（1.3 倍）、`ultra`（1.8 倍）。`auto` 在指令不超过 150 条时用 `ultra`，更多时用 `high`。图片超过 10 MB 或单边超过 16000 像素时自动降一档 |
| `image.quality` | `90` | JPEG 质量，50～100 |

- 文转图服务的地址在 AstrBot 配置的「文本转图像服务 API 地址」里改，留空为官方服务。默认的官方服务会收到帮助图上的内容（指令名和说明，不含隐藏的指令）；不希望发出去时，可以自建文转图服务并填上自己的地址。
- 文转图服务暂时用不了时，先发上一张图；还没有图时发文字版。
- 排版、图片和字体保存在 `data/plugin_data/astrbot_plugin_help_menu/`，更新插件不会丢失。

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
