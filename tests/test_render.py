"""交给文转图服务的内容，以及对返回图片的检查。"""

from __future__ import annotations

import base64
import json
import os
import re
from io import BytesIO

import pytest
from fontTools.ttLib import TTFont
from PIL import Image

from astrbot_plugin_help_menu.core import renderer as module
from astrbot_plugin_help_menu.core.fonts import FontEmbedder
from astrbot_plugin_help_menu.core.logos import logo_key, with_logos
from astrbot_plugin_help_menu.core.schema import default_layout
from astrbot_plugin_help_menu.core.storage import AssetStore
from conftest import logger, make_scan, picture


class Service:
    """假的文转图服务。"""

    def __init__(self, tmp_path, *results) -> None:
        self.path, self.results, self.requests = tmp_path / "t2i.img", list(results), []

    async def __call__(self, template, data, return_url, options):
        assert not return_url
        self.requests.append({"html": data["html"], **options})
        result = self.results.pop(0)
        if isinstance(result, Exception):
            raise result
        self.path.write_bytes(result)
        return str(self.path)


def draw(tmp_path, service, total=10, **output):
    layout = default_layout()
    layout["header"]["title"] = "</script><b>菜单</b>"
    payload = {"scan": make_scan(), "layout": layout, "assets": [], "prefix": "/", "version": ""}
    output = {"format": "auto", "clarity": "auto", "quality": 88, **output}
    return module.Renderer(AssetStore(tmp_path), logger, service).render(payload, output, None, total)


async def test_request(tmp_path):
    service = Service(tmp_path, picture("white"))
    data, suffix = await draw(tmp_path, service)
    assert suffix == "png" and data == picture("white")
    assert not service.path.exists()  # 宿主下载的临时文件用完就删
    (request,) = service.requests
    assert (request["type"], request["quality"], request["device_scale_factor_level"]) == ("png", None, "ultra")
    assert request["viewport_width"] == 820
    html = request["html"]
    assert "</script><b>" not in html
    assert not re.search(r"^\s*(import|export) ", html, re.MULTILINE)
    assert "http://" not in re.sub(r"http://www\.w3\.org/\S+", "", html)  # 不依赖外部资源


async def test_many_commands_use_smaller_output(tmp_path):
    service = Service(tmp_path, picture("white", kind="JPEG"))
    _, suffix = await draw(tmp_path, service, total=400)
    assert suffix == "jpg"
    (request,) = service.requests
    assert (request["type"], request["quality"], request["device_scale_factor_level"]) == ("jpeg", 88, "high")
    assert request["viewport_width"] == 1960


async def test_oversized_image_steps_down(tmp_path, monkeypatch):
    monkeypatch.setattr(module, "MAX_SIDE", 100)
    service = Service(tmp_path, picture("white", (10, 300)), picture("white", (10, 200)), picture("white", (10, 150)))
    await draw(tmp_path, service)
    assert [x["device_scale_factor_level"] for x in service.requests] == ["ultra", "high", "normal"]


async def test_side_margins_are_trimmed(tmp_path):
    page = Image.new("RGB", (2304, 400), "red")  # 画布 820×1.8=1476，页面却有 1280×1.8
    page.paste("white", (414, 0, 414 + 1476, 400))
    output = BytesIO()
    page.save(output, "PNG")
    data, _ = await draw(tmp_path, Service(tmp_path, output.getvalue()))
    with Image.open(BytesIO(data)) as image:
        assert image.size == (1476, 400)
        assert image.getcolors() == [(1476 * 400, (255, 255, 255))]


async def test_rounding_difference_is_not_trimmed(tmp_path):
    data = picture("white", (1478, 10))
    assert (await draw(tmp_path, Service(tmp_path, data)))[0] == data


async def test_background_may_look_like_the_undrawn_color(tmp_path):
    page = Image.new("RGB", (400, 400), module.UNDRAWN)
    page.paste("white", (100, 100, 300, 300))
    output = BytesIO()
    page.save(output, "PNG")
    assert (await draw(tmp_path, Service(tmp_path, output.getvalue())))[1] == "png"


def test_logo_follows_content(tmp_path):
    path = tmp_path / "logo.png"
    path.write_bytes(picture("red", (300, 300)))
    key = logo_key(path)
    os.utime(path, (1, 1))
    assert logo_key(str(path)) == key  # 重新安装但图标没变，不用重画
    (plugin,) = with_logos({"plugins": [{"name": "a", "logo": key}]})["plugins"]
    assert plugin["logo"].startswith("data:image/webp;base64,")
    path.write_bytes(picture("blue"))
    assert logo_key(path) != key
    assert logo_key(None) == logo_key(tmp_path / "没有.png") == ""
    path.write_bytes(b"not an image")
    assert with_logos({"plugins": [{"logo": logo_key(path)}]})["plugins"][0]["logo"] == ""


@pytest.mark.parametrize("result", [b"<html>", picture(module.UNDRAWN), RuntimeError("HTTP 502")])
async def test_bad_results(tmp_path, result):
    with pytest.raises(module.RenderError):
        await draw(tmp_path, Service(tmp_path, result))


def test_fonts_are_cut_to_used_characters(tmp_path, caplog):
    caplog.set_level("INFO")
    embedder = FontEmbedder()
    fonts, problem = embedder.embed("天气 Weather 龘 😀", None)
    assert not problem and not caplog.records, "裁字体不能刷屏"
    assert {x["family"] for x in fonts} >= {"HM Sans", "HM Emoji"}
    assert sum(len(x["data"]) for x in fonts) < 100_000
    codes = set()
    for item in fonts:
        codes |= set(TTFont(BytesIO(base64.b64decode(item["data"]))).getBestCmap())
    assert codes >= set(map(ord, "天气Weather龘😀"))
    assert ord("雨") not in codes
    assert embedder.embed("天气 Weather 龘 😀", None)[0] == fonts

    broken = tmp_path / "坏.ttf"
    broken.write_bytes(b"not a font")
    again, problem = embedder.embed("天气 Weather 龘 😀", broken)
    assert problem and again == fonts


def test_payload_is_json_safe():
    assert json.loads(module.script_json({"a": "</script>\u2028"})) == {"a": "</script>\u2028"}
    assert "<" not in module.script_json("</script>")


async def test_image_too_big_to_open_steps_down(tmp_path, monkeypatch):
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 1000)
    huge = picture("white", (50, 60))
    service = Service(tmp_path, huge, picture("white", (20, 20)))
    await draw(tmp_path, service)
    assert [x["device_scale_factor_level"] for x in service.requests] == ["ultra", "high"]
    with pytest.raises(module.RenderError, match="图片太大"):
        await draw(tmp_path, Service(tmp_path, huge, huge, huge))
