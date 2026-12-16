"""真的打开浏览器出图；没有可用的浏览器时跳过。"""

from __future__ import annotations

from io import BytesIO

import pytest
from PIL import Image

from astrbot_plugin_help_menu.core import renderer as module
from astrbot_plugin_help_menu.core.schema import default_layout
from astrbot_plugin_help_menu.core.storage import AssetStore
from conftest import command, logger, plugin


def payload(count: int) -> dict:
    commands = [command(f"a/{x}", f"指令{x}", desc="这是一段说明文字") for x in range(count)]
    layout = default_layout()
    layout["theme"]["background_color"] = "#ffffff"
    return {"scan": {"plugins": [plugin("a", "演示", *commands)]}, "layout": layout, "assets": [], "prefix": "/", "version": ""}


async def draw(tmp_path, count, **output):
    renderer = module.Renderer(AssetStore(tmp_path), logger, None, engine="browser", auto_install=False)
    try:
        data, suffix = await renderer.render(payload(count), {"format": "auto", "scale": 2, "quality": 90, **output}, None)
    except module.RenderError as exc:
        pytest.skip(f"没有可用的浏览器：{exc}")
    finally:
        await renderer.close()
    image = Image.open(BytesIO(data))
    return image.convert("RGB"), suffix


@pytest.mark.parametrize("scale", [1, 1.5, 2])
async def test_long_image_has_no_blank_strip(tmp_path, scale):
    image, _ = await draw(tmp_path, 300, scale=scale)
    assert image.height > module.STRIP_HEIGHT * scale
    edge = image.crop((0, 0, 1, image.height))
    assert min(low for low, _ in edge.getextrema()) > 200  # 左边缘从头到尾都是浅色背景，没有黑块


async def test_huge_image_is_limited(tmp_path, monkeypatch):
    monkeypatch.setattr(module, "MAX_PIXELS", 3_000_000)
    image, suffix = await draw(tmp_path, 120)
    assert 2_000_000 < image.width * image.height <= 3_000_000
    assert suffix == "png"
    monkeypatch.setattr(module, "AUTO_PNG_PIXELS", 1_000_000)
    _, suffix = await draw(tmp_path, 120)
    assert suffix == "jpg"


def test_fit_scale():
    assert module.fit_scale(1200, 2000, 2) == 2
    assert module.fit_scale(2340, 6173, 2) == 1.45
    assert module.fit_scale(1200, 20000, 2) == 0.8
