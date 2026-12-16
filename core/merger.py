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
CODE_FILES = ("canvas.css", "fonts.css", "icons.js", "resolve.js", "canvas.js", "render.js", "render.html")


@lru_cache(maxsize=1)
def code_digest() -> str:
    digest = hashlib.sha256()
    for path in (*(CANVAS_DIR / name for name in CODE_FILES), Path(__file__).with_name("renderer.py")):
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


def visible_commands(scan: dict[str, Any], layout: dict[str, Any]) -> list[tuple[str, list[dict[str, Any]]]]:
    """按插件列出没有隐藏的指令，显隐规则和 resolve.js 的 collectEntries 一致。"""
    hidden, shown = set(layout["hidden_commands"]), set(layout["shown_commands"])
    closed = set(layout["hidden_plugins"])
    show_admin = layout["theme"]["show_admin"]
    groups: list[tuple[str, list[dict[str, Any]]]] = []
    for plugin in scan["plugins"]:
        items = []
        for command in plugin["commands"]:
            ref = command["ref"]
            off = ref in hidden or plugin["name"] in closed or (command["admin"] and not show_admin)
            if ref in shown or not off:
                items.append({**command, **layout["command_overrides"].get(ref, {})})
        if items:
            groups.append((plugin["title"], items))
    custom = [x for x in layout["custom_commands"] if f"custom:{x['id']}" not in hidden]
    if custom:
        groups.append(("其他", custom))
    return groups


def text_menu(scan: dict[str, Any], layout: dict[str, Any]) -> str:
    """图片生成失败时的文字版，只列指令名，避免刷屏。"""
    prefix = layout["theme"]["command_prefix"]
    blocks = [
        f"【{title}】\n" + "、".join(prefix + item["name"] for item in items) for title, items in visible_commands(scan, layout)
    ]
    if not blocks:
        return "还没有可以显示的指令。"
    return "\n\n".join([layout["header"]["title"] or "帮助菜单", *blocks])
