"""编辑器里修改排版的逻辑：直接用 Node 跑网页的 store.js。"""

from __future__ import annotations

import json
import subprocess

import pytest

from astrbot_plugin_help_menu.core.schema import default_layout
from conftest import ROOT
from test_merge import NODE

pytestmark = pytest.mark.skipif(NODE is None, reason="没有 Node")


def test_reset_section():
    script = ROOT / "tests/editor_reset.mjs"
    store = (ROOT / "views/dashboard/store.js").as_uri()
    done = subprocess.run([NODE, str(script), store], input=json.dumps(default_layout()).encode(), capture_output=True, check=False)
    assert done.returncode == 0, done.stderr.decode() + done.stdout.decode()
