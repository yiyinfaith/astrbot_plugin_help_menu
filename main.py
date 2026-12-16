"""指令帮助菜单：把已安装插件的指令排成一张帮助图，内容变化时自动更新，收到指令直接发图。"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from astrbot.api import AstrBotConfig, logger
from astrbot.api.event import AstrMessageEvent, filter
from astrbot.api.message_components import Image
from astrbot.api.star import Context, Star, StarTools
from astrbot.api.util import get_astrbot_version
from astrbot.api.web import (
    PluginUploadFile,
    error_response,
    json_response,
    request,
    stream_response,
)

from .core.api import Api, ApiError, Call, Download
from .core.scanner import SELF_NAME, scan
from .core.service import HelpMenu
from .core.storage import MAX_IMPORT_BYTES
from .core.watcher import HostWatcher

TOOL_NAME = "send_help_menu"


class HelpMenuPlugin(Star):
    def __init__(self, context: Context, config: AstrBotConfig) -> None:
        super().__init__(context)
        image_config = config.get("image")
        self.menu = HelpMenu(
            Path(StarTools.get_data_dir(SELF_NAME)),
            logger,
            image_config=image_config if isinstance(image_config, dict) else {},
            scan=lambda: scan(self.context, logger),
            host_info=self._host_info,
            html_render=self.html_render,
        )
        self.watcher = HostWatcher(
            logger,
            changed=self.menu.changed,
            prefix=lambda: self._host_info()["prefix"],
            config_path=getattr(context.get_config(), "config_path", None),
        )
        self.api = Api(self.menu, logger)
        for method, path in self.api.routes:
            context.register_web_api(
                f"/{SELF_NAME}/{path}",
                self._web_handler(method, path),
                [method],
                f"帮助菜单 {path}",
            )

    def _host_info(self) -> dict[str, str]:
        prefixes = self.context.get_config().get("wake_prefix") or []
        if isinstance(prefixes, str):
            prefixes = [prefixes]
        shown = [str(x).strip() for x in prefixes if str(x).strip()]
        return {"prefix": " ".join(shown[:3]), "version": f"v{get_astrbot_version()}"}

    # ---------- 生命周期 ----------

    async def initialize(self) -> None:
        # AstrBot 启动时先加载全部插件再创建平台，所以还没有平台就说明正在启动
        self.menu.start(host_ready=bool(self.context.platform_manager.platform_insts))
        self.watcher.start()

    async def terminate(self) -> None:
        await self.watcher.close()
        await self.menu.close()

    @filter.on_astrbot_loaded()
    async def check_on_start(self) -> None:
        """AstrBot 启动后检查指令有没有变化，有变化才更新帮助图。"""
        self.menu.host_started()

    @filter.on_plugin_loaded()
    async def check_on_plugin_loaded(self, metadata: Any) -> None:
        """安装、更新或启用插件后，指令有变化才更新帮助图。"""
        self.menu.changed()

    @filter.on_plugin_unloaded()
    async def check_on_plugin_unloaded(self, metadata: Any) -> None:
        """卸载或停用插件后，指令有变化才更新帮助图。"""
        self.menu.changed()

    # ---------- 指令与函数工具 ----------

    @filter.command("帮助", alias={"菜单", "helps", "功能"})
    async def help_menu(self, event: AstrMessageEvent):
        """查看帮助菜单图片"""
        try:
            _, content = await self.menu.read()
        except Exception as exc:
            yield self._fallback(event, exc)
            return
        yield event.chain_result([Image.fromBytes(content)])

    @filter.permission_type(filter.PermissionType.ADMIN)
    @filter.command("菜单刷新")
    async def refresh_menu(self, event: AstrMessageEvent):
        """重新扫描指令并更新帮助菜单图片"""
        try:
            _, content = await self.menu.read(force=True)
        except Exception as exc:
            yield event.plain_result(f"刷新失败：{exc}")
            return
        yield event.chain_result([Image.fromBytes(content)])

    def _fallback(self, event: AstrMessageEvent, exc: Exception) -> Any:
        """新图画不出来时先用上一张，一张都没有才发文字版。"""
        logger.error(f"[帮助菜单] 发送帮助图失败：{exc}")
        if path := self.menu.latest():
            return event.chain_result([Image.fromBytes(path.read_bytes())])
        return event.plain_result(self.menu.text())

    @filter.llm_tool(name=TOOL_NAME)
    async def send_help_menu(self, event: AstrMessageEvent) -> str:
        """把机器人的帮助菜单图片发给用户，图里列出了全部可用的功能和指令。当用户询问你有哪些功能、能做什么、有什么指令、某个插件怎么用，或者要求发帮助、菜单、功能列表时调用。不要自己凭记忆列举指令。"""
        if event.get_extra("help_menu_sent"):
            return "帮助菜单刚才已经发送过了，不要重复发送。"
        try:
            _, content = await self.menu.read()
        except Exception as exc:
            logger.error(f"[帮助菜单] 函数工具生成帮助图失败：{exc}")
            return "帮助菜单图片生成失败，没有发送。下面是文字版指令列表，请只挑和用户问题有关的简要回答：\n" + self.menu.text()
        await event.send(event.chain_result([Image.fromBytes(content)]))
        event.set_extra("help_menu_sent", True)
        return "帮助菜单图片已发送给用户，图里包含全部功能和指令。请用一句话简短回应，不要再用文字列举指令。"

    # ---------- 面板接口 ----------

    def _web_handler(self, method: str, path: str):
        async def handle():
            call = Call(query={key: request.query.get(key, "") for key in ("id", "font")})
            if method == "POST":
                if (request.content_type or "").startswith("multipart/form-data"):
                    upload = (await request.files()).get("file")
                    if isinstance(upload, PluginUploadFile):
                        call.filename = upload.filename or ""
                        # 多读一个字节用来判断是否超限，不把整个大文件读进内存
                        call.file = await upload.read(MAX_IMPORT_BYTES + 1)
                else:
                    call.json = await request.json(default=None)
            try:
                result = await self.api.call(method, path, call)
            except ApiError as exc:
                return error_response(str(exc), status_code=exc.status)
            if isinstance(result, Download):
                # 直接返回内容，不在磁盘上留文件
                return stream_response(
                    iter([result.content]),
                    content_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{result.filename}"'},
                )
            return json_response(result)

        handle.__name__ = f"web_{path.replace('/', '_')}"
        return handle
