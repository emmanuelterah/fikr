"""Passes each value from the harness to the production code, unchanged."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from wallet import handle  # noqa: E402


def call(value):
    """Answers one decoded JSON value with {"ok": ...} or {"error": "CODE"}."""
    return handle(value)
