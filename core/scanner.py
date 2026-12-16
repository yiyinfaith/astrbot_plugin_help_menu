"""读取 AstrBot 当前已加载的插件和指令。"""

from __future__ import annotations

import base64
import re
from io import BytesIO
from pathlib import Path
from typing import Any

from astrbot.core.star.filter.command import CommandFilter
from astrbot.core.star.filter.command_group import CommandGroupFilter
from astrbot.core.star.filter.permission import PermissionType, PermissionTypeFilter
from astrbot.core.star.star_handler import star_handlers_registry
from PIL import Image

from .schema import clean_text

SELF_NAME = "astrbot_plugin_help_menu"
_BUILTIN_TITLES = {"builtin_commands": "内置指令"}
_DOC_SECTION = re.compile(r"^\s*(?:Args|Returns?|Yields?|Raises|Examples?|参数|返回值?)\s*[:：]", re.I)
_CJK_GAP = re.compile(r"(?<=[　-鿿＀-￯]) (?=[　-鿿＀-￯])")
_logo_cache: dict[tuple[str, int, int], str] = {}


def clean_description(text: Any) -> str:
    """取文档注释的第一段，去掉参数说明，合并成一行。"""
    lines: list[str] = []
    for line in str(text or "").strip().splitlines():
        if _DOC_SECTION.match(line) or (lines and not line.strip()):
            break
        lines.append(line.strip())
    # 中文断行处不需要空格
    joined = _CJK_GAP.sub("", " ".join(lines))
    return clean_text(joined, 300).removesuffix("。")


def plugin_title(name: str, display_name: str | None) -> str:
    title = clean_text(display_name, 60)
    if title and title != name:
        return title
    if name in _BUILTIN_TITLES:
        return _BUILTIN_TITLES[name]
    return clean_text(re.sub(r"^astrbot[_-]plugin[_-]", "", name, flags=re.I), 60) or name


def _logo(star: Any) -> str:
    """插件图标的小图（data URL），图标样式选「插件图标」时用。"""
    path = getattr(star, "logo_path", None)
    if not path:
        return ""
    try:
        file = Path(path)
        stat = file.stat()
        key = (str(file), stat.st_mtime_ns, stat.st_size)
        if key not in _logo_cache:
            with Image.open(file) as image:
                image = image.convert("RGBA")
            image.thumbnail((96, 96), Image.Resampling.LANCZOS)
            output = BytesIO()
            image.save(output, "WEBP", quality=85)
            _logo_cache[key] = "data:image/webp;base64," + base64.b64encode(output.getvalue()).decode()
        return _logo_cache[key]
    except Exception:
        return ""


def _command_filter(handler: Any) -> CommandFilter | CommandGroupFilter | None:
    for item in handler.event_filters:
        if isinstance(item, (CommandFilter, CommandGroupFilter)):
            return item
    return None


def _full_names(command: CommandFilter | CommandGroupFilter) -> tuple[str, list[str]]:
    """带上父指令组的完整名称，以及别名。"""
    if isinstance(command, CommandFilter):
        own = command.command_name
        parent = (command.parent_command_names or [""])[0].strip()
    else:
        own = command.group_name
        parents, group = [], command.parent_group
        while group:
            parents.append(group.group_name)
            group = group.parent_group
        parent = " ".join(reversed(parents))
    prefix = f"{parent} " if parent else ""
    names = [clean_text(f"{prefix}{x}", 80) for x in (own, *sorted(command.alias or (), key=str))]
    aliases = [x for x in dict.fromkeys(names[1:]) if x and x != names[0]]
    return names[0], aliases


def _is_admin(handler: Any) -> bool:
    for item in handler.event_filters:
        if isinstance(item, PermissionTypeFilter):
            # 「共享会话里仅管理员」的指令私聊人人可用，不算管理指令
            open_to_all = PermissionType.MEMBER
            if shared := getattr(PermissionType, "SHARED_GROUP_ADMIN", None):
                open_to_all |= shared
            return not bool(item.permission_type & open_to_all)
    return False


def scan(context: Any, logger: Any) -> dict[str, Any]:
    """返回 {"plugins": [{name, title, logo, commands: [{ref, name, aliases, desc, admin}]}]}。"""
    stars: dict[str, Any] = {}
    for star in context.get_all_stars():
        if star.activated and star.name and star.module_path and star.name != SELF_NAME:
            stars[star.module_path] = star

    commands: dict[str, list[dict[str, Any]]] = {}
    for handler in star_handlers_registry:
        try:
            star = stars.get(handler.handler_module_path)
            command = _command_filter(handler) if star and handler.enabled else None
            if command is None:
                continue
            if isinstance(command, CommandGroupFilter) and command.sub_command_filters:
                continue  # 指令组本身不能单独用，只列里面的子指令
            name, aliases = _full_names(command)
            items = commands.setdefault(star.module_path, [])
            if not name or any(item["name"] == name for item in items):
                continue
            items.append(
                {
                    # 插件名加函数名：不同机器上的安装目录不一样也能对上，方便分享排版
                    "ref": f"{star.name}/{handler.handler_name}",
                    "name": name,
                    "aliases": aliases,
                    "desc": clean_description(handler.desc),
                    "admin": _is_admin(handler),
                }
            )
        except Exception as exc:
            logger.warning(f"[帮助菜单] 跳过无法读取的指令 {getattr(handler, 'handler_full_name', '')}：{exc}")

    plugins = [
        {
            "name": stars[module_path].name,
            "title": plugin_title(stars[module_path].name, stars[module_path].display_name),
            "logo": _logo(stars[module_path]),
            "commands": items,
        }
        for module_path, items in commands.items()
        if items
    ]
    plugins.sort(key=lambda plugin: plugin["name"])
    return {"plugins": plugins}
