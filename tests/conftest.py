"""公共的假数据。核心部分不依赖 AstrBot，test_plugin.py 需要在装有 AstrBot 的环境里跑。"""

from __future__ import annotations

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

from astrbot_plugin_help_menu.core.service import HelpMenu  # noqa: E402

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


def png(color: str = "red", size: tuple[int, int] = (40, 20)) -> bytes:
    output = BytesIO()
    Image.new("RGB", size, color).save(output, "PNG")
    return output.getvalue()


class FakeRenderer:
    """不开浏览器，只记录画了几次。"""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.error: Exception | None = None

    async def render(self, payload, output, font):
        self.calls.append(copy.deepcopy(payload))
        if self.error:
            raise self.error
        return png(), "png"

    async def close(self) -> None:
        pass


@pytest.fixture
def menu(tmp_path):
    result = HelpMenu(
        tmp_path,
        logger,
        image_config={},
        scan=lambda: copy.deepcopy(result.fake_scan),
        host_info=lambda: {"prefix": "/", "version": "v4.30.0"},
        html_render=None,
    )
    result.fake_scan = make_scan()
    result.renderer = FakeRenderer()
    return result
