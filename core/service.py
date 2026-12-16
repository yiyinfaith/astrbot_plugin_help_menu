"""帮助菜单的核心流程：取数据、查缓存、渲染、预渲染。"""

from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from PIL import Image

from .merger import fingerprint, text_menu
from .renderer import Renderer
from .storage import AssetStore, FontStore, LayoutStore, layout_assets, write_atomic

FORMATS = ("auto", "png", "webp", "jpeg")
# 同样的内容刚失败过就先不重试，免得每条指令都等到超时
RETRY_AFTER = 60


def _clamp(value: Any, low: float, high: float, default: float) -> float:
    try:
        return max(low, min(high, float(value)))
    except (TypeError, ValueError):
        return default


class HelpMenu:
    def __init__(
        self,
        data_dir: Path,
        logger: Any,
        *,
        image_config: dict[str, Any],
        scan: Callable[[], dict[str, Any]],
        host_info: Callable[[], dict[str, str]],
        html_render: Callable[..., Awaitable[str]],
    ) -> None:
        self._logger = logger
        self._scan = scan
        self._host_info = host_info
        self.store = LayoutStore(data_dir, logger)
        self.assets = AssetStore(data_dir)
        self.fonts = FontStore(data_dir, str(image_config.get("extra_font_dir") or ""))
        self.cache_dir = data_dir / "cache"
        image_format = image_config.get("format")
        self.output = {
            "format": image_format if image_format in FORMATS else "auto",
            "scale": _clamp(image_config.get("scale"), 1, 3, 2),
            "quality": int(_clamp(image_config.get("quality"), 50, 100, 90)),
        }
        engine = image_config.get("engine")
        self.renderer = Renderer(
            self.assets,
            logger,
            html_render,
            engine=engine if engine in ("auto", "browser", "t2i") else "auto",
            auto_install=image_config.get("auto_install_browser") is not False,
        )
        self._lock = asyncio.Lock()
        self._prerender: asyncio.Task | None = None
        self._rendering: set[asyncio.Task] = set()
        self._failed: tuple[str, float, Exception] | None = None
        self._closed = False

    # ---------- 数据 ----------

    @property
    def layout(self) -> dict[str, Any]:
        return self.store.layout

    def scan(self) -> dict[str, Any]:
        return self._scan()

    def host_info(self) -> dict[str, str]:
        return self._host_info()

    def _snapshot(self) -> tuple[dict[str, Any], Path | None, str]:
        scan = self.scan()
        theme, header = self.layout["theme"], self.layout["header"]
        # 没用到插件图标时不带上，换图标也就不会触发重新渲染
        wanted = {x["id"] for x in self.layout["sections"] if x["icon"] == "logo"}
        for plugin in scan["plugins"]:
            if theme["icon_style"] != "logo" and f"plugin:{plugin['name']}" not in wanted:
                plugin["logo"] = ""
        info = self.host_info()
        payload = {
            "scan": scan,
            "layout": self.layout,
            "assets": [name for name in layout_assets(self.layout) if self.assets.path(name)],
            "prefix": info["prefix"] if "prefix" in header["badges"] else "",
            "version": info["version"] if "version" in header["badges"] else "",
        }
        font = self.fonts.path(theme["font"])
        return payload, font, fingerprint(payload, self.output, font)

    def _find_cache(self, key: str) -> Path | None:
        return next((x for x in self.cache_dir.glob(f"help-{key}.*") if x.is_file()), None)

    # ---------- 出图 ----------

    def cached(self) -> Path | None:
        """内容没变且图片还在时返回缓存，不会触发渲染。"""
        return self._find_cache(self._snapshot()[2])

    async def image(self, *, force: bool = False) -> Path:
        """返回最新的帮助图。指纹没变直接用缓存，变了或 force 时重新渲染。"""
        if not force and (path := self.cached()):
            return path
        started = time.monotonic()
        async with self._lock:
            payload, font, key = self._snapshot()
            path = self._find_cache(key)
            if path and (not force or _modified_after(path, started)):
                return path  # 等锁期间别人已经画好了
            if not force and self._failed and self._failed[0] == key:
                if time.monotonic() - self._failed[1] < RETRY_AFTER:
                    raise self._failed[2]
            try:
                data, suffix = await self.renderer.render(payload, self.output, font)
            except Exception as exc:
                self._failed = (key, time.monotonic(), exc)
                raise
            self._failed = None
            path = self.cache_dir / f"help-{key}.{suffix}"
            await asyncio.to_thread(write_atomic, path, data)
            self._logger.info(
                f"[帮助菜单] 帮助图已生成：{len(data) / 1024 / 1024:.1f} MB，用时 {time.monotonic() - started:.1f} 秒"
            )
            await asyncio.to_thread(self._clean_cache, path)
            return path

    def _clean_cache(self, current: Path) -> None:
        """只留最近两张：刚被替换的那张可能还在发送。"""
        others = [x for x in self.cache_dir.glob("help-*") if x != current]
        others.sort(key=lambda x: x.stat().st_mtime, reverse=True)
        for path in others[1:]:
            path.unlink(missing_ok=True)

    def schedule(self, delay: float = 2.0) -> None:
        """稍后在后台把图画好。短时间内多次调用只画一次。"""
        if self._closed:
            return
        if self._prerender and not self._prerender.done():
            self._prerender.cancel()
        self._prerender = asyncio.create_task(self._run_prerender(delay))

    async def _run_prerender(self, delay: float) -> None:
        await asyncio.sleep(delay)
        try:
            # 已经开始渲染就让它画完，后面的改动会再触发一次
            task = asyncio.create_task(self.image())
            self._rendering.add(task)
            task.add_done_callback(self._rendering.discard)
            task.add_done_callback(lambda done: done.cancelled() or done.exception())
            await asyncio.shield(task)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self._logger.warning(f"[帮助菜单] 预渲染失败：{exc}")

    def text(self) -> str:
        return text_menu(self.scan(), self.layout)

    def save(self, raw: Any) -> list[str]:
        warnings = self.store.save(raw)
        self.assets.prune(set(layout_assets(self.layout)))
        return warnings

    async def close(self) -> None:
        self._closed = True
        if self._prerender and not self._prerender.done():
            self._prerender.cancel()
            await asyncio.gather(self._prerender, return_exceptions=True)
        await self.renderer.close()
        for task in self._rendering:
            task.cancel()


def _modified_after(path: Path, started: float) -> bool:
    age = time.time() - path.stat().st_mtime
    return age < time.monotonic() - started


def image_info(path: Path) -> dict[str, Any]:
    with Image.open(path) as image:
        width, height = image.size
    return {"width": width, "height": height, "size": path.stat().st_size}
