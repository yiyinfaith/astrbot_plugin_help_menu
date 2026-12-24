"""帮助菜单的核心流程：取数据、比较指纹、决定什么时候出图。"""

from __future__ import annotations

import asyncio
import time
from collections import deque
from collections.abc import Awaitable, Callable
from io import BytesIO
from pathlib import Path
from typing import Any

from PIL import Image

from .merger import compact, fingerprint, text_menu
from .renderer import LEVELS, Renderer, RenderError
from .storage import AssetStore, FontStore, LayoutStore, layout_assets, write_atomic

FORMATS = ("auto", "png", "jpeg")
# 同样的内容刚失败过就先不重试，免得每条指令都等到超时
RETRY_AFTER = 60
# 出图失败后在后台自动重试的次数，间隔逐次加倍。比如服务器重启时文转图服务还没起来
MAX_RETRIES = 5
# 宿主先发出“插件已停用”的通知，随后才改插件状态，等一会儿再看指令列表
SETTLE_SECONDS = 1
# 插件变动后安静这么久才出图；最近自动出图越频繁，等得越久
QUIET_SECONDS = 5
MAX_QUIET_SECONDS = 120
BUSY_WINDOW = 600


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
        self.scan = scan
        self.host_info = host_info
        self.store = LayoutStore(data_dir, logger)
        self.assets = AssetStore(data_dir)
        self.fonts = FontStore(data_dir)
        self.cache_dir = data_dir / "cache"
        self.output = {
            "format": image_config.get("format") if image_config.get("format") in FORMATS else "auto",
            "clarity": image_config.get("clarity") if image_config.get("clarity") in LEVELS else "auto",
            "quality": _quality(image_config.get("quality")),
        }
        self.renderer = Renderer(self.assets, logger, html_render)
        # AstrBot 启动时插件是一个个加载的，全部就绪之前不出图
        self._ready = False
        self._closed = False
        self._timer: asyncio.TimerHandle | None = None
        self._job: asyncio.Task[Path] | None = None
        self._job_key = ""
        self._auto_times: deque[float] = deque(maxlen=8)
        self._failed: tuple[str, float, Exception] | None = None
        self._retries = 0

    @property
    def layout(self) -> dict[str, Any]:
        return self.store.layout

    # ---------- 指纹与缓存 ----------

    def _snapshot(self) -> tuple[dict[str, Any], Path | None, str]:
        """图上会出现的全部内容和它的指纹。隐藏的指令不在里面，它们变了不用重画。"""
        scan, layout = compact(self.scan(), self.layout)
        badges = layout["header"]["badges"] if layout["header"]["show"] else []
        info = self.host_info()
        payload = {
            "scan": scan,
            "layout": layout,
            "assets": [name for name in layout_assets(layout) if self.assets.path(name)],
            "prefix": info["prefix"] if "prefix" in badges else "",
            "version": info["version"] if "version" in badges else "",
        }
        font = self.fonts.path(layout["theme"]["font"])
        return payload, font, fingerprint(payload, self.output, font)

    def _images(self) -> list[Path]:
        return [x for x in self.cache_dir.glob("help-*") if x.suffix in (".png", ".jpg")]

    def _find(self, key: str) -> Path | None:
        return next((x for x in self._images() if x.stem == f"help-{key}"), None)

    def cached(self) -> Path | None:
        """内容没变且图片还在时返回图片，不会触发渲染。"""
        return self._find(self._snapshot()[2])

    def latest(self) -> Path | None:
        """最近一次成功的图，内容可能已经过时。"""
        return max(self._images(), key=lambda x: x.stat().st_mtime, default=None)

    # ---------- 出图 ----------

    def _running(self) -> bool:
        return self._job is not None and not self._job.done()

    def _start(self, snapshot: tuple[dict[str, Any], Path | None, str]) -> asyncio.Task[Path]:
        """开始出图。内容相同的正在画就接着等，内容过时的立即取消。

        不动计时器：插件刚变动、指令列表还没更新时也可能走到这里，稍后还要再比较一次。
        """
        key = snapshot[2]
        if self._running():
            if self._job_key == key:
                return self._job
            self._job.cancel()
        self._job_key = key
        self._job = asyncio.create_task(self._render(*snapshot))
        # 没有人等结果时也要取走异常，否则会有多余的警告
        self._job.add_done_callback(lambda job: job.cancelled() or job.exception())
        return self._job

    async def _render(self, payload: dict[str, Any], font: Path | None, key: str) -> Path:
        started = time.monotonic()
        total = sum(len(plugin["commands"]) for plugin in payload["scan"]["plugins"]) + len(payload["layout"]["custom_commands"])
        try:
            data, suffix = await self.renderer.render(payload, self.output, font, total)
            path = self.cache_dir / f"help-{key}.{suffix}"
            await asyncio.to_thread(write_atomic, path, data)
        except Exception as exc:
            self._failed = (key, time.monotonic(), exc)
            self._retry_later()
            self._logger.warning(f"[帮助菜单] 帮助图生成失败：{exc}")
            raise
        self._failed = None
        self._retries = 0
        for old in self.cache_dir.glob("help-*"):
            if old != path:
                old.unlink(missing_ok=True)
        self._logger.info(
            f"[帮助菜单] 帮助图已更新：{total} 条指令，{len(data) / 1024 / 1024:.1f} MB，用时 {time.monotonic() - started:.1f} 秒"
        )
        return path

    def _retry_later(self) -> None:
        if self._closed or not self._ready or self._timer or self._retries >= MAX_RETRIES:
            return
        delay = RETRY_AFTER * 2**self._retries
        self._retries += 1
        self._timer = asyncio.get_running_loop().call_later(delay, self._compare)

    async def image(self, *, force: bool = False) -> Path:
        """返回最新的帮助图。内容没变直接用现成的，变了或 force 时重新画。"""
        while True:
            if self._closed:
                raise RenderError("插件正在停用")
            snapshot = self._snapshot()
            key = snapshot[2]
            if not force:
                if path := self._find(key):
                    return path
                retrying = self._running() and self._job_key == key
                if not retrying and self._failed and self._failed[0] == key and time.monotonic() - self._failed[1] < RETRY_AFTER:
                    raise self._failed[2]
            job = self._start(snapshot)
            force = False
            # 用 wait 而不是直接 await：等的人走了不影响出图，图过时被取消了就换新的接着等
            await asyncio.wait({job})
            if not job.cancelled():
                return job.result()

    async def read(self, *, force: bool = False) -> tuple[Path, bytes]:
        """图片内容。读进内存再发送，旧图就可以随时删掉。"""
        while True:
            path = await self.image(force=force)
            try:
                return path, await asyncio.to_thread(path.read_bytes)
            except FileNotFoundError:
                force = False  # 刚好被新图替换了

    # ---------- 自动更新 ----------

    def start(self, *, host_ready: bool) -> None:
        """插件启动。host_ready 为 False 表示 AstrBot 还在启动，等 host_started。"""
        self._ready = host_ready
        self.changed()

    def host_started(self) -> None:
        """AstrBot 启动完成。和上次的图比较，一样就沿用，不一样才重新画。"""
        if self._ready or self._closed:
            return
        self._ready = True
        if self.cached():
            self._logger.info("[帮助菜单] 内容没有变化，沿用上次的帮助图")
        else:
            self._start(self._snapshot())

    def changed(self) -> None:
        """插件有变动。内容确实变了才安排出图：取消过时的，等操作停下来再画最新的。"""
        if self._closed or not self._ready:
            return
        self._retries = 0
        self._stop_timer()
        self._timer = asyncio.get_running_loop().call_later(SETTLE_SECONDS, self._compare)

    def _compare(self) -> None:
        self._timer = None
        key = self._snapshot()[2]
        if self._running():
            if self._job_key == key:
                return
            self._job.cancel()
        if not self._find(key):
            self._timer = asyncio.get_running_loop().call_later(self._quiet(), self._auto_start)

    def _quiet(self) -> float:
        now = time.monotonic()
        recent = sum(now - x < BUSY_WINDOW for x in self._auto_times)
        return min(MAX_QUIET_SECONDS, QUIET_SECONDS * 2**recent)

    def _auto_start(self) -> None:
        self._timer = None
        snapshot = self._snapshot()
        drawing = self._running() and self._job_key == snapshot[2]
        if not self._closed and not drawing and not self._find(snapshot[2]):
            self._auto_times.append(time.monotonic())
            self._start(snapshot)

    def _stop_timer(self) -> None:
        if self._timer:
            self._timer.cancel()
            self._timer = None

    def save(self, raw: Any) -> list[str]:
        """保存排版并马上在后台出图。"""
        before = set(layout_assets(self.layout))
        warnings = self.store.save(raw)
        keep = set(layout_assets(self.layout))
        self.assets.touch(before - keep)
        self.assets.prune(keep)
        self._retries = 0
        snapshot = self._snapshot()
        if self._closed:
            return warnings
        if not self._find(snapshot[2]):
            self._start(snapshot)
        elif self._running() and self._job_key != snapshot[2]:
            self._job.cancel()  # 改回了原样：过时的图画完会把现在这张换掉
        return warnings

    def text(self) -> str:
        return text_menu(self.scan(), self.layout)

    async def close(self) -> None:
        self._closed = True
        self._stop_timer()
        if self._running():
            self._job.cancel()
            await asyncio.wait({self._job})


def _quality(value: Any) -> int:
    try:
        return max(50, min(100, int(value)))
    except (TypeError, ValueError):
        return 90


def image_info(content: bytes) -> dict[str, Any]:
    with Image.open(BytesIO(content)) as image:
        width, height = image.size
    return {"width": width, "height": height, "size": len(content)}
