"""排版校验、持久化和导入导出。"""

from __future__ import annotations

import json
import os
from io import BytesIO

import pytest
from PIL import Image

from astrbot_plugin_help_menu.core.schema import (
    LayoutError,
    default_layout,
    normalize_layout,
)
from astrbot_plugin_help_menu.core.storage import (
    AssetStore,
    FontStore,
    LayoutStore,
    StorageError,
    export_layout,
    import_layout,
)
from conftest import ROOT, logger
from conftest import picture as png


def test_default_is_stable():
    layout, warnings = normalize_layout(default_layout())
    assert layout == default_layout()
    assert warnings == []


def test_bad_values_fall_back_one_by_one():
    raw = {
        "sections": [
            {"id": "custom:a", "title": " 常用\n功能 ", "span": "huge", "column": 99, "commands": ["x/1", "x/1", 3]},
            {"id": "custom:a", "title": "重复"},
            {"id": "../../etc"},
            "文字",
            {"id": "plugin:b", "commands": ["x/1", "x/2"], "color": "#ABCDEF"},
        ],
        "hidden_commands": ["a/1", None, "a/1"],
        "shown_commands": ["a/1", "a/2"],
        "command_overrides": {"a/1": {"name": "", "desc": ""}, "a/2": 5, "a/3": {"name": "新名"}},
        "custom_commands": [{"id": "1", "name": "签到", "section": "bad"}, {"id": "2", "name": ""}, {"id": "a b"}],
        "theme": {"preset": "x", "width": 99999, "gap": "宽", "card_color": "red;}", "background_image": "../a.webp"},
        "header": {"title": "我的菜单", "badges": ["version", "evil", "plugins"], "show": "yes"},
    }
    layout, warnings = normalize_layout(raw)
    assert [x["id"] for x in layout["sections"]] == ["custom:a", "plugin:b"]
    first, second = layout["sections"]
    assert (first["title"], first["span"], first["column"]) == ("常用 功能", "auto", None)
    assert first["commands"] == ["x/1", "3"]
    assert second["commands"] == ["x/2"]  # 一条指令只属于一个板块
    assert second["color"] == "#abcdef"
    assert layout["hidden_commands"] == ["a/1"]
    assert layout["shown_commands"] == ["a/2"]
    assert layout["command_overrides"] == {"a/1": {"desc": ""}, "a/3": {"name": "新名"}}
    assert [(x["name"], x["section"]) for x in layout["custom_commands"]] == [("签到", "misc")]
    theme, default = layout["theme"], default_layout()["theme"]
    assert (theme["preset"], theme["width"], theme["gap"]) == ("sky", 2400, default["gap"])
    assert (theme["card_color"], theme["background_image"]) == ("", "")
    assert layout["header"]["title"] == "我的菜单"
    assert layout["header"]["badges"] == ["plugins", "version"]
    assert layout["header"]["show"] is True
    assert warnings
    assert normalize_layout(layout) == (layout, [])


@pytest.mark.parametrize("raw", [None, [], "x", {}, {"foo": 1}, {"version": 1}, {"version": 99, "theme": {}}])
def test_not_a_layout(raw):
    with pytest.raises(LayoutError):
        normalize_layout(raw)


def test_odd_numbers_and_characters():
    layout, _ = normalize_layout(
        {"theme": {"gap": float("nan"), "radius": float("inf"), "columns": True, "width": 10**400, "command_prefix": "bot\ud800 "},
         "sections": [{"id": "plugin:\udfff"}],
         "header": {"title": "a\x00b\ud800\u202ec"}}
    )  # fmt: skip
    default = default_layout()["theme"]
    assert [layout["theme"][x] for x in ("gap", "radius", "columns", "width")] == [
        default[x] for x in ("gap", "radius", "columns", "width")
    ]
    assert layout["theme"]["command_prefix"] == "bot "
    assert layout["header"]["title"] == "abc"
    json.dumps(layout, ensure_ascii=False).encode()  # 能写进文件


def test_store_keeps_broken_file(tmp_path):
    (tmp_path / "layout.json").write_text("{坏的", encoding="utf-8")
    store = LayoutStore(tmp_path, logger)
    assert store.layout == default_layout()
    backups = list(tmp_path.glob("layout.broken-*.json"))
    assert [x.read_text(encoding="utf-8") for x in backups] == ["{坏的"]

    store.save({"header": {"title": "新标题"}})
    assert LayoutStore(tmp_path, logger).layout["header"]["title"] == "新标题"
    before = store.path.read_bytes()
    with pytest.raises(LayoutError):
        store.save({"nothing": 1})
    assert store.path.read_bytes() == before


def test_export_import_round_trip(tmp_path):
    assets, fonts = AssetStore(tmp_path / "a"), FontStore(tmp_path / "a")
    layout = default_layout()
    layout["theme"]["background_image"] = assets.add(png())
    layout["sections"] = normalize_layout({"sections": [{"id": "custom:x", "title": "常用", "commands": ["a/b"]}]})[0]["sections"]
    bundle = export_layout(layout, assets, fonts)

    other = AssetStore(tmp_path / "b")
    restored, warnings = import_layout(bundle, other, FontStore(tmp_path / "b"))
    assert restored == layout
    assert warnings == []
    assert other.path(layout["theme"]["background_image"])


def test_import_tolerates_missing_parts(tmp_path):
    assets, fonts = AssetStore(tmp_path), FontStore(tmp_path)
    layout = default_layout()
    layout["theme"].update(background_image="0" * 16 + ".webp", font="没有.ttf")
    layout["header"]["image"] = "1" * 16 + ".webp"
    bundle = {"format": "astrbot_help_menu_layout", "layout": layout, "assets": {"1" * 16 + ".webp": "AAAA"}, "fonts": []}
    restored, warnings = import_layout(json.dumps(bundle).encode(), assets, fonts)
    assert restored == default_layout()
    assert len(warnings) == 2


@pytest.mark.parametrize("data", [b"", b"{", b"\xff\xfe", b"[]", b'{"a":1}', b"[" * 100_000])
def test_import_rejects_garbage(tmp_path, data):
    with pytest.raises(LayoutError):
        import_layout(data, AssetStore(tmp_path), FontStore(tmp_path))


def test_woff2_is_unpacked_on_upload(tmp_path):
    fonts = FontStore(tmp_path)
    data = (ROOT / "views/dashboard/canvas/fonts/sc-latin.woff2").read_bytes()
    name = fonts.add("我的字体.woff2", data)
    assert name == "我的字体.ttf"
    assert fonts.path(name).read_bytes()[:4] == b"\x00\x01\x00\x00"
    assert [x["id"] for x in fonts.list()] == [name]


def test_font_name_matches_layout(tmp_path):
    fonts = FontStore(tmp_path)
    name = fonts.add("My  Font\t 1.woff2", (ROOT / "views/dashboard/canvas/fonts/sc-latin.woff2").read_bytes())
    layout, _ = normalize_layout({"theme": {"font": name}})
    assert fonts.path(layout["theme"]["font"])


def test_replaced_image_is_kept_for_a_day(tmp_path):
    assets = AssetStore(tmp_path)
    name = assets.add(png())
    os.utime(assets.path(name), (1, 1))  # 很久以前上传的
    assets.touch({name, "不存在"})
    assets.prune(set())
    assert assets.path(name)
    os.utime(assets.path(name), (1, 1))
    assets.prune(set())
    assert not assets.path(name)


def test_uploads_are_checked(tmp_path):
    assets, fonts = AssetStore(tmp_path), FontStore(tmp_path)
    for data in (b"<svg onload=alert(1)>", b"", png()[:60]):
        with pytest.raises(StorageError):
            assets.add(data)
    for name, data in (("a.ttf", b"not a font"), ("a.exe", b"OTTO"), ("a.ttc", b"ttcf"), ("a.ttf", b"OTTO" + b"\0" * 50)):
        with pytest.raises(StorageError):
            fonts.add(name, data)
    assert assets.path("../layout.json") is None
    for name in ("../layout.json", "..\\a.ttf", "/etc/a.ttf", ".a.ttf", None, 3):
        assert fonts.path(name) is None
        assert fonts.remove(name) is False


def test_phone_photo_with_second_picture(tmp_path):
    output = BytesIO()
    photo = Image.new("RGB", (60, 40), "red")
    photo.save(output, "MPO", save_all=True, append_images=[photo])
    assets = AssetStore(tmp_path)
    assert assets.path(assets.add(output.getvalue()))


def test_uploading_an_old_picture_again_keeps_it(tmp_path):
    assets = AssetStore(tmp_path)
    name = assets.add(png())
    os.utime(assets.path(name), (0, 0))
    assert assets.add(png()) == name
    assets.prune(set())
    assert assets.path(name)
