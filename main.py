"""AstrBot 指令帮助菜单：把已安装插件的指令排成一张帮助图，提前渲染好，收到指令直接发图。"""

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
    file_response,
    json_response,
    request,
)

from .core.api import Api, ApiError, Call, Download
from .core.scanner import SELF_NAME, scan
from .core.service import HelpMenu
from .core.storage import MAX_IMPORT_BYTES, write_atomic
from .core.web_server import WebServer, load_token

TOOL_NAME = "send_help_menu"


class HelpMenuPlugin(Star):
    def __init__(self, context: Context, config: AstrBotConfig) -> None:
        super().__init__(context)
        self.config = config
        self.data_dir = Path(StarTools.get_data_dir(SELF_NAME))
        self.menu = HelpMenu(
            self.data_dir,
            logger,
            image_config=self._group("image"),
            scan=lambda: scan(self.context, logger),
            host_info=self._host_info,
            html_render=self.html_render,
        )
        self.api = Api(self.menu, logger)
        self.web: WebServer | None = None
        for method, path in self.api.routes:
            context.register_web_api(
                f"/{SELF_NAME}/{path}",
                self._web_handler(method, path),
                [method],
                f"帮助菜单 {path}",
            )

    def _group(self, name: str) -> dict[str, Any]:
        value = self.config.get(name)
        return dict(value) if isinstance(value, dict) else {}

    def _host_info(self) -> dict[str, str]:
        prefixes = self.context.get_config().get("wake_prefix") or []
        if isinstance(prefixes, str):
            prefixes = [prefixes]
        shown = [str(x).strip() for x in prefixes if str(x).strip()]
        return {"prefix": " ".join(shown[:3]), "version": f"v{get_astrbot_version()}"}

    # ---------- 生命周期 ----------

    async def initialize(self) -> None:
        # AstrBot 启动时后面还会陆续加载别的插件，每加载一个都会推迟，最后只画一次
        self.menu.schedule(5)
        options = self._group("web_server")
        if options.get("enabled") is True:
            await self._start_web(options)

    async def _start_web(self, options: dict[str, Any]) -> None:
        host = str(options.get("host") or "127.0.0.1").strip()
        try:
            port = int(options.get("port") or 6196)
            token, generated = load_token(options.get("token"), self.data_dir)
            server = WebServer(self.api, token)
            await server.start(host, port)
        except (OSError, ValueError, OverflowError) as exc:
            logger.error(f"[帮助菜单] 独立页面启动失败（{host}:{options.get('port')}）：{exc}")
            return
        self.web = server
        logger.info(f"[帮助菜单] 独立页面已启动：http://{host}:{port}")
        if generated:
            logger.info(f"[帮助菜单] 没有设置访问密钥，已自动生成，见 {self.data_dir / 'web_token'}")

    async def terminate(self) -> None:
        if self.web:
            await self.web.stop()
            self.web = None
        await self.menu.close()

    @filter.on_astrbot_loaded()
    async def prerender_on_start(self) -> None:
        """AstrBot 启动完成后提前画好帮助图。"""
        self.menu.schedule()

    @filter.on_plugin_loaded()
    async def prerender_on_plugin_loaded(self, metadata: Any) -> None:
        """安装、更新或启用插件后更新帮助图。"""
        self.menu.schedule()

    @filter.on_plugin_unloaded()
    async def prerender_on_plugin_unloaded(self, metadata: Any) -> None:
        """卸载或停用插件后更新帮助图。"""
        self.menu.schedule()

    # ---------- 指令与函数工具 ----------

    @filter.command("帮助", alias={"菜单", "helps", "功能"})
    async def help_menu(self, event: AstrMessageEvent, action: str = ""):
        """查看帮助菜单图片。管理员可用「帮助 refresh」重新生成"""
        refresh = str(action).strip().lower() in ("refresh", "刷新")
        if refresh and not event.is_admin():
            yield event.plain_result("只有管理员可以刷新帮助图。")
            return
        try:
            path = await self.menu.image(force=refresh)
        except Exception as exc:
            logger.error(f"[帮助菜单] 帮助图生成失败，改发文字版：{exc}")
            if refresh:
                yield event.plain_result(f"刷新失败：{exc}")
                return
            yield event.plain_result(self.menu.text())
            return
        yield event.chain_result([Image.fromFileSystem(str(path))])

    @filter.llm_tool(name=TOOL_NAME)
    async def send_help_menu(self, event: AstrMessageEvent) -> str:
        """把机器人的帮助菜单图片发给用户，图里列出了全部可用的功能和指令。当用户询问你有哪些功能、能做什么、有什么指令、某个插件怎么用，或者要求发帮助、菜单、功能列表时调用。不要自己凭记忆列举指令。"""
        if event.get_extra("help_menu_sent"):
            return "帮助菜单刚才已经发送过了，不要重复发送。"
        try:
            path = await self.menu.image()
        except Exception as exc:
            logger.error(f"[帮助菜单] 函数工具生成帮助图失败：{exc}")
            return "帮助菜单图片生成失败，没有发送。下面是文字版指令列表，请只挑和用户问题有关的简要回答：\n" + self.menu.text()
        await event.send(event.chain_result([Image.fromFileSystem(str(path))]))
        event.set_extra("help_menu_sent", True)
        return "帮助菜单图片已发送给用户，图里包含全部功能和指令。请用一句话简短回应，不要再用文字列举指令。"

    @filter.on_llm_request()
    async def hide_disabled_tool(self, event: AstrMessageEvent, req: Any) -> None:
        """配置里关闭函数工具后，不再提供给大模型。"""
        tools = getattr(req, "func_tool", None)
        if tools and self.config.get("enable_llm_tool") is False:
            tools.remove_tool(TOOL_NAME)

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
                target = self.data_dir / "cache" / result.filename
                write_atomic(target, result.content)
                return file_response(target, filename=result.filename, content_type="application/json")
            return json_response(result)

        handle.__name__ = f"web_{path.replace('/', '_')}"
        return handle
