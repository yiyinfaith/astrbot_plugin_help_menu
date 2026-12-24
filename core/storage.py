"""插件数据目录里的文件：排版、图片素材、字体，以及排版的导入导出。"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
import re
import tempfile
import time
from io import BytesIO
from pathlib import Path
from typing import Any

from PIL import Image, ImageFont, ImageOps

from .schema import (
    ASSET_ID,
    EXPORT_FORMAT,
    LayoutError,
    default_layout,
    normalize_layout,
)

MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_IMAGE_PIXELS = 60_000_000
MAX_IMAGE_SIDE = 2600
MAX_FONT_BYTES = 40 * 1024 * 1024
MAX_IMPORT_BYTES = 100 * 1024 * 1024
FONT_TYPES = {
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
}
_FONT_MAGIC = (b"\x00\x01\x00\x00", b"OTTO", b"true", b"wOFF", b"wOF2")


class StorageError(ValueError):
    """文件不符合要求，消息可以直接给用户看。"""


def write_atomic(path: Path, data: bytes) -> None:
    """先写临时文件再替换，中途断电或出错不会留下半个文件。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name[:40]}.")
    try:
        with os.fdopen(handle, "wb") as file:
            file.write(data)
        os.chmod(temp, 0o644)
        os.replace(temp, path)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise


class LayoutStore:
    def __init__(self, data_dir: Path, logger: Any) -> None:
        self.path = data_dir / "layout.json"
        self._logger = logger
        self.layout = self._load()

    def _load(self) -> dict[str, Any]:
        if not self.path.exists():
            return default_layout()
        try:
            layout, warnings = normalize_layout(json.loads(self.path.read_text(encoding="utf-8-sig")))
        except (OSError, ValueError, RecursionError) as exc:
            self._logger.error(f"[帮助菜单] layout.json 无法读取，暂用默认排版：{exc}")
            backup = self.path.with_name(f"layout.broken-{time.strftime('%Y%m%d%H%M%S')}.json")
            try:
                self.path.replace(backup)
                self._logger.warning(f"[帮助菜单] 原文件已改名为 {backup.name}")
            except OSError:
                pass
            return default_layout()
        for warning in warnings:
            self._logger.warning(f"[帮助菜单] layout.json：{warning}")
        return layout

    def save(self, raw: Any) -> list[str]:
        """校验后写入，返回修正说明。内容不是排版时抛出 LayoutError，原文件不动。"""
        layout, warnings = normalize_layout(raw)
        write_atomic(self.path, json.dumps(layout, ensure_ascii=False, indent=2).encode("utf-8"))
        self.layout = layout
        return warnings


class AssetStore:
    """背景图、横幅图和头像。文件名是内容哈希，同一张图只存一份。"""

    def __init__(self, data_dir: Path) -> None:
        self.dir = data_dir / "assets"

    def add(self, data: bytes) -> str:
        if len(data) > MAX_IMAGE_BYTES:
            raise StorageError(f"图片不能超过 {MAX_IMAGE_BYTES // 1024 // 1024} MB")
        try:
            with Image.open(BytesIO(data)) as source:
                # 很多手机拍的 JPG 里还带着第二张图，Pillow 认成 MPO
                if source.format not in ("PNG", "JPEG", "MPO", "WEBP"):
                    raise StorageError("只支持 PNG、JPG 和 WebP 图片")
                if source.width * source.height > MAX_IMAGE_PIXELS:
                    raise StorageError("图片尺寸太大，请缩小后再上传")
                source.load()
                image = ImageOps.exif_transpose(source)
            # 统一重新编码：缩到够用的尺寸，顺带去掉位置等附加信息
            image.thumbnail((MAX_IMAGE_SIDE, MAX_IMAGE_SIDE), Image.Resampling.LANCZOS)
            alpha = image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info
            output = BytesIO()
            image.convert("RGBA" if alpha else "RGB").save(output, "WEBP", quality=90, method=4)
        except StorageError:
            raise
        except Exception as exc:
            raise StorageError("图片无法识别或已损坏") from exc
        encoded = output.getvalue()
        name = f"{hashlib.sha256(encoded).hexdigest()[:16]}.webp"
        if self.path(name):
            self.touch({name})
        else:
            write_atomic(self.dir / name, encoded)
        return name

    def restore(self, name: str, data: bytes) -> str:
        """导入时写回图片。内容没变过的原样保存，保证文件名和导出时一致。"""
        if ASSET_ID.fullmatch(name) and hashlib.sha256(data).hexdigest()[:16] == name[:16]:
            try:
                with Image.open(BytesIO(data)) as image:
                    ok = image.format == "WEBP" and max(image.size) <= MAX_IMAGE_SIDE
                    image.verify()
            except Exception:
                ok = False
            if ok:
                write_atomic(self.dir / name, data)
                return name
        return self.add(data)

    def path(self, name: Any) -> Path | None:
        if not isinstance(name, str) or not ASSET_ID.fullmatch(name):
            return None
        path = self.dir / name
        return path if path.is_file() else None

    def data_url(self, name: str) -> str | None:
        if not (path := self.path(name)):
            return None
        return "data:image/webp;base64," + base64.b64encode(path.read_bytes()).decode()

    def touch(self, names: set[str]) -> None:
        """从现在起重新计算保留时间。刚换下来的图片留一天，撤销后还能用。"""
        for name in names:
            if path := self.path(name):
                os.utime(path)

    def prune(self, keep: set[str], *, older_than: float = 24 * 3600) -> None:
        """清掉没有用到的图片；刚上传的留一天，避免误删正在编辑的。"""
        if not self.dir.is_dir():
            return
        for path in self.dir.iterdir():
            if path.name not in keep and path.is_file() and time.time() - path.stat().st_mtime > older_than:
                path.unlink(missing_ok=True)


def _font_title(data: bytes) -> str | None:
    """字体名称。无法识别返回 None；名称是乱码返回空字符串。"""
    try:
        family, style = ImageFont.truetype(BytesIO(data), 16).getname()
    except Exception:
        return None
    # 老字体的名称常用本地编码，读出来是乱码
    if not family or any(ord(char) < 32 or 0x7F <= ord(char) < 0x250 or char in "?\ufffd" for char in family):
        return ""
    return family if not style or style.lower() in ("regular", "normal") else f"{family} {style}"


def _unpack_woff2(data: bytes) -> bytes:
    """转成普通 TTF/OTF。出图时要裁剪字体，每次都解开几万个字的 WOFF2 会很慢，上传时转一次就好。"""
    from fontTools.ttLib import TTFont

    output = BytesIO()
    with TTFont(BytesIO(data)) as font:
        font.flavor = None
        font.save(output)
    return output.getvalue()


class FontStore:
    """用户上传的字体，放在数据目录的 fonts/。"""

    def __init__(self, data_dir: Path) -> None:
        self.dir = data_dir / "fonts"
        self._titles: dict[tuple[str, int, int], str] = {}

    def path(self, name: Any) -> Path | None:
        if not name or not isinstance(name, str) or any(x in name for x in "/\\:") or name.startswith("."):
            return None
        if Path(name).suffix.lower() not in FONT_TYPES:
            return None
        path = self.dir / name
        return path if path.is_file() else None

    def _title(self, path: Path) -> str:
        stat = path.stat()
        key = (str(path), stat.st_size, stat.st_mtime_ns)
        if key not in self._titles:
            self._titles[key] = _font_title(path.read_bytes()) or path.stem
        return self._titles[key]

    def list(self) -> list[dict[str, Any]]:
        if not self.dir.is_dir():
            return []
        paths = [path for path in sorted(self.dir.iterdir()) if self.path(path.name)]
        return [{"id": path.name, "title": self._title(path), "size": path.stat().st_size} for path in paths]

    def add(self, filename: Any, data: bytes) -> str:
        if len(data) > MAX_FONT_BYTES:
            raise StorageError(f"字体不能超过 {MAX_FONT_BYTES // 1024 // 1024} MB")
        base = Path(str(filename or "").replace("\\", "/").rpartition("/")[2])
        suffix = base.suffix.lower()
        if suffix == ".ttc" or data[:4] == b"ttcf":
            raise StorageError("TTC 是多个字体的合集，请先拆成单个 TTF 或 OTF 再上传")
        if suffix not in FONT_TYPES or data[:4] not in _FONT_MAGIC:
            raise StorageError("只支持 TTF、OTF、WOFF 和 WOFF2 字体文件")
        if _font_title(data) is None:
            raise StorageError("字体文件无法识别或已损坏")
        if suffix == ".woff2":
            try:
                data = _unpack_woff2(data)
            except Exception as exc:
                raise StorageError("字体文件无法识别或已损坏") from exc
            suffix = ".otf" if data[:4] == b"OTTO" else ".ttf"
        # 连续空格要合并：排版里的文字会合并空格，不然按名字找不到文件
        stem = " ".join(re.sub(r"[^\w\-. ()（）]", "_", base.stem).split()).strip(" .")[:60].strip() or "font"
        name = f"{stem}{suffix}"
        if (self.dir / name).exists() and (self.dir / name).read_bytes() != data:
            name = f"{stem}-{hashlib.sha256(data).hexdigest()[:6]}{suffix}"
        if not (self.dir / name).exists():
            write_atomic(self.dir / name, data)
        return name

    def remove(self, name: Any) -> bool:
        path = self.path(name)
        if not path:
            return False
        path.unlink()
        return True


_ASSET_FIELDS = (("theme", "background_image"), ("header", "image"), ("header", "logo"))


def layout_assets(layout: dict[str, Any]) -> list[str]:
    names = [layout[group][key] for group, key in _ASSET_FIELDS]
    return [name for name in dict.fromkeys(names) if name]


def export_layout(layout: dict[str, Any], assets: AssetStore, fonts: FontStore, *, include_font: bool = False) -> bytes:
    """导出为一个自包含的文件：排版加图片，字体按需附带。"""
    bundle: dict[str, Any] = {"format": EXPORT_FORMAT, "layout": layout, "assets": {}, "fonts": {}}
    for name in layout_assets(layout):
        if path := assets.path(name):
            bundle["assets"][name] = base64.b64encode(path.read_bytes()).decode()
    font = layout["theme"]["font"]
    if include_font and (path := fonts.path(font)):
        bundle["fonts"][font] = base64.b64encode(path.read_bytes()).decode()
    return json.dumps(bundle, ensure_ascii=False, indent=2).encode("utf-8")


def _decode(packed: Any, name: str, limit: int) -> bytes | None:
    value = packed.get(name) if isinstance(packed, dict) else None
    if not isinstance(value, str) or len(value) > limit * 4 // 3 + 8:
        return None
    try:
        return base64.b64decode(value, validate=True) or None
    except (binascii.Error, ValueError):
        return None


def import_layout(data: bytes, assets: AssetStore, fonts: FontStore) -> tuple[dict[str, Any], list[str]]:
    """读取导出的文件：存好图片和字体，返回排版。排版本身由用户确认后再保存。"""
    if len(data) > MAX_IMPORT_BYTES:
        raise LayoutError("文件太大")
    try:
        raw = json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, ValueError, RecursionError) as exc:
        raise LayoutError("文件不是有效的 JSON") from exc
    if not isinstance(raw, dict):
        raise LayoutError("文件不是帮助菜单的排版")
    # 也接受直接拿 layout.json 来导入
    bundle = raw if raw.get("format") == EXPORT_FORMAT else {"layout": raw}
    layout, warnings = normalize_layout(bundle.get("layout"))

    for group, key in _ASSET_FIELDS:
        name = layout[group][key]
        if not name:
            continue
        if assets.path(name):
            assets.touch({name})  # 重新计算保留时间，保存前不会被清掉
            continue
        content = _decode(bundle.get("assets"), name, MAX_IMAGE_BYTES)
        try:
            layout[group][key] = assets.restore(name, content) if content else ""
        except StorageError:
            layout[group][key] = ""
        if not layout[group][key]:
            warnings.append("有一张图片缺失或无法识别，已去掉")

    font = layout["theme"]["font"]
    if font and not fonts.path(font):
        content = _decode(bundle.get("fonts"), font, MAX_FONT_BYTES)
        try:
            layout["theme"]["font"] = fonts.add(font, content) if content else ""
        except StorageError:
            layout["theme"]["font"] = ""
        if not layout["theme"]["font"]:
            warnings.append(f"没有找到字体「{font}」，已改用默认字体")
    return layout, list(dict.fromkeys(warnings))
