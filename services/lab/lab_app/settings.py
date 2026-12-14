"""Explicit application data and local/hosted transport boundaries."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from board_engineering.config import ROOT
from board_engineering.config import Settings as EngineSettings


@dataclass(frozen=True)
class LabSettings:
    root: Path = ROOT
    data: Path = ROOT / "dist/lab"
    token: str = ""
    allowed_hosts: tuple[str, ...] = ("127.0.0.1", "localhost", "testserver")
    allowed_origins: tuple[str, ...] = ()
    lease_seconds: float = 15.0
    poll_seconds: float = 0.5

    @classmethod
    def from_env(cls):
        settings = cls(
            data=Path(os.environ.get("BOARD_FACTORY_LAB_DATA", cls.data)).resolve(),
            token=os.environ.get("BOARD_FACTORY_LAB_TOKEN", ""),
            allowed_hosts=tuple(
                h.strip()
                for h in os.environ.get(
                    "BOARD_FACTORY_LAB_ALLOWED_HOSTS", "127.0.0.1,localhost,testserver"
                ).split(",")
                if h.strip()
            ),
            allowed_origins=tuple(
                h.strip()
                for h in os.environ.get("BOARD_FACTORY_LAB_ALLOWED_ORIGINS", "").split(
                    ","
                )
                if h.strip()
            ),
        )
        if not settings.allowed_hosts:
            raise ValueError("Configure at least one allowed application host")
        if (
            any(
                h not in ("127.0.0.1", "localhost", "testserver", "[::1]")
                for h in settings.allowed_hosts
            )
            and not settings.token
        ):
            raise ValueError(
                "Non-loopback application hosts require BOARD_FACTORY_LAB_TOKEN"
            )
        return settings

    @property
    def engine(self):
        return EngineSettings(
            root=self.root,
            data=self.data / "engine",
            lease_seconds=self.lease_seconds,
            poll_seconds=self.poll_seconds,
        )
