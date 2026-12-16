"""把帮助图要用的字体裁剪到只剩用到的字，随页面一起交给文转图服务。

服务端没有插件自带的字体，也没有用户上传的字体；整份带上有好几 MB，裁剪后一般不到 0.5 MB。
"""

from __future__ import annotations

import base64
import logging
import re
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from typing import Any

from .merger import CANVAS_DIR

CUSTOM_FAMILY = "HM Custom"
# 裁剪时每一步都会写一条 INFO 日志，几十个切片会把 AstrBot 的日志刷满
logging.getLogger("fontTools").setLevel(logging.WARNING)
_FACE = re.compile(r"@font-face\{(.*?)\}", re.S)


def _ranges(text: str) -> frozenset[int]:
    codes: set[int] = set()
    for part in text.split(","):
        start, _, end = part.strip()[2:].partition("-")
        codes.update(range(int(start, 16), int(end or start, 16) + 1))
    return frozenset(codes)


@lru_cache(maxsize=1)
def _faces() -> list[dict[str, Any]]:
    """自带字体的切片，来自网页预览用的 fonts.css。"""
    faces = []
    for block in _FACE.findall((CANVAS_DIR / "fonts.css").read_text(encoding="utf-8")):
        fields = dict(item.split(":", 1) for item in block.split(";") if ":" in item)
        faces.append(
            {
                "family": fields["font-family"].strip().strip("'\""),
                "weight": fields.get("font-weight", "400").strip(),
                "range": fields["unicode-range"].strip(),
                "codes": _ranges(fields["unicode-range"]),
                "path": CANVAS_DIR / re.search(r"url\(([^)]+)\)", fields["src"])[1].strip("'\""),
            }
        )
    return faces


def _drop_unused_emoji(font: Any, keep: frozenset[str]) -> None:
    """彩色字体先去掉用不到的表情。fontTools 会把全部表情展开再丢弃，慢十几倍。"""
    table = getattr(font["COLR"], "table", None) if "COLR" in font else None
    if table is not None and table.BaseGlyphList:
        records = table.BaseGlyphList.BaseGlyphPaintRecord
        table.BaseGlyphList.BaseGlyphPaintRecord = [record for record in records if record.BaseGlyph in keep]


def _subset(path: Path, codes: frozenset[int]) -> str:
    from fontTools import subset
    from fontTools.ttLib import TTFont

    class Subsetter(subset.Subsetter):
        def _subset_glyphs(self, font: Any) -> None:
            _drop_unused_emoji(font, self.glyphs_colred)
            super()._subset_glyphs(font)

    options = subset.Options()
    options.layout_features = ["*"]
    options.notdef_outline = True
    options.ignore_missing_glyphs = True
    options.ignore_missing_unicodes = True
    with TTFont(path, lazy=True, recalcTimestamp=False) as font:
        subsetter = Subsetter(options)
        subsetter.populate(unicodes=codes)
        subsetter.subset(font)
        font.flavor = "woff"
        output = BytesIO()
        font.save(output)
    return base64.b64encode(output.getvalue()).decode()


class FontEmbedder:
    """记住上一次裁剪的结果：多数改动只涉及几个字，没变的切片不用重做。"""

    def __init__(self) -> None:
        self._cache: dict[tuple[str, int, frozenset[int]], str] = {}

    def embed(self, text: str, custom: Path | None) -> tuple[list[dict[str, str]], str]:
        """返回 (字体列表, 上传的字体不能用的原因)。"""
        # 连接符和变体选择符用来拼组合表情
        codes = frozenset(map(ord, text)) | {0x20, 0x200D, 0xFE0F}
        cache: dict[tuple[str, int, frozenset[int]], str] = {}

        def cut(path: Path, wanted: frozenset[int]) -> str:
            key = (str(path), path.stat().st_mtime_ns, wanted)
            cache[key] = cache.get(key) or self._cache.get(key) or _subset(path, wanted)
            return cache[key]

        fonts, problem = [], ""
        # 连接符本身不值得单独带一个切片
        used = [face for face in _faces() if not codes & face["codes"] <= {0x200D, 0xFE0F}]
        for face in used:
            # 几条声明共用一个文件时按合起来的字裁剪，只做一次
            shared = frozenset().union(*(x["codes"] for x in used if x["path"] == face["path"]))
            item = {key: face[key] for key in ("family", "weight", "range")}
            fonts.append({**item, "data": cut(face["path"], codes & shared)})
        if custom:
            try:
                fonts.append({"family": CUSTOM_FAMILY, "weight": "", "range": "", "data": cut(custom, codes)})
            except Exception as exc:
                problem = str(exc).strip() or type(exc).__name__
        self._cache = cache
        return fonts, problem
