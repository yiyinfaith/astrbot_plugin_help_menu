"""公共的假数据。核心部分不依赖 AstrBot，test_plugin.py 需要在装有 AstrBot 的环境里跑。"""

from __future__ import annotations

import asyncio
import copy
import logging
import sys
from io import BytesIO
from pathlib import Path
from typing import Any

import pytest
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT.parent))

from astrbot_plugin_help_menu.core.service import HelpMenu

logger = logging.getLogger("help_menu_test")


def command(ref: str, name: str, *, admin: bool = False, desc: str = "说明") -> dict[str, Any]:
    return {"ref": ref, "name": name, "aliases": [], "desc": desc, "admin": admin}


def plugin(name: str, title: str, *commands: dict[str, Any]) -> dict[str, Any]:
    return {"name": name, "title": title, "logo": "", "commands": list(commands)}


def make_scan() -> dict[str, Any]:
    return {
        "plugins": [
            plugin("weather", "天气", command("weather/now", "天气"), command("weather/week", "一周天气")),
            plugin("music", "点歌", command("music/play", "点歌"), command("music/ban", "禁歌", admin=True)),
        ]
    }


def picture(color: str = "red", size: tuple[int, int] = (40, 20), kind: str = "PNG") -> bytes:
    output = BytesIO()
    Image.new("RGB", size, color).save(output, kind)
    return output.getvalue()


class FakeRenderer:
    """不联网，只记录画了几次。hold 可以让它停在半路。"""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.finished = 0
        self.error: Exception | None = None
        self.hold: asyncio.Event | None = None

    async def render(self, payload, output, font, total):
        self.calls.append(copy.deepcopy(payload))
        if self.hold:
            await self.hold.wait()
        if self.error:
            raise self.error
        self.finished += 1
        return picture(), "png"


def make_menu(data_dir: Path) -> HelpMenu:
    menu = HelpMenu(
        data_dir,
        logger,
        image_config={},
        scan=lambda: copy.deepcopy(menu.fake_scan),
        host_info=lambda: {"prefix": "/", "version": "v4.30.0"},
        html_render=None,
    )
    menu.fake_scan = make_scan()
    menu.renderer = FakeRenderer()
    return menu


@pytest.fixture
def menu(tmp_path):
    return make_menu(tmp_path)
