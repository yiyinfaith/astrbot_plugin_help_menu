"""可选的独立页面：不经过 AstrBot 面板，用访问密钥直接打开编辑器。"""

from __future__ import annotations

import hmac
import json
import mimetypes
import secrets
import time
from pathlib import Path
from typing import Any
from urllib.parse import quote

from aiohttp import web

from .api import Api, ApiError, Call, Download
from .storage import MAX_IMPORT_BYTES, write_atomic

WEB_ROOT = Path(__file__).resolve().parent.parent / "views" / "dashboard"
MAX_FAILURES = 10
FAILURE_WINDOW = 300
_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-cache",
}
mimetypes.add_type("font/woff2", ".woff2")


def load_token(configured: Any, data_dir: Path) -> tuple[str, bool]:
    """返回 (密钥, 是否自动生成)。没填密钥时生成一个并保存，绝不允许无密钥访问。"""
    if token := str(configured or "").strip():
        return token, False
    path = data_dir / "web_token"
    if path.is_file() and (token := path.read_text(encoding="utf-8").strip()):
        return token, True
    token = secrets.token_urlsafe(18)
    write_atomic(path, token.encode())
    return token, True


class WebServer:
    def __init__(self, api: Api, token: str) -> None:
        self._api = api
        self._token = token.encode()
        self._failures: dict[str, list[float]] = {}
        self._runner: web.AppRunner | None = None

    async def start(self, host: str, port: int) -> None:
        app = web.Application(client_max_size=MAX_IMPORT_BYTES + 1024 * 1024)
        app.router.add_route("*", "/api/{path:.+}", self._handle_api)
        app.router.add_get("/{path:.*}", self._handle_static)
        runner = web.AppRunner(app, access_log=None)
        await runner.setup()
        try:
            await web.TCPSite(runner, host, port).start()
        except BaseException:
            await runner.cleanup()
            raise
        self._runner = runner

    async def stop(self) -> None:
        if self._runner:
            await self._runner.cleanup()
            self._runner = None

    def _check(self, request: web.Request) -> web.Response | None:
        given = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
        if not given:
            return _error("需要访问密钥", 401)
        client = request.remote or ""
        now = time.monotonic()
        recent = [x for x in self._failures.get(client, ()) if now - x < FAILURE_WINDOW]
        if len(recent) >= MAX_FAILURES:
            return _error("密钥错误次数过多，请几分钟后再试", 429)
        if hmac.compare_digest(given.encode("utf-8", "replace"), self._token):
            self._failures.pop(client, None)
            return None
        if len(self._failures) > 5000:
            self._failures.clear()
        self._failures[client] = [*recent, now]
        return _error("访问密钥不正确", 401)

    async def _handle_api(self, request: web.Request) -> web.Response:
        if denied := self._check(request):
            return denied
        call = Call(query=dict(request.query))
        try:
            if request.content_type == "multipart/form-data":
                upload = (await request.post()).get("file")
                if isinstance(upload, web.FileField):
                    call.filename = upload.filename
                    call.file = upload.file.read()
            elif request.method == "POST":
                call.json = await request.json()
        except (ValueError, json.JSONDecodeError):
            return _error("请求内容不正确", 400)
        try:
            result = await self._api.call(request.method, request.match_info["path"], call)
        except ApiError as exc:
            return _error(str(exc), exc.status)
        if isinstance(result, Download):
            disposition = f"attachment; filename*=UTF-8''{quote(result.filename)}"
            return web.Response(
                body=result.content,
                content_type="application/json",
                headers={**_HEADERS, "Content-Disposition": disposition},
            )
        return web.json_response(result, headers=_HEADERS)

    async def _handle_static(self, request: web.Request) -> web.StreamResponse:
        path = (WEB_ROOT / (request.match_info["path"] or "index.html")).resolve()
        if not path.is_relative_to(WEB_ROOT) or not path.is_file():
            return web.Response(status=404, text="404", headers=_HEADERS)
        headers = dict(_HEADERS)
        if path.suffix == ".woff2":
            headers["Cache-Control"] = "public, max-age=604800"
        headers["Content-Type"] = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if path.suffix in (".html", ".js", ".css"):
            headers["Content-Type"] = {
                ".html": "text/html; charset=utf-8",
                ".js": "text/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8",
            }[path.suffix]
        return web.FileResponse(path, headers=headers)


def _error(message: str, status: int) -> web.Response:
    return web.json_response({"status": "error", "message": message}, status=status, headers=_HEADERS)
