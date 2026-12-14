# Local Board Factory review MCP

The local stdio server lets an MCP client inspect one previously verified Board Factory KiCad review archive. At launch it checks the supplied SHA-256, applies the existing Board Factory review verification, and loads the schematic connectivity. It serves the resulting snapshot from memory. It does not start Altium, open a network listener, run commands, extract files, or accept paths from tools.

Use the review ZIP and its recorded artifact SHA-256. From the repository root, run the subprocess smoke client:

```bash
.venv-engineering/bin/python -B scripts/engineering/smoke_handoff_mcp.py \
  --review /absolute/path/to/review.zip \
  --zip-sha256 <64-lowercase-hex-digits>
```

The smoke client launches the server, negotiates MCP, tests all four tools, and exercises wrong-hash, invalid argument, and input-size rejection. The endpoint implements newline-delimited UTF-8 JSON-RPC with the handshake versions `2025-03-26`, `2025-06-18`, and `2025-11-25` and the per-request version `2026-07-28`. It uses the repository's existing Python environment. [Handshake lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) · [Current stdio binding](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)

## Claude Desktop configuration example

On macOS, merge this entry into `~/Library/Application Support/Claude/claude_desktop_config.json`. Replace the absolute paths and SHA-256 with the values for your installation, then restart Claude Desktop. The MCP client can choose whether to forward tool results to the model. [Official local client setup](https://py.sdk.modelcontextprotocol.io/get-started/real-host/)

```json
{
  "mcpServers": {
    "board-factory-review": {
      "command": "/absolute/path/to/board-factory/.venv-engineering/bin/python",
      "args": [
        "-B",
        "/absolute/path/to/board-factory/scripts/engineering/handoff_mcp.py",
        "--review",
        "/absolute/path/to/review.zip",
        "--zip-sha256",
        "<64-lowercase-hex-digits>"
      ]
    }
  }
}
```

- `summarize_review` returns the design revision, archive digest, pin group and component counts, and pending review status.
- `list_components` returns schematic reference designators.
- `list_connected_nets` returns KiCad net names with at least two connected component pins. Single-pin nets are counted in the summary.
- `get_net_connectivity` returns the component reference and pin number for each pin on an exact net name from `list_connected_nets`.

The list and connectivity tools accept a `limit` of up to 64 and an `offset` from the preceding response's `next_offset`. The smoke validates subprocess protocol exchange. Testing from Claude Desktop requires that app. Native Altium import, ERC, PCB review, and live Altium MCP still require Windows Altium. Engineering and physical approval statuses remain pending.
