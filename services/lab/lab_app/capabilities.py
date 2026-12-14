"""Installed tool/configuration discovery; execution and licensing are never inferred."""

import importlib.util
import json
import os
import sys
import time
from pathlib import Path

from . import __version__
from .models import LabCapabilities

REQUIRED_TOOLS = (
    ("kicad-cli", "KiCad native CAD"),
    ("kicad-python", "KiCad automation"),
    ("ngspice", "ngspice simulation"),
    ("freerouting", "PCB routing"),
    ("freecadcmd", "FreeCAD mechanical CAD"),
    ("arm-none-eabi-gcc", "Arm firmware compiler"),
    ("cmake", "CMake"),
    ("ninja", "Ninja"),
    ("cc", "Host C compiler"),
    ("git", "Source dependency verification"),
    ("python3.12", "Python 3.12 tool runner"),
)


def integration_capabilities(settings):
    catalog = os.environ.get("BOARD_FACTORY_CHILABOARD_CSV")
    catalog_state = "unconfigured"
    if catalog:
        try:
            path = Path(catalog)
            catalog_state = (
                "configured_unverified"
                if path.is_file() and path.stat().st_size <= 20 * 1024 * 1024
                else "unavailable"
            )
        except OSError:
            catalog_state = "unavailable"
    return [
        {
            "id": "knowledge",
            "label": "Local document knowledge CLI",
            "state": "available"
            if (settings.root / "scripts/engineering/knowledge_library.py").is_file()
            else "unavailable",
            "scope": "Operator CLI for exact/lexical retrieval from converted local corpora and source-backed PromptRequest export. The web app accepts reviewed text excerpts; it does not automatically parse PDFs or DOCX files.",
            "setup": "Use scripts/engineering/knowledge_library.py search/prompt. For optional MarkItDown or Docling conversion, create a separate .tools/knowledge-venv and install services/engineering/requirements-knowledge.txt; review extracted values against the original source.",
        },
        {
            "id": "semantic-retrieval",
            "label": "Optional semantic retrieval",
            "state": "unconfigured",
            "scope": "Operator CLI only: local SentenceTransformers/FAISS ranking is configured for each invocation. No semantic model is configured or downloaded by the Lab server; failures retain a labeled lexical fallback.",
            "setup": "Install the optional knowledge requirements in a separate environment, supply a trusted local checkpoint with modules.json and safetensors weights, then select --mode semantic --model-dir in knowledge_library.py. Model downloads and remote code remain disabled during retrieval.",
        },
        {
            "id": "ads",
            "label": "Keysight ADS",
            "state": "requires_license",
            "scope": "Separate fixed 50-ohm R-L two-port reference and trace-import CLI. No licensed ADS execution has been verified for this application; layout EM, RF and SI/PI qualification require their own models and evidence.",
            "setup": "On a licensed ADS workstation, configure BOARD_FACTORY_HPEESOFSIM and BOARD_FACTORY_ADS_PYTHON, run specialty_simulations.py doctor, and validate the fixed native reference. Executable discovery alone does not verify a license or native results.",
        },
        {
            "id": "ltspice",
            "label": "LTspice trace comparison",
            "state": "native_trace_pending",
            "scope": "Read-only comparison of an operator-supplied LTspice text export against ngspice. The Lab does not install or launch LTspice, and a successful trace comparison does not establish native provenance or hardware operation.",
            "setup": "Run the corresponding circuit in an independently configured LTspice installation, export its two-column time trace, and use compare_spice_traces.py --ltspice. Review matching units, topology and source provenance before attaching evidence.",
        },
        {
            "id": "chilaboard",
            "label": "ChilaBoard library candidates",
            "state": catalog_state,
            "scope": "Read-only symbol/footprint candidate discovery. Configuration checks only file presence and size; each search verifies the catalog hash when pinned. Candidates never enter the controlled BOM or KiCad library automatically.",
            "setup": "Run npm run lab:library, then restart the Lab, or configure BOARD_FACTORY_CHILABOARD_CSV and its reviewed BOARD_FACTORY_CHILABOARD_SHA256. Review original datasheets, pin maps, package and footprint before any future library promotion.",
        },
    ]


def inspect_capabilities(settings):
    sys.path.insert(0, str(settings.root / "scripts/engineering"))
    from common import discover

    tools = [
        {"id": id, "label": label, "available": discover(id) is not None}
        for id, label in REQUIRED_TOOLS
    ]
    connected = False
    workers = settings.data / "workers"
    if workers.is_dir():
        for path in list(workers.glob("*.json"))[:100]:
            try:
                item = json.loads(path.read_text())
                if (
                    item["app"] == "ONYXUN Electronics Lab"
                    and 0 <= time.time() - float(item["heartbeat_epoch"]) < 10
                ):
                    os.kill(int(item["pid"]), 0)
                    connected = True
            except (OSError, ValueError, KeyError, TypeError):
                continue
    return LabCapabilities.model_validate(
        {
            "version": __version__,
            "planning": {
                "local": True,
                "openai": bool(
                    importlib.util.find_spec("openai")
                    and os.environ.get("OPENAI_API_KEY")
                    and os.environ.get("BOARD_FACTORY_ENGINEERING_OPENAI_MODEL")
                ),
            },
            "sourcing": {
                "mouser": bool(os.environ.get("BOARD_FACTORY_MOUSER_API_KEY"))
            },
            "execution": {
                "mode": "local",
                "worker_connected": connected,
                "tools_ready": all(t["available"] for t in tools),
                "tools": tools,
            },
            "profile": {
                "id": "stm32-sensor-control-v1",
                "mcu": "STM32F030K6T6TR",
                "power_input_v": 5.0,
                "analog_channels": [1, 2],
                "max_analog_v": 3.0,
                "interfaces": ["ADC", "I2C", "UART", "SWD", "Logic control"],
            },
            "delivery": {},
            "integrations": integration_capabilities(settings),
            "authentication_configured": bool(settings.token),
        }
    )
