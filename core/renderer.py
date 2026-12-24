"""把画布渲染成图片：页面、样式、脚本、字体和图片合成一个 HTML，交给 AstrBot 的文转图服务。"""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Awaitable, Callable
from io import BytesIO
from pathlib import Path
from typing import Any

from PIL import Image

from .fonts import FontEmbedder
from .logos import with_logos
from .merger import CANVAS_DIR
from .storage import AssetStore

SCRIPTS = ("icons.js", "art.js", "resolve.js", "canvas.js", "render.js")
TIMEOUT = 150
# 文转图服务支持的三档清晰度和对应的倍数
LEVELS = {"normal": 1, "high": 1.3, "ultra": 1.8}
# 指令不多时用最高清晰度和 PNG；很多时降一档并用 JPEG，避免图片太大、发送很慢
MANY_COMMANDS = 150
# 超过这个大小就降一档清晰度重画，很多聊天软件显示不了这么大的图
MAX_SIDE = 16_000
MAX_BYTES = 10 * 1024 * 1024
# 页面脚本画好之前的底色。成图里全是这个颜色，说明脚本没有跑起来
UNDRAWN = (255, 0, 254)
# 模板里带上这个标识，宿主就不会再塞入用不到的代码高亮脚本
TEMPLATE = "<!-- astrbot-t2i-shiki-runtime -->{{ html | safe }}"


class RenderError(RuntimeError):
    """图片没能生成。"""


def script_json(value: Any) -> str:
    """嵌进 <script> 的 JSON，防止文字里的 </script> 提前结束脚本。"""
    return json.dumps(value, ensure_ascii=False).replace("<", "\\u003c").replace("\u2028", "\\u2028")


def page_html(data: dict[str, Any]) -> str:
    scripts = []
    for name in SCRIPTS:
        code = (CANVAS_DIR / name).read_text(encoding="utf-8")
        code = re.sub(r"^import .*;$", "", code, flags=re.MULTILINE)
        scripts.append(re.sub(r"^export ", "", code, flags=re.MULTILINE))
    css = (CANVAS_DIR / "canvas.css").read_text(encoding="utf-8")
    undrawn = "#{:02x}{:02x}{:02x}".format(*UNDRAWN)
    # 用普通脚本而不是模块：同步执行完才算页面加载完成，服务端不会截到半成品
    return (
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
        f"<style>html,body{{margin:0}}html{{background:{undrawn}}}{css}</style></head><body>"
        f"<script>window.HELP_MENU = {script_json(data)};</script>"
        f"<script>(() => {{{''.join(scripts)}}})();</script></body></html>"
    )


def page_width(layout: dict[str, Any], total: int) -> int:
    """画布宽度，算法和 resolve.js 的 gridSize 一致。"""
    theme = layout["theme"]
    if theme["columns"]:
        return theme["width"]
    columns = next(count for limit, count in ((24, 2), (130, 3), (260, 4), (400, 5), (float("inf"), 6)) if total <= limit)
    return 80 + columns * 360 + (columns - 1) * theme["gap"]


def inspect(data: bytes) -> tuple[str, int]:
    """检查服务返回的内容，返回 (扩展名, 最长边)。"""
    try:
        with Image.open(BytesIO(data)) as image:
            suffix = {"PNG": "png", "JPEG": "jpg"}[image.format]
            side = max(image.size)
            image.draft("RGB", (image.width // 8, image.height // 8))
            extremes = image.convert("RGB").getextrema()
    except Image.DecompressionBombError:
        return "", MAX_SIDE + 1  # 像素多到 Pillow 不肯打开，按太大处理，降一档重画
    except Exception as exc:
        raise RenderError("文转图服务返回的不是图片") from exc
    # 看整张图而不是一个点：用户自己选的背景色也可能接近这个颜色
    if all(abs(value - want) < 12 for channel, want in zip(extremes, UNDRAWN, strict=True) for value in channel):
        raise RenderError("文转图服务没能执行页面脚本，可能是服务的浏览器版本太旧")
    return suffix, side


def trim(data: bytes, width: int, quality: int) -> bytes:
    """旧版文转图服务的页面最窄 1280，栏数少时两侧会多出空边。画布在页面正中，裁掉两侧即可。"""
    with Image.open(BytesIO(data)) as image:
        if image.width <= width + 2:  # 差一两个像素是取整误差
            return data
        left = (image.width - width) // 2
        output = BytesIO()
        image.crop((left, 0, left + width, image.height)).save(output, image.format, quality=quality)
    return output.getvalue()


class Renderer:
    def __init__(self, assets: AssetStore, logger: Any, html_render: Callable[..., Awaitable[str]]) -> None:
        self._assets = assets
        self._logger = logger
        self._html_render = html_render
        self._fonts = FontEmbedder()

    async def render(self, payload: dict[str, Any], output: dict[str, Any], font: Path | None, total: int) -> tuple[bytes, str]:
        """返回 (图片, 扩展名)。payload["assets"] 是图片名列表，total 是图上的指令数。"""
        html = await asyncio.to_thread(self._build, payload, font)
        many = total > MANY_COMMANDS
        level = output["clarity"] if output["clarity"] in LEVELS else ("high" if many else "ultra")
        kind = output["format"] if output["format"] in ("png", "jpeg") else ("jpeg" if many else "png")
        width = page_width(payload["layout"], total)
        options = {"type": kind, "full_page": True, "viewport_width": width}
        # PNG 不能带 quality，默认选项里又有，只能显式置空
        options["quality"] = output["quality"] if kind == "jpeg" else None
        while True:
            data = await self._request(html, {**options, "device_scale_factor_level": level})
            suffix, side = await asyncio.to_thread(inspect, data)
            if not suffix and level == "normal":
                raise RenderError("图片太大，请增加栏数或减少显示的指令")
            if (side <= MAX_SIDE and len(data) <= MAX_BYTES) or level == "normal":
                return await asyncio.to_thread(trim, data, round(width * LEVELS[level]), output["quality"]), suffix
            level = "normal" if level == "high" else "high"

    def _build(self, payload: dict[str, Any], font: Path | None) -> str:
        images = {name: self._assets.data_url(name) for name in payload["assets"]}
        # 画布里固定的几个字也要算进去
        text = json.dumps(payload, ensure_ascii=False) + "个插件条指令前缀管理未分类AstrBot+0123456789"
        fonts, problem = self._fonts.embed(text, font)
        if problem:
            self._logger.warning(f"[帮助菜单] 上传的字体无法使用，已改用默认字体：{problem}")
        return page_html({**payload, "scan": with_logos(payload["scan"]), "assets": images, "fonts": fonts})

    async def _request(self, html: str, options: dict[str, Any]) -> bytes:
        try:
            async with asyncio.timeout(TIMEOUT):
                path = Path(await self._html_render(TEMPLATE, {"html": html}, return_url=False, options=options))
        except TimeoutError as exc:
            raise RenderError("文转图服务超时") from exc
        except Exception as exc:
            raise RenderError(f"文转图服务出错：{str(exc).strip()[:200] or type(exc).__name__}") from exc
        try:
            return await asyncio.to_thread(path.read_bytes)
        finally:
            path.unlink(missing_ok=True)
