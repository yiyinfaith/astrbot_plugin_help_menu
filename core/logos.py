"""插件图标的小图，板块图标选「插件图标」时用。

一张图标要压缩几十毫秒，几十个插件加起来会明显卡住 AstrBot，所以扫描时只记文件标识，
真正要用时再在线程里压缩。
"""

from __future__ import annotations

import base64
import hashlib
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from typing import Any

from PIL import Image


def logo_key(path: Any) -> str:
    """图标文件的标识，只有内容变了才会变；没有图标返回空字符串。"""
    if not path:
        return ""
    try:
        stat = Path(path).stat()
        return f"{_digest(str(path), stat.st_mtime_ns, stat.st_size)}|{path}"
    except OSError:
        return ""


@lru_cache(maxsize=512)
def _digest(path: str, mtime: int, size: int) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()[:16]


@lru_cache(maxsize=512)
def _data_url(key: str) -> str:
    try:
        with Image.open(key.split("|", 1)[1]) as image:
            image = image.convert("RGBA")
        image.thumbnail((96, 96), Image.Resampling.LANCZOS)
        output = BytesIO()
        image.save(output, "WEBP", quality=85)
    except Exception:
        return ""
    return "data:image/webp;base64," + base64.b64encode(output.getvalue()).decode()


def with_logos(scan: dict[str, Any]) -> dict[str, Any]:
    """把图标标识换成图片内容。较慢，要在线程里调用。"""
    return {"plugins": [{**plugin, "logo": _data_url(plugin["logo"]) if plugin["logo"] else ""} for plugin in scan["plugins"]]}
