"""合并规则：直接跑网页和出图共用的 resolve.js，并和文字版的显隐规则对照。"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from astrbot_plugin_help_menu.core.merger import compact, text_menu
from astrbot_plugin_help_menu.core.renderer import page_width
from astrbot_plugin_help_menu.core.schema import normalize_layout
from conftest import ROOT, command, make_scan, plugin


def _node() -> str | None:
    if path := shutil.which("node"):
        return path
    try:
        import playwright
    except ImportError:
        return None
    # playwright 自带一个 Node
    return next((str(x) for x in (Path(playwright.__file__).parent / "driver").glob("node*") if x.is_file()), None)


NODE = _node()
pytestmark = pytest.mark.skipif(NODE is None, reason="没有 Node")


def resolve(scan, **layout):
    """完整数据和精简后的数据画出来必须一样。"""
    full = normalize_layout({"sections": [], **layout})[0]
    result = run_resolve({"scan": scan, "layout": full})
    slim_scan, slim_layout = compact(scan, full)
    slim = run_resolve({"scan": slim_scan, "layout": slim_layout})
    assert looks(slim) == looks(result)
    assert page_width(slim_layout, slim["stats"]["commands"]) == result["width"]
    return result


def looks(result):
    """只比较会画出来的部分。"""
    for section in result["sections"]:
        section.pop("logo")
        for item in section["items"]:
            for key in ("original", "edited"):
                item.pop(key, None)
    return result


def run_resolve(data):
    url = (ROOT / "views/dashboard/canvas/resolve.js").as_uri()
    script = (
        f"import({json.dumps(url)}).then(m => {{ const r = m.resolve(JSON.parse(require('fs').readFileSync(0, 'utf8')));"
        "console.log(JSON.stringify(r)); })"
    )
    done = subprocess.run([NODE, "-e", script], input=json.dumps(data).encode(), capture_output=True, check=False)
    assert done.returncode == 0, done.stderr.decode()
    return json.loads(done.stdout)


def names(result):
    return {section["id"]: [item["name"] for item in section["items"]] for section in result["sections"]}


ORDERED = [{"id": "plugin:music", "commands": ["music/play"]}, {"id": "custom:a", "title": "常用", "commands": ["weather/now"]}]


def test_default_hides_admin():
    result = resolve(make_scan())
    assert names(result) == {"plugin:weather": ["天气", "一周天气"], "plugin:music": ["点歌"]}
    assert names(resolve(make_scan(), theme={"show_admin": True}))["plugin:music"] == ["点歌", "禁歌"]
    assert names(resolve(make_scan(), shown_commands=["music/ban"]))["plugin:music"] == ["点歌", "禁歌"]


def test_new_plugin_is_appended_without_moving_others():
    before = names(resolve(make_scan(), sections=ORDERED))
    scan = make_scan()
    scan["plugins"].insert(0, plugin("aaa", "新插件", command("aaa/x", "新指令")))
    scan["plugins"][2]["commands"].append(command("music/stop", "停歌"))
    after = names(resolve(scan, sections=ORDERED))
    assert list(before) == ["plugin:music", "custom:a", "plugin:weather"]
    assert [x for x in after if x in before] == list(before)
    assert after["plugin:aaa"] == ["新指令"]
    assert after["plugin:music"] == ["点歌", "停歌"]


def test_uninstalled_plugin_is_filtered():
    scan = make_scan()
    scan["plugins"] = scan["plugins"][1:]
    layout = {
        "sections": [*ORDERED, {"id": "plugin:weather", "commands": ["weather/week"]}],
        "command_overrides": {"weather/now": {"name": "旧"}},
        "custom_commands": [{"id": "1", "name": "说明书", "section": "plugin:weather"}],
    }
    # 卸载插件的指令消失，放在它下面的自定义指令不丢
    assert names(resolve(scan, **layout)) == {"plugin:music": ["点歌"], "misc": ["说明书"]}
    # 重新装回来后位置和文案都还在
    back = names(resolve(make_scan(), **layout))
    assert back["custom:a"] == ["旧"]
    assert back["plugin:weather"] == ["一周天气", "说明书"]


def test_hide_and_override():
    layout = {
        "hidden_commands": ["weather/week", "custom:2"],
        "hidden_plugins": ["music"],
        "command_overrides": {"weather/now": {"name": "查天气", "aliases": ["天"], "desc": "新说明"}},
        "custom_commands": [{"id": "1", "name": "官网", "section": "misc"}, {"id": "2", "name": "隐藏的", "section": "misc"}],
    }
    result = resolve(make_scan(), **layout)
    assert names(result) == {"plugin:weather": ["查天气"], "misc": ["官网"]}
    assert result["sections"][0]["items"][0]["desc"] == "新说明"
    text = text_menu(make_scan(), normalize_layout(layout)[0])
    assert "查天气" in text and "官网" in text and "点歌" not in text and "隐藏的" not in text


def test_custom_command_under_hidden_plugin():
    layout = {"hidden_plugins": ["music"], "custom_commands": [{"id": "1", "name": "歌单", "section": "plugin:music"}]}
    result = resolve(make_scan(), **layout)
    assert {x["title"]: len(x["items"]) for x in result["sections"]} == {"天气": 2, "点歌": 1}


def test_section_keeps_its_title_when_only_moved_commands_are_left():
    scan = make_scan()
    scan["plugins"][1]["logo"] = "图标"
    sections = [{"id": "plugin:music", "icon": "logo", "commands": ["weather/now"]}]
    result = resolve(scan, hidden_commands=["music/play"], sections=sections)
    assert {x["title"]: len(x["items"]) for x in result["sections"]} == {"点歌": 1, "天气": 1}
    slim, _ = compact(scan, normalize_layout({"hidden_commands": ["music/play"], "sections": sections})[0])
    assert [x["logo"] for x in slim["plugins"]] == ["", "图标"]


def test_empty_sections_do_not_take_a_color():
    result = resolve(make_scan(), sections=[{"id": "custom:empty", "title": "空的"}, *ORDERED])
    plain = resolve(make_scan(), sections=ORDERED)
    assert [x["color"] for x in result["sections"] if x["items"]] == [x["color"] for x in plain["sections"]]


def test_order_does_not_depend_on_hidden_commands():
    scan = {"plugins": [plugin(x, x, command(f"{x}/1", x)) for x in "ab"]}
    custom = [{"id": "1", "name": "说明书", "section": "plugin:a"}]
    assert list(names(resolve(scan, hidden_commands=["a/1"], custom_commands=custom))) == ["plugin:a", "plugin:b"]
    # 已卸载插件的板块里只剩隐藏的指令
    sections = [{"id": "plugin:gone", "commands": ["b/1"]}]
    custom = [{"id": "1", "name": "说明书", "section": "plugin:gone"}]
    result = resolve(scan, hidden_commands=["b/1"], custom_commands=custom, sections=sections)
    assert list(names(result)) == ["plugin:a", "misc"]


@pytest.mark.parametrize("count", [1, 24, 25, 130, 131, 260, 261, 400, 401])
def test_auto_width(count):
    scan = {"plugins": [plugin("a", "甲", *(command(f"a/{x}", f"指令{x}") for x in range(count)))]}
    resolve(scan, theme={"gap": 30})
    resolve(scan, theme={"columns": 3, "width": 1500})


def test_empty():
    assert resolve({"plugins": []})["sections"] == []
    assert "没有" in text_menu({"plugins": []}, normalize_layout({"sections": []})[0])


def test_folder_is_not_sent_to_renderer():
    scan = make_scan()
    for item in scan["plugins"]:
        item["folder"] = f"astrbot_plugin_{item['name']}"
    slim, _ = compact(scan, normalize_layout({"sections": []})[0])
    assert slim["plugins"] and all("folder" not in item for item in slim["plugins"])


@pytest.mark.parametrize(
    ("counts", "columns", "wide"),
    [
        ((5,), 2, 1),  # 只有一个板块
        ((7, 32), 3, 2),  # 大的跨栏后只剩一个，也跨栏
        ((32, 5, 5), 2, 1),  # 剩两个就排两栏
        ((2, 44, 10, 1, 77), 3, 1),
        ((10, 10, 10, 10), 3, 0),  # 坐得满就不变
    ],
)
def test_auto_columns_leave_no_empty_column(counts, columns, wide):
    scan = {"plugins": [plugin(f"p{i}", *(command(f"p{i}/{n}", f"c{i}-{n}") for n in range(size))) for i, size in enumerate(counts)]}
    result = resolve(scan)
    assert (result["columns"], sum(x["full"] for x in result["sections"])) == (columns, wide)
    # 自己选的栏数照用
    assert resolve(scan, theme={"columns": 6, "width": 1500})["columns"] == 6
