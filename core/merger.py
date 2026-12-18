"""准备画布要的数据，并计算指纹。

板块的合并规则写在 views/dashboard/canvas/resolve.js，网页预览和后端出图跑的是同一份代码；
这里只负责拼数据，以及图片出不来时的文字版菜单。
"""

from __future__ import annotations

import hashlib
import json
from functools import lru_cache
from pathlib import Path
from typing import Any

CANVAS_DIR = Path(__file__).resolve().parent.parent / "views" / "dashboard" / "canvas"
CODE_FILES = ("canvas.css", "fonts.css", "icons.js", "art.js", "resolve.js", "canvas.js", "render.js")


@lru_cache(maxsize=1)
def code_digest() -> str:
    digest = hashlib.sha256()
    core = (Path(__file__).with_name(name) for name in ("renderer.py", "fonts.py", "logos.py"))
    for path in (*(CANVAS_DIR / name for name in CODE_FILES), *core):
        digest.update(path.read_bytes())
    return digest.hexdigest()


def fingerprint(payload: dict[str, Any], output: dict[str, Any], font: Path | None) -> str:
    """指令快照、排版、模板、字体和出图参数，任何一样变了指纹就变。图片名本身就是内容哈希。"""
    font_key = None
    if font:
        stat = font.stat()
        font_key = [font.name, stat.st_size, stat.st_mtime_ns]
    content = json.dumps([payload, output, font_key, code_digest()], ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(content.encode("utf-8", "replace")).hexdigest()[:24]


def compact(scan: dict[str, Any], layout: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """只留下会出现在图上的内容，画出来的结果不变。显隐规则和 resolve.js 的 collectEntries 一致。

    这样隐藏的指令有变化时指纹不变，也不会把它们发给文转图服务。
    """
    hidden, shown = set(layout["hidden_commands"]), set(layout["shown_commands"])
    closed = set(layout["hidden_plugins"])
    theme = layout["theme"]
    wants_logo = {x["id"] for x in layout["sections"] if x["icon"] == "logo"}
    custom = [x for x in layout["custom_commands"] if f"custom:{x['id']}" not in hidden]
    visible = {}
    for plugin in scan["plugins"]:
        commands = visible[plugin["name"]] = []
        for command in plugin["commands"]:
            ref = command["ref"]
            off = ref in hidden or plugin["name"] in closed or (command["admin"] and not theme["show_admin"])
            if ref in shown or not off:
                commands.append({**command, **layout["command_overrides"].get(ref, {})})
    refs = {command["ref"] for commands in visible.values() for command in commands}
    refs.update(f"custom:{x['id']}" for x in custom)
    # 插件自己的指令全隐藏了，但板块里还放着别的指令时，标题和图标仍然要用
    used = {x["section"] for x in custom} | {x["id"] for x in layout["sections"] if refs.intersection(x["commands"])}
    plugins = []
    for plugin in scan["plugins"]:
        section = f"plugin:{plugin['name']}"
        if visible[plugin["name"]] or section in used:
            logo = plugin["logo"] if theme["icon_style"] == "logo" or section in wants_logo else ""
            plugins.append({"name": plugin["name"], "title": plugin["title"], "logo": logo, "commands": visible[plugin["name"]]})
    slim = {
        **layout,
        "sections": [{**x, "commands": [ref for ref in x["commands"] if ref in refs]} for x in layout["sections"]],
        "hidden_commands": [],
        "shown_commands": [],
        "hidden_plugins": [],
        "command_overrides": {},
        "custom_commands": custom,
        "theme": {**theme, "show_admin": True},
    }
    return {"plugins": plugins}, slim


def text_menu(scan: dict[str, Any], layout: dict[str, Any]) -> str:
    """图片生成失败时的文字版，只列指令名，避免刷屏。"""
    scan, layout = compact(scan, layout)
    prefix = layout["theme"]["command_prefix"]
    groups = [(plugin["title"], plugin["commands"]) for plugin in scan["plugins"] if plugin["commands"]]
    if layout["custom_commands"]:
        groups.append(("其他", layout["custom_commands"]))
    blocks = [f"【{title}】\n" + "、".join(prefix + item["name"] for item in items) for title, items in groups]
    if not blocks:
        return "还没有可以显示的指令。"
    return "\n\n".join([layout["header"]["title"] or "帮助菜单", *blocks])
