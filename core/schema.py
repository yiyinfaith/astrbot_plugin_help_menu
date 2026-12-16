"""layout.json 的结构、默认值和校验。

校验的原则：缺失或越界的值回落到默认值，绝不因为一处写错就丢掉整份排版；
只有整体不是排版文件时才拒绝。
"""

from __future__ import annotations

import math
import re
from copy import deepcopy
from typing import Any

LAYOUT_VERSION = 1
EXPORT_FORMAT = "astrbot_help_menu_layout"
MISC_SECTION = "misc"

MAX_SECTIONS = 300
MAX_REFS = 5000
MAX_CUSTOM = 500

DEFAULT_THEME: dict[str, Any] = {
    "preset": "sky",
    "width": 1200,
    "columns": 0,  # 0 表示按指令数自动选择，画布宽度也随之变化
    "gap": 20,
    "radius": 18,
    "font": "",
    "font_scale": 100,
    "density": "normal",
    "separators": False,
    "accent_bar": "top",
    "icon_style": "line",
    "primary_color": "",
    "background_color": "",
    "card_color": "",
    "text_color": "",
    "card_opacity": 100,
    "background_image": "",
    "background_fit": "cover",
    "background_mask": 30,
    "show_admin": False,
    "show_count": True,
    "max_aliases": 3,
    "desc_lines": 2,
    "command_prefix": "",
    "footer": "Powered by AstrBot",
}

DEFAULT_HEADER: dict[str, Any] = {
    "show": True,
    "title": "帮助菜单",
    "subtitle": "发送下面的指令即可使用对应功能",
    "align": "left",
    "logo": "",
    "image": "",
    "image_position": 50,
    "mask": 45,
    "color_from": "",
    "color_to": "",
    "text_color": "",
    "badges": ["plugins", "commands", "prefix"],
}

_CHOICES = {
    "preset": ("sky", "paper", "night"),
    "density": ("compact", "normal", "loose"),
    "accent_bar": ("top", "left", "none"),
    "icon_style": ("line", "logo", "none"),
    "background_fit": ("cover", "tile"),
    "align": ("left", "center"),
}
_RANGES = {
    "width": (640, 2400),
    "columns": (0, 6),
    "gap": (8, 48),
    "radius": (0, 36),
    "font_scale": (70, 150),
    "card_opacity": (20, 100),
    "background_mask": (0, 100),
    "max_aliases": (0, 20),
    "desc_lines": (0, 6),
    "image_position": (0, 100),
    "mask": (0, 100),
}
_TEXT_LIMITS = {"title": 60, "subtitle": 200, "footer": 200, "font": 200}
_PREFIX_LIMIT = 8
_COLORS = {
    "primary_color",
    "background_color",
    "card_color",
    "text_color",
    "color_from",
    "color_to",
}
_ASSETS = {"background_image", "logo", "image"}
BADGES = ("plugins", "commands", "prefix", "version")

_HEX = re.compile(r"#[0-9a-fA-F]{6}")
ASSET_ID = re.compile(r"[0-9a-f]{16}\.webp")
_SECTION_ID = re.compile(r"(?:plugin:[^\x00-\x1f\ud800-\udfff]{1,200}|custom:[\w-]{1,64}|misc)")
_ITEM_ID = re.compile(r"[\w-]{1,64}")
# 控制字符、会打乱文字方向的字符，以及写文件和渲染时会报错的落单代理字符
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069\ud800-\udfff]")


class LayoutError(ValueError):
    """内容不是帮助菜单的排版。"""


def default_layout() -> dict[str, Any]:
    return {
        "version": LAYOUT_VERSION,
        "sections": [],
        "hidden_commands": [],
        "shown_commands": [],
        "hidden_plugins": [],
        "command_overrides": {},
        "custom_commands": [],
        "header": deepcopy(DEFAULT_HEADER),
        "theme": deepcopy(DEFAULT_THEME),
    }


def clean_text(value: Any, limit: int, *, multiline: bool = False) -> str:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        value = str(value)
    if not isinstance(value, str):
        return ""
    text = _CONTROL.sub("", value.replace("\r\n", "\n"))
    if not multiline:
        text = " ".join(text.split())
    return text.strip()[:limit].rstrip()


def _strings(value: Any, limit: int, size: int) -> list[str]:
    """去空、去重并保持顺序。"""
    if not isinstance(value, list):
        return []
    seen: dict[str, None] = {}
    for item in value:
        if text := clean_text(item, size):
            seen.setdefault(text)
        if len(seen) >= limit:
            break
    return list(seen)


def _is_number(value: Any) -> bool:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:  # 大到放不进浮点数的整数
        return False


def _option(key: str, value: Any, default: Any) -> tuple[Any, bool]:
    """返回 (可用的值, 原值是否合法)。"""
    if key in _CHOICES:
        valid = isinstance(value, str) and value in _CHOICES[key]
        return (value if valid else default), valid
    if key in _RANGES:
        if not _is_number(value):
            return default, False
        low, high = _RANGES[key]
        return max(low, min(high, round(value))), low <= value <= high
    if key in _COLORS:
        valid = isinstance(value, str) and (not value or bool(_HEX.fullmatch(value)))
        return (value.lower() if valid else ""), valid
    if key in _ASSETS:
        valid = isinstance(value, str) and (not value or bool(ASSET_ID.fullmatch(value)))
        return (value if valid else ""), valid
    if key == "badges":
        valid = isinstance(value, list)
        return ([x for x in BADGES if x in value] if valid else list(default)), valid
    if isinstance(default, bool):
        return (value, True) if isinstance(value, bool) else (default, False)
    if not isinstance(value, str):
        return default, False
    if key == "command_prefix":
        # 前缀可能以空格结尾，不能去掉首尾空白
        return _CONTROL.sub("", value).replace("\n", "")[:_PREFIX_LIMIT], True
    return clean_text(value, _TEXT_LIMITS[key], multiline=key in ("subtitle", "footer")), True


def _options(raw: Any, defaults: dict[str, Any], warnings: list[str], label: str) -> dict[str, Any]:
    result = deepcopy(defaults)
    if not isinstance(raw, dict):
        if raw is not None:
            warnings.append(f"{label}格式不对，已使用默认值")
        return result
    for key, default in defaults.items():
        if key in raw:
            result[key], valid = _option(key, raw[key], default)
            if not valid:
                warnings.append(f"{label}里的 {key} 不合法，已修正")
    return result


def _color(value: Any) -> int | str | None:
    """板块颜色：整数表示主题色板里的第几个，也可以是 #rrggbb。"""
    if isinstance(value, int) and not isinstance(value, bool) and 0 <= value < 1000:
        return value
    if isinstance(value, str) and _HEX.fullmatch(value):
        return value.lower()
    return None


def _sections(raw: Any, warnings: list[str]) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        if raw is not None:
            warnings.append("板块列表格式不对，已恢复自动排版")
        return []
    result: list[dict[str, Any]] = []
    seen: set[str] = set()
    claimed: set[str] = set()
    for item in raw[:MAX_SECTIONS]:
        section_id = item.get("id") if isinstance(item, dict) else None
        if not isinstance(section_id, str) or not _SECTION_ID.fullmatch(section_id) or section_id in seen:
            warnings.append("有一个板块缺少有效的编号，已跳过")
            continue
        seen.add(section_id)
        commands = [x for x in _strings(item.get("commands"), MAX_REFS, 300) if x not in claimed]
        claimed.update(commands)
        title = clean_text(item.get("title"), 60)
        if not title and section_id.startswith("custom:"):
            title = "新板块"
        column = item.get("column")
        pinned = isinstance(column, int) and not isinstance(column, bool) and 0 <= column < _RANGES["columns"][1]
        span = item.get("span")
        result.append(
            {
                "id": section_id,
                "title": title,
                "subtitle": clean_text(item.get("subtitle"), 120),
                "icon": clean_text(item.get("icon"), 24),
                "color": _color(item.get("color")),
                "span": span if span in ("auto", "normal", "full") else "auto",
                "column": column if pinned else None,
                "commands": commands,
            }
        )
    return result


def _command_fields(raw: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": clean_text(raw.get("name"), 80),
        "aliases": _strings(raw.get("aliases"), 30, 80),
        "desc": clean_text(raw.get("desc"), 400),
    }


def _overrides(raw: Any, warnings: list[str]) -> dict[str, dict[str, Any]]:
    if not isinstance(raw, dict):
        if raw is not None:
            warnings.append("指令文案格式不对，已忽略")
        return {}
    result: dict[str, dict[str, Any]] = {}
    for key, value in list(raw.items())[:MAX_REFS]:
        ref = clean_text(key, 300)
        if not ref or not isinstance(value, dict):
            continue
        fields = _command_fields(value)
        # 没写的字段继续跟随插件本身；名称不能改成空的
        kept = {name: fields[name] for name in ("aliases", "desc") if value.get(name) is not None}
        if fields["name"]:
            kept["name"] = fields["name"]
        if kept:
            result[ref] = kept
    return result


def _custom_commands(raw: Any, warnings: list[str]) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        if raw is not None:
            warnings.append("自定义指令格式不对，已忽略")
        return []
    result: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw[:MAX_CUSTOM]:
        item_id = item.get("id") if isinstance(item, dict) else None
        if not isinstance(item_id, str) or not _ITEM_ID.fullmatch(item_id) or item_id in seen:
            warnings.append("有一条自定义指令缺少有效的编号，已跳过")
            continue
        fields = _command_fields(item)
        if not fields["name"]:
            warnings.append("有一条自定义指令没有名称，已跳过")
            continue
        seen.add(item_id)
        section = item.get("section")
        valid = isinstance(section, str) and _SECTION_ID.fullmatch(section)
        result.append({"id": item_id, **fields, "section": section if valid else MISC_SECTION})
    return result


def normalize_layout(raw: Any) -> tuple[dict[str, Any], list[str]]:
    """把任意输入整理成合法的排版，返回排版和修正说明。"""
    if not isinstance(raw, dict):
        raise LayoutError("内容不是排版配置")
    if not set(raw) & (set(default_layout()) - {"version"}):
        raise LayoutError("文件里没有排版内容")
    version = raw.get("version", LAYOUT_VERSION)
    if _is_number(version) and version > LAYOUT_VERSION:
        raise LayoutError("这份排版来自更新版本的插件，请先升级本插件")
    warnings: list[str] = []
    hidden = _strings(raw.get("hidden_commands"), MAX_REFS, 300)
    hidden_set = set(hidden)
    shown = [x for x in _strings(raw.get("shown_commands"), MAX_REFS, 300) if x not in hidden_set]
    layout = {
        "version": LAYOUT_VERSION,
        "sections": _sections(raw.get("sections"), warnings),
        "hidden_commands": hidden,
        "shown_commands": shown,
        "hidden_plugins": _strings(raw.get("hidden_plugins"), 1000, 200),
        "command_overrides": _overrides(raw.get("command_overrides"), warnings),
        "custom_commands": _custom_commands(raw.get("custom_commands"), warnings),
        "header": _options(raw.get("header"), DEFAULT_HEADER, warnings, "横幅设置"),
        "theme": _options(raw.get("theme"), DEFAULT_THEME, warnings, "外观设置"),
    }
    return layout, list(dict.fromkeys(warnings))
