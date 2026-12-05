"""Opt-in loading of provider keys and limits from a local file, for running the API on a developer machine.

Set TRIPWEAVE_ENV_FILE to the file's path (for example `.env.local`) to use it. Without that setting nothing is read,
so tests and hosted servers never pick up a developer's keys. Only TripWeave settings and OPENAI_API_KEY are taken,
and variables already set in the environment win.
"""

import os
from pathlib import Path


def _allowed(key: str) -> bool:
    return key == "OPENAI_API_KEY" or (key.startswith("TRIPWEAVE_") and key != "TRIPWEAVE_ENV_FILE")


def load(path: Path) -> list[str]:
    """Set allowed settings from `path` that are not set yet; return their names (never their values)."""
    loaded = []
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        if line.lstrip().startswith("#"):
            continue
        key, separator, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if not separator or not value or not _allowed(key) or key in os.environ:
            continue
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        os.environ[key] = value
        loaded.append(key)
    return loaded


def load_from_setting() -> list[str]:
    setting = os.getenv("TRIPWEAVE_ENV_FILE")
    return load(Path(setting)) if setting else []
