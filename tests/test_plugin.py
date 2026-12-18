"""在真实的 AstrBot 里跑：扫描指令、指令处理、函数工具。没装 AstrBot 时跳过。"""

from __future__ import annotations

import asyncio
import importlib
from types import SimpleNamespace

import pytest

from conftest import ROOT, FakeRenderer, logger

pytest.importorskip("astrbot.core.star.star_handler")

from astrbot.api.event import MessageChain, MessageEventResult, filter  # noqa: E402
from astrbot.core.config.astrbot_config import AstrBotConfig  # noqa: E402
from astrbot.core.db.sqlite import SQLiteDatabase  # noqa: E402
from astrbot.core.provider.register import llm_tools  # noqa: E402
from astrbot.core.star.star_handler import star_handlers_registry  # noqa: E402

main = importlib.import_module(f"{ROOT.name}.main")
scanner = importlib.import_module(f"{ROOT.name}.core.scanner")
HostWatcher = importlib.import_module(f"{ROOT.name}.core.watcher").HostWatcher


class Demo:
    @filter.command("签到", alias={"打卡", "sign"})
    async def sign(self, event):
        """每天签到
        领取奖励。

        Args:
            event: 事件
        """

    @filter.command("没有说明")
    async def bare(self, event):
        pass

    @filter.permission_type(filter.PermissionType.ADMIN)
    @filter.command("重置")
    async def reset(self, event):
        """重置数据"""

    @filter.command_group("商店")
    def shop(self):
        """商店"""

    @shop.group("武器")
    def weapon(self):
        pass

    @weapon.command("购买", alias={"买"})
    async def buy(self, event, name: str):
        """购买武器"""

    @filter.regex("^早$")
    async def morning(self, event):
        """不是指令"""


def star(**extra):
    values = {
        "name": "astrbot_plugin_demo",
        "display_name": "演示",
        "module_path": __name__,
        "activated": True,
        "logo_path": None,
    }
    return SimpleNamespace(**{**values, **extra})


def scan(*stars):
    return scanner.scan(SimpleNamespace(get_all_stars=lambda: list(stars)), logger)["plugins"]


def test_scan_commands():
    (plugin,) = scan(star())
    assert (plugin["name"], plugin["title"]) == ("astrbot_plugin_demo", "演示")
    commands = {x["name"]: x for x in plugin["commands"]}
    assert set(commands) == {"签到", "没有说明", "重置", "商店 武器 购买"}
    assert commands["签到"] == {
        "ref": "astrbot_plugin_demo/sign",
        "name": "签到",
        "aliases": ["sign", "打卡"],
        "desc": "每天签到领取奖励",
        "admin": False,
    }
    assert commands["没有说明"]["desc"] == ""
    assert commands["重置"]["admin"] is True
    assert commands["商店 武器 购买"]["aliases"] == ["商店 武器 买"]


def test_scan_follows_plugin_and_command_state():
    assert scan(star(activated=False)) == []
    assert scan(star(module_path="别的")) == []
    assert scan(star(name=scanner.SELF_NAME)) == []
    handler = next(x for x in star_handlers_registry if x.handler_module_path == __name__ and x.handler_name == "sign")
    handler.enabled = False
    try:
        assert "签到" not in {x["name"] for x in scan(star())[0]["commands"]}
    finally:
        handler.enabled = True
    assert scan(star(display_name=None))[0]["title"] == "demo"
    assert scan(star())[0]["folder"] == "astrbot_plugin_demo"
    assert scan(star(name="demo", root_dir_name="astrbot_plugin_demo"))[0]["folder"] == "astrbot_plugin_demo"


class FakeEvent:
    def __init__(self) -> None:
        self.extra: dict = {}
        self.sent: list = []

    def get_extra(self, key):
        return self.extra.get(key)

    def set_extra(self, key, value):
        self.extra[key] = value

    def plain_result(self, text):
        return MessageEventResult().message(text)

    def chain_result(self, chain):
        result = MessageEventResult()
        result.chain = chain
        return result

    async def send(self, chain: MessageChain):
        self.sent.append(chain)


@pytest.fixture
def make(tmp_path, monkeypatch):
    monkeypatch.setattr(main.StarTools, "get_data_dir", lambda name: tmp_path)

    def build(platforms=()):
        routes = {}
        context = SimpleNamespace(
            get_all_stars=lambda: [star()],
            get_config=lambda: {"wake_prefix": ["/", "#"]},
            platform_manager=SimpleNamespace(platform_insts=list(platforms)),
            register_web_api=lambda path, view, methods, desc: routes.__setitem__((methods[0], path), view),
        )
        plugin = main.HelpMenuPlugin(context, {})
        plugin.routes = routes
        plugin.menu.renderer = FakeRenderer()
        return plugin

    return build


async def replies(handler):
    return [x.chain[0] async for x in handler(FakeEvent())]


async def test_command(make):
    plugin = make()
    (image,) = await replies(plugin.help_menu)
    assert type(image).__name__ == "Image"
    await replies(plugin.help_menu)
    assert len(plugin.menu.renderer.calls) == 1
    assert plugin.menu.renderer.calls[0]["prefix"] == "/ #"
    (image,) = await replies(plugin.refresh_menu)
    assert type(image).__name__ == "Image"
    assert len(plugin.menu.renderer.calls) == 2


def test_refresh_is_for_admins():
    handlers = {x.handler_name: x for x in star_handlers_registry if x.handler_module_path == main.__name__}
    assert scanner._is_admin(handlers["refresh_menu"])
    assert not scanner._is_admin(handlers["help_menu"])


async def test_command_falls_back(make):
    plugin = make()
    plugin.menu.renderer.error = RuntimeError("坏了")
    (text,) = await replies(plugin.help_menu)
    assert "签到" in text.text and "重置" not in text.text
    (text,) = await replies(plugin.refresh_menu)
    assert "刷新失败" in text.text

    plugin.menu.renderer.error = None
    await plugin.menu.image(force=True)
    plugin.menu.renderer.error = RuntimeError("坏了")
    plugin.menu.store.save({"header": {"title": "x"}})
    (image,) = await replies(plugin.help_menu)
    assert type(image).__name__ == "Image"  # 先用上一张


async def test_tool(make):
    tool = next(x for x in llm_tools.func_list if x.name == main.TOOL_NAME)
    assert tool.parameters["properties"] == {}
    assert "有哪些功能" in tool.description

    plugin, event = make(), FakeEvent()
    assert "已发送" in await plugin.send_help_menu(event)
    assert "重复" in await plugin.send_help_menu(event)
    assert len(event.sent) == 1

    plugin.menu.renderer.error = RuntimeError("坏了")
    plugin.menu.store.save({"header": {"title": "x"}})
    failed = FakeEvent()
    assert "签到" in await plugin.send_help_menu(failed)
    assert failed.sent == []


@pytest.mark.parametrize("platforms", [[], ["webchat"]])
async def test_initialize_knows_if_host_is_starting(make, platforms):
    plugin = make(platforms)
    await plugin.initialize()
    assert bool(plugin.menu._timer) is bool(platforms)
    await plugin.terminate()


class Changes:
    """数一数通知了几次。"""

    def __init__(self) -> None:
        self.count = 0

    def __call__(self) -> None:
        self.count += 1

    async def wait(self, seconds=5.0) -> int:
        for _ in range(int(seconds / 0.05)):
            if self.count:
                break
            await asyncio.sleep(0.05)
        count, self.count = self.count, 0
        return count


async def test_command_settings_are_watched(tmp_path):
    """用真实的数据库写法：改名、开关、权限会通知，别的偏好设置不会，停用后不再通知。"""
    db = SQLiteDatabase(str(tmp_path / "data.db"))
    changes = Changes()
    watcher = HostWatcher(logger, changes, lambda: "/", None)
    watcher.start()

    async def rename(name):
        await db.upsert_command_config("x_sign", "x", "x", "签到", resolved_command=name, enabled=True)

    try:
        await rename("打卡")
        assert await changes.wait()
        await rename("报到")
        assert await changes.wait()
        await db.insert_preference_or_update("global", "global", "alter_cmd", {"val": {"x": {"sign": {"permission": "admin"}}}})
        assert await changes.wait()
        await db.insert_preference_or_update("global", "global", "alter_cmd", {"val": {}})
        assert await changes.wait()
        await db.insert_preference_or_update("global", "global", "别的", {"val": 1})
        assert not await changes.wait(0.2)
    finally:
        await watcher.close()
    await rename("签到")
    assert not await changes.wait(0.2)
    await db.engine.dispose()


async def test_wake_prefix_is_watched(tmp_path):
    config = AstrBotConfig(str(tmp_path / "conf.json"), {"wake_prefix": ["/"], "other": 1})
    changes = Changes()
    watcher = HostWatcher(logger, changes, lambda: " ".join(config["wake_prefix"]), config.config_path)
    watcher.start()
    try:
        await asyncio.sleep(0.5)
        config.save_config({"other": 2})
        assert not await changes.wait(2.5)
        for prefix in "#", "!":  # 替换文件后也不能跟丢
            config.save_config({"wake_prefix": [prefix]})
            assert await changes.wait()
    finally:
        await watcher.close()


def test_routes_are_registered(make):
    plugin = make()
    assert set(plugin.routes) == {(method, f"/{main.SELF_NAME}/{path}") for method, path in plugin.api.routes}
