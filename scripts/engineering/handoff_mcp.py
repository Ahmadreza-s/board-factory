"""Serve one verified Board Factory review snapshot over local MCP stdio."""

import argparse
import hashlib
import io
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass
from pathlib import Path

sys.dont_write_bytecode = True

from altium_handoff import MAX_HANDOFF, MAX_NETLIST, NETLIST, parse_kicad_xml  # noqa: E402

from board_engineering.review import validate_review_zip  # noqa: E402

MODERN = "2026-07-28"
LEGACY = ("2025-11-25", "2025-06-18", "2025-03-26")
PROTO_KEY = "io.modelcontextprotocol/protocolVersion"
CLIENT_CAPS_KEY = "io.modelcontextprotocol/clientCapabilities"
SERVER_INFO_KEY = "io.modelcontextprotocol/serverInfo"
SERVER_INFO = {"name": "board-factory-review", "version": "1.0.0"}
CAPABILITIES = {"tools": {}}
MAX_FRAME = 64 * 1024
MAX_PAGE = 64
MAX_IDENTIFIER = 128
MAX_NET_NAME = 256
ANNOTATIONS = {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False}
PAGE_PROPERTIES = {
    "limit": {
        "type": "integer",
        "minimum": 1,
        "maximum": MAX_PAGE,
        "default": MAX_PAGE,
    },
    "offset": {"type": "integer", "minimum": 0, "default": 0},
}


def tool_definition(name, description, properties, required=()):
    return {
        "name": name,
        "description": description,
        "annotations": ANNOTATIONS,
        "inputSchema": {
            "type": "object",
            "properties": properties,
            "required": list(required),
            "additionalProperties": False,
        },
    }


TOOLS = [
    tool_definition(
        "get_net_connectivity",
        "List schematic pins on an exact connected KiCad net from the configured review.",
        {
            **PAGE_PROPERTIES,
            "name": {"type": "string", "minLength": 1, "maxLength": MAX_NET_NAME},
        },
        ("name",),
    ),
    tool_definition(
        "list_components",
        "List schematic reference designators from the configured review.",
        PAGE_PROPERTIES,
    ),
    tool_definition(
        "list_connected_nets",
        "List KiCad net names with at least two connected component pins.",
        PAGE_PROPERTIES,
    ),
    tool_definition(
        "summarize_review",
        "Report the verified artifact identity, schematic counts, and pending approvals.",
        {},
    ),
]


@dataclass(frozen=True)
class ReviewSnapshot:
    summary: dict
    components: tuple
    net_names: tuple
    pins_by_net: dict


def load_review(source, expected_sha256):
    if not re.fullmatch(r"[a-f0-9]{64}", expected_sha256):
        raise ValueError("Expected a lowercase review ZIP SHA-256")
    if not source.is_file() or source.stat().st_size > MAX_HANDOFF:
        raise ValueError("Review must be a regular ZIP file no larger than 128 MiB")
    verified = validate_review_zip(source, expected_zip_sha256=expected_sha256)
    # Pin the parsed data to the external digest independently of the verifier's file reads.
    with source.open("rb") as stream:
        archive_bytes = stream.read(MAX_HANDOFF + 1)
    if (
        len(archive_bytes) > MAX_HANDOFF
        or hashlib.sha256(archive_bytes).hexdigest() != expected_sha256
        or verified["zip_sha256"] != expected_sha256
    ):
        raise ValueError("Review ZIP changed during startup verification")
    with zipfile.ZipFile(io.BytesIO(archive_bytes)) as archive:
        if archive.getinfo(NETLIST).file_size > MAX_NETLIST:
            raise ValueError("Review schematic netlist exceeds the allowed size")
        components, connected, singletons = parse_kicad_xml(archive.read(NETLIST))
    if any(len(reference) > MAX_IDENTIFIER for reference in components) or any(
        len(name) > MAX_NET_NAME or any(len(pin) > MAX_IDENTIFIER for _, pin in group)
        for group, name in connected.items()
    ):
        raise ValueError("Review schematic identifiers exceed the allowed lengths")
    revision = verified.get("design_revision")
    if not isinstance(revision, str) or not 1 <= len(revision) <= MAX_NET_NAME:
        raise ValueError("Review design revision exceeds the allowed length")
    pins_by_net = {name: group for group, name in connected.items()}
    return ReviewSnapshot(
        {
            **verified,
            "component_count": len(components),
            "connected_net_count": len(pins_by_net),
            "single_pin_nets_omitted": singletons,
            "source_netlist": "KiCad schematic XML",
            "altium_import": "pending_windows_verification",
            "live_altium_mcp": "pending_windows_verification",
        },
        tuple(sorted(components)),
        tuple(sorted(pins_by_net)),
        pins_by_net,
    )


class RequestError(ValueError):
    def __init__(self, code, message, data=None):
        super().__init__(message)
        self.code = code
        self.data = data


def invalid_params(message):
    return RequestError(-32602, message)


def page(values, *, limit=MAX_PAGE, offset=0):
    if type(limit) is not int or not 1 <= limit <= MAX_PAGE:
        raise invalid_params(f"limit must be an integer from 1 to {MAX_PAGE}")
    if type(offset) is not int or not 0 <= offset <= len(values):
        raise invalid_params("offset must be an integer within the result set")
    end = offset + limit
    return {
        "items": values[offset:end],
        "total": len(values),
        "next_offset": end if end < len(values) else None,
    }


def compact_json(value):
    return json.dumps(value, ensure_ascii=True, separators=(",", ":"), allow_nan=False)


def tool_result(value, *, error=False):
    return {
        "content": [{"type": "text", "text": compact_json(value)}],
        "isError": error,
    }


def call_tool(snapshot, params):
    name = params.get("name")
    arguments = params.get("arguments", {})
    if not isinstance(arguments, dict):
        raise invalid_params("Tool arguments must be an object")
    if name == "summarize_review":
        if arguments:
            raise invalid_params("summarize_review takes no arguments")
        return tool_result(snapshot.summary)
    if name not in ("list_components", "list_connected_nets", "get_net_connectivity"):
        raise invalid_params("Unknown tool")
    if set(arguments) - (
        {"name", "limit", "offset"}
        if name == "get_net_connectivity"
        else {"limit", "offset"}
    ):
        raise invalid_params("Unsupported tool argument")
    paging = {key: arguments[key] for key in ("limit", "offset") if key in arguments}
    if name == "list_components":
        return tool_result(page(snapshot.components, **paging))
    if name == "list_connected_nets":
        return tool_result(page(snapshot.net_names, **paging))
    net_name = arguments.get("name")
    if not isinstance(net_name, str) or not 1 <= len(net_name) <= MAX_NET_NAME:
        raise invalid_params("Expected an exact KiCad net name")
    group = snapshot.pins_by_net.get(net_name)
    if group is None:
        return tool_result(
            {"error": "Connected net is absent from the review"}, error=True
        )
    result = page(group, **paging)
    result["items"] = [
        {"reference": reference, "pin": pin} for reference, pin in result["items"]
    ]
    return tool_result({"name": net_name, **result})


def error_reply(request_id, error):
    body = {"code": error.code, "message": str(error)}
    if error.data is not None:
        body["data"] = error.data
    return {"jsonrpc": "2.0", "id": request_id, "error": body}


class StdioSession:
    def __init__(self, snapshot):
        self.snapshot = snapshot
        self.legacy_version = None
        self.initialized = False

    def request(self, method, params):
        if method == "initialize":
            version = params.get("protocolVersion")
            if (
                self.legacy_version is not None
                or not isinstance(version, str)
                or not isinstance(params.get("capabilities"), dict)
                or not isinstance(params.get("clientInfo"), dict)
            ):
                raise invalid_params("Invalid initialization request")
            self.legacy_version = version if version in LEGACY else LEGACY[0]
            return {
                "protocolVersion": self.legacy_version,
                "capabilities": CAPABILITIES,
                "serverInfo": SERVER_INFO,
            }

        metadata = params.get("_meta", {})
        if not isinstance(metadata, dict):
            raise invalid_params("Request metadata must be an object")
        modern = method == "server/discover" or PROTO_KEY in metadata
        version = metadata.get(PROTO_KEY, "")
        if modern and not isinstance(version, str):
            raise invalid_params("Expected a protocol version string")
        if modern and version != MODERN:
            raise RequestError(
                -32022,
                "Unsupported protocol version",
                {
                    "supported": [MODERN, *LEGACY],
                    "requested": version,
                },
            )
        if modern and not isinstance(metadata.get(CLIENT_CAPS_KEY), dict):
            raise invalid_params("Expected MCP client capabilities")
        if method == "server/discover":
            result = {
                "supportedVersions": [MODERN, *LEGACY],
                "capabilities": CAPABILITIES,
                "ttlMs": 0,
                "cacheScope": "private",
            }
        elif method == "ping":
            result = {}
        elif not (modern or self.initialized):
            raise RequestError(-32002, "Server has not been initialized")
        elif method == "tools/list":
            if "cursor" in params:
                raise invalid_params("No further tools page")
            result = {"tools": TOOLS}
            if modern:
                result.update(ttlMs=0, cacheScope="private")
        elif method == "tools/call":
            result = call_tool(self.snapshot, params)
        else:
            raise RequestError(-32601, "Method not found")
        if modern:
            result = {
                **result,
                "resultType": "complete",
                "_meta": {SERVER_INFO_KEY: SERVER_INFO},
            }
        return result

    def handle(self, message):
        if not isinstance(message, dict):
            return error_reply(None, RequestError(-32600, "Invalid Request"))
        request_id = message.get("id")
        method = message.get("method")
        if (
            message.get("jsonrpc") != "2.0"
            or ("id" in message and type(request_id) not in (int, str))
            or not isinstance(method, str)
        ):
            return error_reply(None, RequestError(-32600, "Invalid Request"))
        if "id" not in message:
            if method == "notifications/initialized" and self.legacy_version:
                self.initialized = True
            return None
        params = message.get("params", {})
        try:
            if not isinstance(params, dict):
                raise invalid_params("Request parameters must be an object")
            result = self.request(method, params)
        except RequestError as error:
            return error_reply(request_id, error)
        return {"jsonrpc": "2.0", "id": request_id, "result": result}


def reject_nonfinite(value):
    raise ValueError(f"Nonfinite JSON token: {value}")


def serve(snapshot, stdin, stdout):
    session = StdioSession(snapshot)
    while frame := stdin.readline(MAX_FRAME + 1):
        if len(frame) > MAX_FRAME:
            print("MCP request exceeds 64 KiB", file=sys.stderr)
            return 1
        try:
            message = json.loads(frame.decode("utf-8"), parse_constant=reject_nonfinite)
        except (ValueError, RecursionError):
            response = error_reply(None, RequestError(-32700, "Parse error"))
        else:
            response = session.handle(message)
        if response is not None:
            stdout.write(compact_json(response) + "\n")
            stdout.flush()
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review", type=Path, required=True)
    parser.add_argument("--zip-sha256", required=True)
    args = parser.parse_args()
    try:
        snapshot = load_review(args.review, args.zip_sha256)
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        ET.ParseError,
        zipfile.BadZipFile,
    ) as error:
        print(f"Review startup failed: {error}", file=sys.stderr)
        return 1
    try:
        return serve(snapshot, sys.stdin.buffer, sys.stdout)
    except BrokenPipeError:
        return 0


if __name__ == "__main__":
    sys.exit(main())
