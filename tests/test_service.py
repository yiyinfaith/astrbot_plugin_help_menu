"""什么时候出图、什么时候不出图，以及页面接口。"""

from __future__ import annotations

import asyncio
import copy
import json

import pytest

from astrbot_plugin_help_menu.core import service
from astrbot_plugin_help_menu.core.api import Api, ApiError, Call
from conftest import command, logger, make_menu, picture


@pytest.fixture(autouse=True)
def quick(monkeypatch):
    monkeypatch.setattr(service, "QUIET_SECONDS", 0.05)
    monkeypatch.setattr(service, "SETTLE_SECONDS", 0.01)


def add(menu, name="新指令", **extra):
    menu.fake_scan["plugins"][0]["commands"].append(command(f"weather/{name}", name, **extra))


def files(menu):
    return [x.name for x in menu.cache_dir.glob("help-*")]


async def settle(menu):
    """等自动出图结束。"""
    for _ in range(200):
        await asyncio.sleep(0.01)
        if not menu._timer and not menu._running():
            return
    raise AssertionError("一直没有停下来")


async def test_only_current_image_is_kept(menu):
    first = await menu.image()
    assert await menu.image() == first
    assert len(menu.renderer.calls) == 1
    add(menu)
    second = await menu.image()
    assert files(menu) == [second.name] != [first.name]
    await menu.image(force=True)
    assert len(menu.renderer.calls) == 3


async def test_hidden_changes_do_not_matter(menu):
    menu.save({"hidden_plugins": ["music"]})
    path = await menu.image()
    menu.fake_scan["plugins"][1]["commands"].append(command("music/x", "隐藏插件的新指令"))
    menu.fake_scan["plugins"][0]["logo"] = "data:image/webp;base64,AAAA"
    add(menu, "管理指令", admin=True)
    assert menu.cached() == path
    assert "禁歌" not in json.dumps(menu.renderer.calls[-1], ensure_ascii=False)
    menu.save({**menu.layout, "theme": {"icon_style": "logo"}})
    assert menu.cached() is None
    await menu.close()


# ---------- 启动 ----------


async def test_startup_without_changes_keeps_image(menu, tmp_path):
    path = await menu.image()

    again = make_menu(tmp_path)
    plugins, again.fake_scan = again.fake_scan, {"plugins": []}
    again.start(host_ready=False)
    for item in plugins["plugins"]:  # 插件一个个加载，期间不能出图
        again.fake_scan["plugins"].append(item)
        again.changed()
        await asyncio.sleep(0.08)
    again.host_started()
    await settle(again)
    assert again.renderer.calls == []
    assert files(again) == [path.name]


async def test_startup_with_changes_renders(menu, tmp_path):
    await menu.image()
    again = make_menu(tmp_path)
    add(again)
    again.start(host_ready=False)
    again.host_started()
    await settle(again)
    assert again.renderer.finished == 1
    assert len(files(again)) == 1


# ---------- 插件变动 ----------


async def test_toggle_back_does_not_render(menu):
    menu.start(host_ready=True)
    await settle(menu)
    assert menu.renderer.finished == 1
    removed = menu.fake_scan["plugins"].pop()
    menu.changed()
    await asyncio.sleep(0.03)
    assert menu._timer
    menu.fake_scan["plugins"].append(removed)
    menu.changed()
    await asyncio.sleep(0.03)
    assert menu._timer is None
    await asyncio.sleep(0.1)
    assert menu.renderer.finished == 1


async def test_list_updated_after_notice(menu):
    menu.start(host_ready=True)
    await settle(menu)
    menu.changed()  # 宿主先通知
    menu.fake_scan["plugins"].pop()  # 然后才真正停用
    await settle(menu)
    assert menu.renderer.finished == 2
    assert menu.cached()


async def test_many_changes_render_once(menu):
    for index in range(10):
        add(menu, f"指令{index}")
        menu._ready = True
        menu.changed()
        await asyncio.sleep(0.005)
    await settle(menu)
    assert len(menu.renderer.calls) == 1
    assert "指令9" in json.dumps(menu.renderer.calls[0], ensure_ascii=False)


async def test_outdated_render_is_cancelled(menu):
    menu.renderer.hold = asyncio.Event()
    menu.start(host_ready=True)
    await asyncio.sleep(0.1)
    old = menu._job
    waiter = asyncio.create_task(menu.image())  # 有用户正在等这张图
    await asyncio.sleep(0.01)
    assert len(menu.renderer.calls) == 1

    add(menu)
    menu.changed()
    await asyncio.sleep(0.03)
    menu.renderer.hold.set()
    path = await waiter  # 等到的是新图
    assert old.cancelled()
    assert menu.renderer.finished == 1
    assert path == menu.cached()
    assert "新指令" in json.dumps(menu.renderer.calls[-1], ensure_ascii=False)


async def test_quiet_time_grows_when_busy(menu):
    menu._ready = True
    waits = []
    for index in range(4):
        add(menu, f"指令{index}")
        waits.append(round(menu._quiet() / service.QUIET_SECONDS))
        menu._auto_start()
        await settle(menu)
    assert waits == [1, 2, 4, 8]
    menu._auto_times.extend([menu._auto_times[-1]] * 8)
    assert menu._quiet() <= service.MAX_QUIET_SECONDS


async def test_concurrent_requests_render_once(menu):
    paths = await asyncio.gather(*(menu.image() for _ in range(8)))
    assert len(set(paths)) == 1
    assert len(menu.renderer.calls) == 1


async def test_leaving_waiter_does_not_stop_render(menu):
    menu.renderer.hold = asyncio.Event()
    waiter = asyncio.create_task(menu.image())
    await asyncio.sleep(0.01)
    waiter.cancel()
    await asyncio.gather(waiter, return_exceptions=True)
    menu.renderer.hold.set()
    await settle(menu)
    assert menu.cached()


async def test_save_renders_at_once(menu):
    await menu.image()
    menu.renderer.hold = asyncio.Event()
    menu.save({"header": {"title": "甲"}})
    await asyncio.sleep(0.01)
    menu.save({"header": {"title": "乙"}})
    menu.renderer.hold.set()
    await settle(menu)
    assert menu.renderer.finished == 2
    assert files(menu) == [menu.cached().name]
    calls = len(menu.renderer.calls)
    menu.save(menu.layout)  # 没有修改
    await settle(menu)
    assert len(menu.renderer.calls) == calls


async def test_failure_is_not_retried_at_once(menu, monkeypatch):
    good = await menu.image()
    add(menu)
    menu.renderer.error = RuntimeError("坏了")
    for _ in range(3):
        with pytest.raises(RuntimeError):
            await menu.image()
    assert len(menu.renderer.calls) == 2
    assert menu.latest() == good  # 上一张还在，可以先顶上
    menu.renderer.error = None
    monkeypatch.setattr(service, "RETRY_AFTER", 0)
    assert (await menu.image()).exists()


async def test_failure_is_retried_in_background(menu, monkeypatch):
    monkeypatch.setattr(service, "RETRY_AFTER", 0.02)
    menu.renderer.error = RuntimeError("服务还没起来")
    menu.start(host_ready=True)
    await asyncio.sleep(0.5)
    assert len(menu.renderer.calls) > 1
    menu.renderer.error = None
    await settle(menu)
    assert menu.cached()
    assert menu._retries == 0


async def test_retries_are_limited(menu, monkeypatch):
    monkeypatch.setattr(service, "RETRY_AFTER", 0.001)
    monkeypatch.setattr(service, "QUIET_SECONDS", 0)
    menu.renderer.error = RuntimeError("坏了")
    menu.start(host_ready=True)
    await settle(menu)
    assert len(menu.renderer.calls) == 1 + service.MAX_RETRIES


async def test_request_right_after_notice_does_not_lose_the_change(menu):
    menu._ready = True
    menu.changed()
    waiter = asyncio.create_task(menu.image())  # 这时指令列表还是旧的
    await asyncio.sleep(0)
    menu.fake_scan["plugins"].pop()
    await waiter
    await settle(menu)
    assert menu.cached()


async def test_exported_file_is_not_an_image(menu):
    menu.cache_dir.mkdir(exist_ok=True)
    (menu.cache_dir / "help-menu-layout.json").write_text("{}")
    assert menu.latest() is None


async def test_close(menu):
    menu.renderer.hold = asyncio.Event()
    menu.start(host_ready=True)
    await asyncio.sleep(0.1)
    await menu.close()
    menu.changed()
    menu.host_started()
    menu.save({"header": {"title": "关闭后保存"}})
    assert menu._timer is None and not menu._running()
    with pytest.raises(RuntimeError):
        await menu.image()


# ---------- 接口 ----------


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

    uploaded = await api.call("POST", "assets/upload", Call(file=picture()))
    assert uploaded["url"].startswith("data:image/webp")
    exported = await api.call("GET", "layout/export", Call())
    assert json.loads(exported.content)["layout"] == menu.layout
    imported = await api.call("POST", "layout/import", Call(file=exported.content))
    assert imported["layout"] == menu.layout
    info = await api.call("POST", "image/render", Call())
    assert (info["width"], info["height"]) == (40, 20)
    current = await api.call("GET", "image/current", Call())
    assert current["url"].startswith("data:image/png;base64,")
    with pytest.raises(ApiError) as missing:
        await api.call("GET", "nope", Call())
    assert missing.value.status == 404
    await menu.close()


async def test_saving_again_after_failure_waits_for_the_new_try(menu):
    menu.renderer.error = RuntimeError("坏了")
    menu.save(menu.layout)
    with pytest.raises(RuntimeError):
        await menu.image()
    menu.renderer.error = None
    menu.save(menu.layout)
    assert (await menu.image()).exists()


async def test_saving_back_keeps_the_ready_image(menu):
    first = await menu.image()
    original = copy.deepcopy(menu.layout)
    menu.renderer.hold = asyncio.Event()
    menu.save({**original, "header": {**original["header"], "title": "新标题"}})
    await asyncio.sleep(0)
    menu.save(original)
    menu.renderer.hold.set()
    await asyncio.sleep(0.1)
    assert first.exists() and menu.cached() == first
    assert menu.renderer.finished == 1
