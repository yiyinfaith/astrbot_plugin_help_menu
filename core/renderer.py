"""把画布渲染成图片。

首选本机 Chromium（Playwright）：尺寸、字体和清晰度都可控，页面资源全部来自本地。
本机浏览器用不了时改用 AstrBot 自带的 html_render。
"""

from __future__ import annotations

import asyncio
import base64
import json
import math
import re
import shutil
import sys
from collections.abc import Awaitable, Callable
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

from PIL import Image, ImageChops

from .merger import CANVAS_DIR, CODE_FILES
from .storage import FONT_TYPES, AssetStore

ORIGIN = "http://help-menu.local"
PAGE_TIMEOUT = 60_000
IDLE_SECONDS = 180
STRIP_HEIGHT = 1800
# WebP 单边上限是 16383，聊天软件对更长的图支持也不好
MAX_SIDE = 16_000
# 指令特别多时限制总像素，避免图片有十几 MB、发送很慢
MAX_PIXELS = 32_000_000
# 格式选「自动」时，PNG 超过这个大小就改用 JPEG；像素很多时肯定会超过，不必先压一遍
AUTO_PNG_BYTES = 4 * 1024 * 1024
AUTO_PNG_PIXELS = 20_000_000
# 文转图页面的底色，用来判断画布边界
T2I_MARGIN = "#ff00fe"
_MIME = {
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".woff2": "font/woff2",
}
_BROWSER_NAMES = ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable")


class RenderError(RuntimeError):
    """图片没能生成。"""


def _script_json(value: Any) -> str:
    """嵌进 <script> 的 JSON，防止文字里的 </script> 提前结束脚本。"""
    return json.dumps(value, ensure_ascii=False).replace("<", "\\u003c").replace("\u2028", "\\u2028")


class BrowserPool:
    """共用一个浏览器进程，闲置一段时间后自动关闭以释放内存。"""

    def __init__(self, logger: Any, *, auto_install: bool) -> None:
        self._logger = logger
        self._auto_install = auto_install
        self._playwright: Any = None
        self._browser: Any = None
        self._lock = asyncio.Lock()
        self._idle: asyncio.TimerHandle | None = None
        self._closing: asyncio.Task | None = None
        self._users = 0
        self._closed = False

    async def _launch(self) -> Any:
        from playwright.async_api import async_playwright

        if self._playwright is None:
            self._playwright = await async_playwright().start()
        chromium = self._playwright.chromium
        # 只加载插件自己的页面且拦截全部外部请求，容器里以 root 运行时必须关闭沙箱
        common = {"headless": True, "args": ["--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars"]}
        options: list[dict[str, Any]] = [{}]
        options += [{"executable_path": path} for name in _BROWSER_NAMES if (path := shutil.which(name))]
        options += [{"channel": "chrome"}, {"channel": "msedge"}]
        first_error: Exception | None = None
        for option in options:
            try:
                return await chromium.launch(**common, **option)
            except Exception as exc:
                first_error = first_error or exc
        if self._auto_install and "Executable doesn't exist" in str(first_error):
            self._auto_install = False
            await self._install()
            return await chromium.launch(**common)
        raise first_error or RenderError("没有可用的浏览器")

    async def _install(self) -> None:
        self._logger.info("[帮助菜单] 没有找到 Chromium，正在下载（只需一次）……")
        process = await asyncio.create_subprocess_exec(
            *(sys.executable, "-m", "playwright", "install", "chromium"),
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            _, error = await asyncio.wait_for(process.communicate(), timeout=600)
        except BaseException:
            if process.returncode is None:
                process.kill()
                await process.wait()
            raise
        if process.returncode:
            raise RenderError(f"下载 Chromium 失败：{error.decode('utf-8', 'ignore')[-300:]}")

    async def acquire(self) -> Any:
        async with self._lock:
            if self._closed:
                raise RenderError("插件正在停用")
            if self._idle:
                self._idle.cancel()
                self._idle = None
            if self._browser is None or not self._browser.is_connected():
                self._browser = await self._launch()
            self._users += 1
            return self._browser

    def release(self) -> None:
        self._users -= 1
        if self._users == 0 and not self._closed:
            loop = asyncio.get_running_loop()
            self._idle = loop.call_later(IDLE_SECONDS, self._start_idle_close)

    def _start_idle_close(self) -> None:
        self._idle = None
        self._closing = asyncio.ensure_future(self._close_if_idle())

    async def _close_if_idle(self) -> None:
        async with self._lock:
            if self._users == 0:
                await self._shutdown()

    async def _shutdown(self) -> None:
        browser, playwright = self._browser, self._playwright
        self._browser = self._playwright = None
        for stop in (browser and browser.close, playwright and playwright.stop):
            if stop:
                try:
                    await stop()
                except Exception:
                    pass

    async def close(self) -> None:
        self._closed = True
        if self._idle:
            self._idle.cancel()
            self._idle = None
        async with self._lock:
            await self._shutdown()


class Renderer:
    def __init__(
        self,
        assets: AssetStore,
        logger: Any,
        html_render: Callable[..., Awaitable[str]],
        *,
        engine: str = "auto",
        auto_install: bool = True,
    ) -> None:
        self._assets = assets
        self._logger = logger
        self._html_render = html_render
        self._engine = engine
        self._pool = BrowserPool(logger, auto_install=auto_install)
        # 长图很占内存，同一时间只画一张
        self._slot = asyncio.Semaphore(1)

    async def render(self, payload: dict[str, Any], output: dict[str, Any], font: Path | None) -> tuple[bytes, str]:
        """返回 (图片, 扩展名)。payload["assets"] 是图片名列表。"""
        async with self._slot:
            errors: list[str] = []
            if self._engine != "t2i":
                try:
                    image = await self._with_browser(payload, output["scale"], font)
                    return await asyncio.to_thread(encode, image, output)
                except Exception as exc:
                    errors.append(f"本机浏览器：{_brief(exc)}")
                    self._logger.warning(f"[帮助菜单] 本机浏览器出图失败：{_brief(exc)}")
            if self._engine != "browser":
                try:
                    image = await self._with_t2i(payload)
                    return await asyncio.to_thread(encode, image, output)
                except Exception as exc:
                    errors.append(f"AstrBot 文转图：{_brief(exc)}")
            raise RenderError("；".join(errors))

    async def _with_browser(self, payload: dict[str, Any], scale: float, font: Path | None) -> Image.Image:
        browser = await self._pool.acquire()
        context = None
        try:
            context = await browser.new_context(
                viewport={"width": 1600, "height": STRIP_HEIGHT},
                color_scheme="light",
                service_workers="block",
            )
            await context.route("**/*", lambda route: self._serve(route, font))
            page = await context.new_page()
            page.set_default_timeout(PAGE_TIMEOUT)
            data = {**payload, "assets": {name: f"{ORIGIN}/asset/{name}" for name in payload["assets"]}}
            if font:
                data["fontUrl"] = f"{ORIGIN}/font"
            await page.add_init_script(f"window.HELP_MENU = {_script_json(data)};")
            await page.goto(f"{ORIGIN}/render.html", wait_until="load", timeout=PAGE_TIMEOUT)
            await page.wait_for_function("window.HELP_MENU_READY", timeout=PAGE_TIMEOUT)
            info = await page.evaluate("window.HELP_MENU_READY")
            if info.get("error"):
                raise RenderError(info["error"])
            if not info["fontOk"]:
                self._logger.warning("[帮助菜单] 上传的字体无法使用，已改用默认字体")
            width, height = info["width"], info["height"]
            await page.set_viewport_size({"width": width, "height": STRIP_HEIGHT})
            return await self._capture(page, width, height, fit_scale(width, height, scale))
        finally:
            if context is not None:
                try:
                    await context.close()
                except Exception:
                    pass
            self._pool.release()

    async def _serve(self, route: Any, font: Path | None) -> None:
        """页面的请求全部从本地文件应答，其他地址一律拦截。"""
        url = route.request.url
        path = unquote(urlsplit(url).path).lstrip("/")
        file, mime = None, None
        if url.startswith(f"{ORIGIN}/"):
            if path == "font":
                file, mime = font, FONT_TYPES.get(font.suffix.lower()) if font else None
            elif path.startswith("asset/"):
                file, mime = self._assets.path(path[6:]), "image/webp"
            elif path in CODE_FILES or re.fullmatch(r"fonts/[\w-]+\.woff2", path):
                file = CANVAS_DIR / path
                mime = _MIME[file.suffix]
        if file is None or not file.is_file():
            await route.abort()
            return
        body = await asyncio.to_thread(file.read_bytes)
        await route.fulfill(status=200, body=body, content_type=mime or "application/octet-stream")

    async def _capture(self, page: Any, width: int, height: int, scale: float) -> Image.Image:
        """分段截图再拼起来：一次截太长会超过浏览器的纹理上限，后半截变空白。"""
        result = Image.new("RGB", (round(width * scale), round(height * scale)))
        cdp = await page.context.new_cdp_session(page)

        def paste(shot: str, top: int) -> None:
            with Image.open(BytesIO(base64.b64decode(shot))) as strip:
                result.paste(strip.convert("RGB"), (0, round(top * scale)))

        # 加长页面，保证每一段都能滚到准确的位置
        await page.evaluate("document.body.style.paddingBottom = '2000px'")
        for top in range(0, height, STRIP_HEIGHT):
            await page.evaluate("(top) => window.scrollTo(0, top)", top)
            # clip 以整个页面为坐标，scale 是真正按这个倍率绘制，不是放大；optimizeForSpeed 只影响中间图片的压缩率
            clip = {"x": 0, "y": top, "width": width, "height": min(STRIP_HEIGHT, height - top), "scale": scale}
            shot = await cdp.send("Page.captureScreenshot", {"format": "png", "clip": clip, "optimizeForSpeed": True})
            await asyncio.to_thread(paste, shot["data"], top)
        return result

    async def _with_t2i(self, payload: dict[str, Any]) -> Image.Image:
        """把页面、样式、脚本和图片合成一个 HTML 交给 AstrBot 的文转图服务。"""
        data = {**payload, "assets": {name: self._assets.data_url(name) for name in payload["assets"]}}
        html = await asyncio.to_thread(standalone_html, data)
        # 模板里带上这个标识，宿主就不会再塞入用不到的代码高亮脚本
        template = "<!-- astrbot-t2i-shiki-runtime -->{{ html | safe }}"
        path = await asyncio.wait_for(
            self._html_render(template, {"html": html}, return_url=False, options={"type": "png", "full_page": True}),
            timeout=90,
        )
        with Image.open(path) as source:
            image = source.convert("RGB")
        return await asyncio.to_thread(trim, image)

    async def close(self) -> None:
        await self._pool.close()


def standalone_html(data: dict[str, Any]) -> str:
    scripts = []
    for name in ("icons.js", "resolve.js", "canvas.js", "render.js"):
        code = (CANVAS_DIR / name).read_text(encoding="utf-8")
        code = re.sub(r"^import .*;$", "", code, flags=re.M)
        scripts.append(re.sub(r"^export ", "", code, flags=re.M))
    css = (CANVAS_DIR / "canvas.css").read_text(encoding="utf-8")
    return (
        f'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>html,body{{margin:0}}html{{background:{T2I_MARGIN}}}'
        f"{css}</style></head><body><script>window.HELP_MENU = {_script_json(data)};</script>"
        f'<script type="module">{"".join(scripts)}</script></body></html>'
    )


def fit_scale(width: int, height: int, scale: float) -> float:
    """不超过像素上限的最大倍率，取 0.05 的整数倍，让分段的接缝落在整数像素上。"""
    limit = min(MAX_SIDE / max(width, height), (MAX_PIXELS / (width * height)) ** 0.5)
    return scale if limit >= scale else max(0.05, math.floor(limit * 20) / 20)


def trim(image: Image.Image) -> Image.Image:
    """服务端窗口可能比画布大，裁掉右侧和底部露出来的页面底色。"""
    margin = Image.new("RGB", image.size, T2I_MARGIN)
    box = ImageChops.difference(image, margin).getbbox()
    return image.crop((0, 0, box[2], box[3])) if box else image


def encode(image: Image.Image, output: dict[str, Any]) -> tuple[bytes, str]:
    ratio = min(MAX_SIDE / max(image.size), (MAX_PIXELS / (image.width * image.height)) ** 0.5)
    if ratio < 1:
        size = (max(1, round(image.width * ratio)), max(1, round(image.height * ratio)))
        image = image.resize(size, Image.Resampling.LANCZOS)
    kind = output["format"]
    if kind == "png" or (kind == "auto" and image.width * image.height <= AUTO_PNG_PIXELS):
        buffer = BytesIO()
        image.save(buffer, "PNG", compress_level=6)
        if kind == "png" or buffer.tell() <= AUTO_PNG_BYTES:
            return buffer.getvalue(), "png"
    buffer = BytesIO()
    if kind == "webp":
        image.save(buffer, "WEBP", quality=output["quality"], method=3)
        return buffer.getvalue(), "webp"
    image.save(buffer, "JPEG", quality=output["quality"], subsampling=0, optimize=True)
    return buffer.getvalue(), "jpg"


def _brief(exc: BaseException) -> str:
    text = str(exc).strip() or type(exc).__name__
    return text.splitlines()[0][:300]
