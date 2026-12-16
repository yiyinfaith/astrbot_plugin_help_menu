"""监听在 AstrBot 面板里对指令的修改。

改指令名、开关和权限时 AstrBot 不通知插件，但都会写数据库，用 SQLAlchemy 的事件接口就能知道；
唤醒前缀存在配置文件里，由系统通知文件变化。两种都不是定时检查，没有修改时不做任何事。
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from pathlib import Path
from typing import Any

from astrbot.core.db.po import CommandConfig, Preference
from sqlalchemy import event

# 指令权限在偏好设置表里的键名
PERMISSION_KEY = "alter_cmd"
_WRITES = [(model, name) for model in (CommandConfig, Preference) for name in ("after_insert", "after_update")]


class HostWatcher:
    def __init__(self, logger: Any, changed: Callable[[], None], prefix: Callable[[], str], config_path: str | None) -> None:
        self._logger = logger
        self._changed = changed
        self._prefix = prefix
        self._config_path = Path(config_path).resolve() if config_path else None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._task: asyncio.Task[None] | None = None

    def start(self) -> None:
        if self._loop:
            return
        self._loop = asyncio.get_running_loop()
        for model, name in _WRITES:
            event.listen(model, name, self._on_write)
        if self._config_path:
            self._task = asyncio.create_task(self._watch_config())

    def _on_write(self, _mapper: Any, _connection: Any, row: Any) -> None:
        """正处在 AstrBot 写数据库的过程中，只安排稍后检查，不能在这里做事或出错。"""
        if isinstance(row, Preference) and row.key != PERMISSION_KEY:
            return
        loop = self._loop
        if loop and not loop.is_closed():
            loop.call_soon_threadsafe(self._changed)

    async def _watch_config(self) -> None:
        path, last = self._config_path, self._prefix()
        try:
            from watchfiles import awatch

            # 保存配置是用新文件替换旧文件，只盯着文件本身会跟丢，所以监听所在的目录
            async for _ in awatch(path.parent, watch_filter=lambda _, name: Path(name).name == path.name, recursive=False):
                if (prefix := self._prefix()) != last:
                    last = prefix
                    self._changed()
        except Exception as exc:
            self._logger.warning(f"[帮助菜单] 无法监听唤醒前缀的变化，修改后要等下次发送「帮助」时才更新：{exc}")

    async def close(self) -> None:
        if self._loop:
            self._loop = None
            for model, name in _WRITES:
                event.remove(model, name, self._on_write)
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
            self._task = None
