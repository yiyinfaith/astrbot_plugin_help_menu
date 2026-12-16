"""缓存、预渲染、接口和独立页面。"""

from __future__ import annotations

import asyncio
import json
import os

import aiohttp
import pytest

from astrbot_plugin_help_menu.core import service
from astrbot_plugin_help_menu.core.api import Api, ApiError, Call
from astrbot_plugin_help_menu.core.web_server import MAX_FAILURES, WebServer, load_token
from conftest import command, logger, png


async def test_cache_hit_and_invalidation(menu):
    first = await menu.image()
    assert await menu.image() == first
    assert len(menu.renderer.calls) == 1
    os.utime(first, (1, 1))  # 保证它比后面的图旧

    menu.fake_scan["plugins"][0]["commands"].append(command("weather/new", "新指令"))
    second = await menu.image()
    assert second != first
    assert first.exists()  # 可能还在发送，先留着

    menu.save({"header": {"title": "换标题"}})
    third = await menu.image()
    assert len(menu.renderer.calls) == 3
    assert sorted(x.name for x in menu.cache_dir.glob("help-*")) == sorted([second.name, third.name])

    await menu.image(force=True)
    assert len(menu.renderer.calls) == 4


async def test_unused_logo_does_not_invalidate(menu):
    path = await menu.image()
    menu.fake_scan["plugins"][0]["logo"] = "data:image/webp;base64,AAAA"
    assert menu.cached() == path
    menu.save({"theme": {"icon_style": "logo"}})
    assert menu.cached() is None


async def test_concurrent_requests_render_once(menu):
    paths = await asyncio.gather(*(menu.image() for _ in range(8)))
    assert len(set(paths)) == 1
    assert len(menu.renderer.calls) == 1


async def test_failure_is_not_retried_at_once(menu, monkeypatch):
    menu.renderer.error = RuntimeError("坏了")
    for _ in range(3):
        with pytest.raises(RuntimeError):
            await menu.image()
    assert len(menu.renderer.calls) == 1
    menu.renderer.error = None
    assert (await menu.image(force=True)).exists()

    menu.save({"header": {"title": "x"}})
    menu.renderer.error = RuntimeError("坏了")
    with pytest.raises(RuntimeError):
        await menu.image()
    menu.renderer.error = None
    monkeypatch.setattr(service, "RETRY_AFTER", 0)
    assert (await menu.image()).exists()


async def test_schedule_merges_and_stops_on_close(menu):
    for _ in range(5):
        menu.schedule(0.02)
    await asyncio.sleep(0.2)
    assert len(menu.renderer.calls) == 1
    assert menu.cached()
    menu.save({"header": {"title": "y"}})
    menu.schedule(0.05)
    await menu.close()
    menu.schedule(0)
    await asyncio.sleep(0.1)
    assert len(menu.renderer.calls) == 1


async def test_api(menu):
    api = Api(menu, logger)
    state = await api.call("GET", "state", Call())
    assert "data" not in state  # 面板的 bridge 会拆开 data 键
    assert state["scan"] == menu.fake_scan

    saved = await api.call("POST", "layout/save", Call(json={"layout": {"header": {"title": "好"}}}))
    assert saved["layout"]["header"]["title"] == "好"
    with pytest.raises(ApiError):
        await api.call("POST", "layout/save", Call(json={"layout": "x"}))
    assert menu.layout["header"]["title"] == "好"

    uploaded = await api.call("POST", "assets/upload", Call(file=png()))
    assert uploaded["url"].startswith("data:image/webp")
    exported = await api.call("GET", "layout/export", Call())
    assert json.loads(exported.content)["layout"] == menu.layout
    imported = await api.call("POST", "layout/import", Call(file=exported.content))
    assert imported["layout"] == menu.layout
    info = await api.call("POST", "image/render", Call())
    assert (info["width"], info["height"]) == (40, 20)
    with pytest.raises(ApiError) as missing:
        await api.call("GET", "nope", Call())
    assert missing.value.status == 404
    await menu.close()


async def test_web_server_needs_token(menu, tmp_path, unused_tcp_port):
    token, generated = load_token("", tmp_path)
    assert generated and len(token) > 16
    assert load_token("", tmp_path) == (token, True)
    assert load_token(" abc ", tmp_path) == ("abc", False)

    server = WebServer(Api(menu, logger), token)
    await server.start("127.0.0.1", unused_tcp_port)
    base = f"http://127.0.0.1:{unused_tcp_port}"
    try:
        async with aiohttp.ClientSession() as session:

            async def status(path, key=None):
                headers = {"Authorization": f"Bearer {key}"} if key else {}
                async with session.get(base + path, headers=headers) as response:
                    return response.status

            assert await status("/") == 200
            assert await status("/api/state") == 401
            assert await status("/api/state", token) == 200
            assert await status("/%2e%2e/%2e%2e/main.py") == 404
            for _ in range(MAX_FAILURES):
                assert await status("/api/state", "wrong") == 401
            assert await status("/api/state", "wrong") == 429
            assert await status("/api/state", token) == 429
    finally:
        await server.stop()
