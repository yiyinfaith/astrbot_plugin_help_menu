"""在真实的 AstrBot 里跑：扫描指令、指令处理、函数工具。没装 AstrBot 时跳过。"""

from __future__ import annotations

import importlib
from types import SimpleNamespace

import pytest

from conftest import ROOT, FakeRenderer, logger

pytest.importorskip("astrbot.core.star.star_handler")

from astrbot.api.event import MessageChain, MessageEventResult, filter  # noqa: E402
from astrbot.core.provider.register import llm_tools  # noqa: E402
from astrbot.core.star.star_handler import star_handlers_registry  # noqa: E402

main = importlib.import_module(f"{ROOT.name}.main")
scanner = importlib.import_module(f"{ROOT.name}.core.scanner")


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


class FakeEvent:
    def __init__(self, admin: bool = False) -> None:
        self.admin = admin
        self.extra: dict = {}
        self.sent: list = []

    def is_admin(self):
        return self.admin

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

    def build(**config):
        routes = {}
        context = SimpleNamespace(
            get_all_stars=lambda: [star()],
            get_config=lambda: {"wake_prefix": ["/", "#"]},
            register_web_api=lambda path, view, methods, desc: routes.__setitem__((methods[0], path), view),
        )
        plugin = main.HelpMenuPlugin(context, config)
        plugin.routes = routes
        plugin.menu.renderer = FakeRenderer()
        return plugin

    return build


async def replies(plugin, event, *args):
    return [x.chain[0] async for x in plugin.help_menu(event, *args)]


async def test_command(make):
    plugin = make()
    (image,) = await replies(plugin, FakeEvent())
    assert type(image).__name__ == "Image"
    await replies(plugin, FakeEvent(), "别的字")
    assert len(plugin.menu.renderer.calls) == 1

    (denied,) = await replies(plugin, FakeEvent(), "refresh")
    assert "管理员" in denied.text
    assert len(plugin.menu.renderer.calls) == 1
    (image,) = await replies(plugin, FakeEvent(admin=True), "Refresh")
    assert type(image).__name__ == "Image"
    assert len(plugin.menu.renderer.calls) == 2
    assert plugin.menu.renderer.calls[0]["prefix"] == "/ #"


async def test_command_falls_back_to_text(make):
    plugin = make()
    plugin.menu.renderer.error = RuntimeError("坏了")
    (text,) = await replies(plugin, FakeEvent())
    assert "签到" in text.text and "重置" not in text.text


async def test_tool(make):
    tool = next(x for x in llm_tools.func_list if x.name == main.TOOL_NAME)
    assert tool.parameters["properties"] == {}
    assert "有哪些功能" in tool.description

    plugin, event = make(), FakeEvent()
    assert "已发送" in await plugin.send_help_menu(event)
    assert "重复" in await plugin.send_help_menu(event)
    assert len(event.sent) == 1

    plugin.menu.renderer.error = RuntimeError("坏了")
    plugin.menu.save({"header": {"title": "x"}})
    failed = FakeEvent()
    assert "签到" in await plugin.send_help_menu(failed)
    assert failed.sent == []


async def test_tool_switch(make):
    removed = []
    request = SimpleNamespace(func_tool=SimpleNamespace(remove_tool=removed.append))
    await make().hide_disabled_tool(FakeEvent(), request)
    assert removed == []
    await make(enable_llm_tool=False).hide_disabled_tool(FakeEvent(), request)
    assert removed == [main.TOOL_NAME]
    await make(enable_llm_tool=False).hide_disabled_tool(FakeEvent(), SimpleNamespace(func_tool=None))


def test_routes_are_registered(make):
    plugin = make()
    assert set(plugin.routes) == {(method, f"/{main.SELF_NAME}/{path}") for method, path in plugin.api.routes}
