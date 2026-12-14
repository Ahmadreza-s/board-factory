"""Exercise the Board Factory review MCP server as a real stdio client."""

import argparse
import json
import selectors
import subprocess
import sys
from pathlib import Path

SERVER = Path(__file__).with_name("handoff_mcp.py").resolve()
EXPECTED_TOOLS = {
    "get_net_connectivity",
    "list_components",
    "list_connected_nets",
    "summarize_review",
}
CLIENT_INFO = {"name": "board-factory-review-smoke", "version": "1.0.0"}
MODERN_META = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": CLIENT_INFO,
    "io.modelcontextprotocol/clientCapabilities": {},
}


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def send(process, message):
    process.stdin.write(json.dumps(message).encode("utf-8") + b"\n")
    process.stdin.flush()


def receive(process, timeout=30):
    with selectors.DefaultSelector() as selector:
        selector.register(process.stdout, selectors.EVENT_READ)
        require(selector.select(timeout), "Timed out waiting for an MCP response")
    line = process.stdout.readline()
    require(line, "MCP server closed stdout before responding")
    return json.loads(line)


def rpc(process, request_id, method, params):
    send(
        process,
        {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params},
    )
    reply = receive(process)
    require(
        reply["id"] == request_id and reply["jsonrpc"] == "2.0",
        "Unexpected MCP response or an unsolicited notification reply",
    )
    return reply


def tool_payload(result, *, error=False):
    require(result["isError"] == error, "Unexpected MCP tool outcome")
    content = result["content"]
    require(
        len(content) == 1 and content[0]["type"] == "text", "Invalid MCP tool content"
    )
    return json.loads(content[0]["text"])


def exercise(command, version, expected_hash):
    modern = version == "2026-07-28"
    request_count = 0
    with subprocess.Popen(
        command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE
    ) as process:
        try:

            def request(method, params=None, *, error=None):
                nonlocal request_count
                request_count += 1
                params = {} if params is None else dict(params)
                if modern:
                    params.setdefault("_meta", MODERN_META)
                response = rpc(process, request_count, method, params)
                if error is not None:
                    require(response["error"]["code"] == error, str(response))
                    return response["error"]
                require("result" in response, str(response))
                result = response["result"]
                if modern:
                    require(result["resultType"] == "complete", "Invalid modern result")
                return result

            def tool(tool_name, *, error=False, **arguments):
                result = request(
                    "tools/call", {"name": tool_name, "arguments": arguments}
                )
                return tool_payload(result, error=error)

            if modern:
                discovery = request("server/discover")
                require(
                    version in discovery["supportedVersions"], "Discovery lacks version"
                )
                wrong_meta = {
                    **MODERN_META,
                    "io.modelcontextprotocol/protocolVersion": "1900-01-01",
                }
                unsupported = request("ping", {"_meta": wrong_meta}, error=-32022)
                require(
                    version in unsupported["data"]["supported"],
                    "Missing version fallback",
                )
            else:
                discovery = request(
                    "initialize",
                    {
                        "protocolVersion": version,
                        "clientInfo": CLIENT_INFO,
                        "capabilities": {},
                    },
                )
                require(
                    discovery["protocolVersion"] == version,
                    "Negotiation chose another version",
                )
                request("tools/list", error=-32002)
                send(process, {"jsonrpc": "2.0", "method": "notifications/initialized"})
            require(
                discovery["capabilities"] == {"tools": {}},
                "Unexpected server capability",
            )
            request("ping")
            tools = request("tools/list")["tools"]
            require(
                {item["name"] for item in tools} == EXPECTED_TOOLS,
                "Unexpected tool list",
            )
            require(
                all(item["annotations"]["readOnlyHint"] for item in tools),
                "Tool is not read-only",
            )
            summary = tool("summarize_review")
            require(
                summary["zip_sha256"] == expected_hash, "Unexpected ZIP fingerprint"
            )
            require(
                summary["status"] == "passed"
                and summary["engineering_approved"] is False
                and summary["physical_testing"] == "pending"
                and summary["altium_import"] == "pending_windows_verification",
                "Summary misstates verification or approvals",
            )
            components = tool("list_components", limit=1)
            require(
                components["total"] == summary["component_count"]
                and len(components["items"]) == 1,
                "Invalid components count/page",
            )
            if components["total"] > 1:
                second_page = tool(
                    "list_components", limit=1, offset=components["next_offset"]
                )
                require(
                    components["items"] != second_page["items"],
                    "Component cursor did not advance",
                )
            networks = tool("list_connected_nets", limit=1)
            require(
                networks["total"] == summary["connected_net_count"]
                and len(networks["items"]) == 1,
                "Invalid connected net count/page",
            )
            net_name = networks["items"][0]
            pins = tool("get_net_connectivity", name=net_name, limit=1)
            require(
                pins["name"] == net_name
                and pins["total"] >= 2
                and set(pins["items"][0]) == {"reference", "pin"}
                and pins["next_offset"] == 1,
                "Failed to get an exact net's connected pin page",
            )
            tool(
                "get_net_connectivity",
                name="__board_factory_smoke_absent_net__",
                error=True,
            )
            request(
                "tools/call",
                {"name": "list_components", "arguments": {"path": "/tmp/any"}},
                error=-32602,
            )
            request(
                "tools/call",
                {"name": "list_components", "arguments": {"limit": 65}},
                error=-32602,
            )
            request("tools/call", {"name": "change_board"}, error=-32602)
            process.stdin.write(b"{bad JSON}\n")
            process.stdin.flush()
            require(
                receive(process)["error"]["code"] == -32700, "Invalid JSON was accepted"
            )
            process.stdin.close()
            require(
                process.wait(timeout=10) == 0
                and not process.stderr.read()
                and not process.stdout.read(),
                "Server failed to stop cleanly at end of input",
            )
            return {
                "protocol": version,
                "successful_and_negative_requests": request_count + 1,
                "component_count": components["total"],
                "connected_net_count": networks["total"],
                "sample_net": net_name,
                "sample_pin": pins["items"][0],
            }
        finally:
            if process.poll() is None:
                process.kill()


def smoke(review, expected_sha256):
    command = [
        sys.executable,
        "-B",
        str(SERVER),
        "--review",
        str(review),
        "--zip-sha256",
    ]
    reports = [
        exercise([*command, expected_sha256], version, expected_sha256)
        for version in ("2025-11-25", "2025-06-18", "2025-03-26", "2026-07-28")
    ]
    wrong_hash = ("0" if expected_sha256[0] != "0" else "1") + expected_sha256[1:]
    rejected = subprocess.run(
        [*command, wrong_hash], input=b"", capture_output=True, timeout=30, check=False
    )
    require(
        rejected.returncode != 0
        and not rejected.stdout
        and b"artifact hash" in rejected.stderr,
        "An archive with an unexpected digest was accepted",
    )
    oversized = subprocess.run(
        [*command, expected_sha256],
        input=b" " * (64 * 1024 + 1) + b"\n",
        capture_output=True,
        timeout=30,
        check=False,
    )
    require(
        oversized.returncode != 0
        and not oversized.stdout
        and b"64 KiB" in oversized.stderr,
        "An oversized input frame was accepted",
    )
    return {
        "status": "passed",
        "transport": "stdio",
        "review_zip_sha256": expected_sha256,
        "protocol_sessions": reports,
        "wrong_digest_rejected": True,
        "oversized_frame_rejected": True,
        "claude_app_connection": "unverified",
        "windows_altium_connection": "unverified",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review", type=Path, required=True)
    parser.add_argument("--zip-sha256", required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(smoke(args.review, args.zip_sha256), indent=2))
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
        print(f"MCP smoke failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
