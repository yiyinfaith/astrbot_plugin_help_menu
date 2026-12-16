"""编辑器页面用的接口。AstrBot 面板和独立页面共用同一组处理函数。"""

from __future__ import annotations

import asyncio
import base64
import json
import mimetypes
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from .renderer import RenderError
from .schema import LayoutError, default_layout
from .service import HelpMenu, image_info
from .storage import StorageError, export_layout, import_layout


@dataclass
class Call:
    query: dict[str, str] = field(default_factory=dict)
    json: Any = None
    filename: str = ""
    file: bytes | None = None


@dataclass
class Download:
    filename: str
    content: bytes


class ApiError(Exception):
    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


Handler = Callable[[Call], Awaitable[dict[str, Any] | Download]]


class Api:
    def __init__(self, menu: HelpMenu, logger: Any) -> None:
        self._menu = menu
        self._logger = logger
        self.routes: dict[tuple[str, str], Handler] = {
            ("GET", "state"): self.state,
            ("GET", "scan"): self.scan,
            ("POST", "layout/save"): self.save,
            ("GET", "layout/export"): self.export,
            ("POST", "layout/import"): self.import_,
            ("POST", "image/render"): self.render,
            ("GET", "image/current"): self.current,
            ("POST", "assets/upload"): self.upload_asset,
            ("GET", "assets/read"): self.read_asset,
            ("POST", "fonts/upload"): self.upload_font,
            ("GET", "fonts/read"): self.read_font,
            ("POST", "fonts/remove"): self.remove_font,
        }

    async def call(self, method: str, path: str, call: Call) -> dict[str, Any] | Download:
        """执行接口，把预期内的错误统一转成 ApiError。"""
        handler = self.routes.get((method, path))
        if handler is None:
            raise ApiError("接口不存在", 404)
        try:
            return await handler(call)
        except (LayoutError, StorageError) as exc:
            raise ApiError(str(exc)) from exc
        except RenderError as exc:
            raise ApiError(f"图片生成失败：{exc}", 500) from exc
        except (ApiError, asyncio.CancelledError):
            raise
        except Exception as exc:
            self._logger.exception(f"[帮助菜单] 接口 {path} 出错")
            raise ApiError("处理失败，详情见 AstrBot 日志", 500) from exc

    # ---------- 读取与保存 ----------

    def _layout_state(self) -> dict[str, Any]:
        return {"layout": self._menu.layout, "fonts": self._menu.fonts.list()}

    async def state(self, _: Call) -> dict[str, Any]:
        return {
            **self._layout_state(),
            "scan": self._menu.scan(),
            "defaults": default_layout(),
            **self._menu.host_info(),
        }

    async def scan(self, _: Call) -> dict[str, Any]:
        return {"scan": self._menu.scan()}

    async def save(self, call: Call) -> dict[str, Any]:
        body = call.json if isinstance(call.json, dict) else {}
        warnings = self._menu.save(body.get("layout"))
        # 页面会接着调 image/render；万一页面关了，后台也会把图画好
        self._menu.schedule(1.5)
        return {"layout": self._menu.layout, "warnings": warnings}

    async def render(self, call: Call) -> dict[str, Any]:
        force = isinstance(call.json, dict) and call.json.get("force") is True
        return image_info(await self._menu.image(force=force))

    async def current(self, _: Call) -> dict[str, Any]:
        path = await self._menu.image()
        content = base64.b64encode(await asyncio.to_thread(path.read_bytes)).decode()
        mime = mimetypes.guess_type(path.name)[0] or "image/webp"
        return {"url": f"data:{mime};base64,{content}", **image_info(path)}

    # ---------- 导入导出 ----------

    async def export(self, call: Call) -> Download:
        bundle = await asyncio.to_thread(
            export_layout,
            self._menu.layout,
            self._menu.assets,
            self._menu.fonts,
            include_font=call.query.get("font") == "1",
        )
        content = json.dumps(bundle, ensure_ascii=False, indent=2).encode("utf-8")
        return Download("help-menu-layout.json", content)

    async def import_(self, call: Call) -> dict[str, Any]:
        layout, warnings = await asyncio.to_thread(import_layout, _file(call), self._menu.assets, self._menu.fonts)
        return {"layout": layout, "warnings": warnings, "fonts": self._menu.fonts.list()}

    # ---------- 图片与字体 ----------

    async def upload_asset(self, call: Call) -> dict[str, Any]:
        name = await asyncio.to_thread(self._menu.assets.add, _file(call))
        return {"id": name, "url": self._menu.assets.data_url(name)}

    async def read_asset(self, call: Call) -> dict[str, Any]:
        url = self._menu.assets.data_url(call.query.get("id", ""))
        if not url:
            raise ApiError("图片不存在", 404)
        return {"url": url}

    async def upload_font(self, call: Call) -> dict[str, Any]:
        name = await asyncio.to_thread(self._menu.fonts.add, call.filename, _file(call))
        return {"id": name, "fonts": self._menu.fonts.list()}

    async def read_font(self, call: Call) -> dict[str, Any]:
        path = self._menu.fonts.path(call.query.get("id", ""))
        if not path:
            raise ApiError("字体不存在", 404)
        return {"content": base64.b64encode(await asyncio.to_thread(path.read_bytes)).decode()}

    async def remove_font(self, call: Call) -> dict[str, Any]:
        name = call.json.get("id") if isinstance(call.json, dict) else None
        if not self._menu.fonts.remove(name):
            raise ApiError("这个字体不能删除")
        return {"fonts": self._menu.fonts.list()}


def _file(call: Call) -> bytes:
    if not call.file:
        raise ApiError("没有收到文件")
    return call.file
