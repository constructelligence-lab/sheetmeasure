# Using Open Takeoff with AI tools, Claude Code and MCP

Open Takeoff does the measuring: you click, it computes. An AI assistant is useful around that: checking a takeoff for omissions, drafting conditions from a spec, answering "does this add up?", or writing the summary. There are two ways to connect them, and neither sends anything anywhere unless you choose to.

| | What it is | Needs |
| --- | --- | --- |
| **Copy for AI** | A button in the app that copies the quantities, their working, the scale, your assumptions and the audit checks as text. Paste it into Claude, ChatGPT or any chat. | Nothing |
| **MCP server** | `mcp/server.js`: a [Model Context Protocol](https://modelcontextprotocol.io) server that lets Claude Code, Claude Desktop, Cursor and other MCP clients read, audit and edit saved takeoffs. | Node 20+, a saved `.takeoff.json` |

## 1. Copy for AI

In the app, click **Copy for AI** under the quantities (or **AI**, then **Copy summary**). You get something like:

```
Below is a construction takeoff I measured in Open Takeoff. Check it for omissions and mistakes, ...

# Takeoff: sample-plan

Units: imperial.
Scale: page 1 1/8" = 1'-0" (detected).

## Quantities

| Condition | Measured | Working | Priced quantity | Cost |
| --- | ---: | --- | ---: | ---: |
| Interior partitions (length) | 180 LF | 180 LF × 9 ft high = 1,620 SF; +5% waste | 1,701 SF | $5,273 |
| Flooring (area) | 4,000 SF | +10% waste | 4,400 SF | $18,700 |
...
## Checks
- Nothing flagged.
```

The text states what was measured and what is an input of yours (heights, depths, waste, costs), so an assistant can reason about it without pretending the inputs are facts.

## 2. The MCP server

### Set it up

Save a takeoff from the app (**Save** writes `<name>.takeoff.json`), then point your client at the server. Set `TAKEOFF_DIR` to the folder that holds your takeoff files.

**Claude Code**

```bash
claude mcp add open-takeoff -e TAKEOFF_DIR=$HOME/takeoffs -- npx -y github:constructelligence-lab/open-takeoff
```

That runs the server straight from GitHub with `npx`, so there is nothing to clone or install. If you would rather run a local copy, clone the repository and use `node /path/to/open-takeoff/mcp/server.js` in its place.

Or commit a project-level `.mcp.json`:

```json
{
  "mcpServers": {
    "open-takeoff": {
      "command": "npx",
      "args": ["-y", "github:constructelligence-lab/open-takeoff"],
      "env": { "TAKEOFF_DIR": "/path/to/your/takeoffs" }
    }
  }
}
```

**Claude Desktop** (`claude_desktop_config.json`) and **Cursor** (`.cursor/mcp.json`) take the same `command`, `args` and `env`.

Try it on the sample straight away:

```bash
TAKEOFF_DIR=/path/to/open-takeoff/samples node mcp/server.js     # speaks MCP on stdin/stdout
```

or add the server with `TAKEOFF_DIR` pointing at `samples/` and ask: *"Audit sample-plan.takeoff.json and tell me what to double-check before I price it."*

### Safety

- **One folder.** The server reads and writes only inside `TAKEOFF_DIR` (the current directory if unset), and only files ending in `.takeoff.json`. A path outside the folder is refused, including `..` tricks.
- **No network, no dependencies.** It uses only Node's standard library and the same maths modules as the app.
- **Writes are small and explicit.** Only `add_condition`, `set_scale` and `add_measurement` change a file, they are marked as non-read-only in the tool annotations, and nothing is ever deleted. Writes are atomic (a temporary file is renamed into place).
- After an assistant edits a file, **reload it in the app** (the **Load** button) to see the change.

### Tools

| Tool | Read-only | What it does |
| --- | :---: | --- |
| `list_takeoff_files` | yes | The `.takeoff.json` files in the folder, with condition and measurement counts. Start here. |
| `get_quantities` | yes | One row per condition: net, deductions, derived wall area or volume **with its working**, waste, priced quantity, cost. Optionally one page. |
| `list_measurements` | yes | Every measurement with its page, quantity and points, to trace a number back to the drawing. |
| `audit_takeoff` | yes | Things worth a second look: pages with measurements but no scale, conditions with nothing measured, deductions as large as the area, walls with no height, markers counted twice, stray tiny shapes. |
| `export_csv` | yes | The summary or detail CSV as text. |
| `parse_scale_text` | yes | Finds stated scales (`1/8" = 1'-0"`, `1:100`) in text such as a title block. |
| `convert_length` | yes | Reads a typed dimension (`12'-6"`, `3.2m`) into feet and metres. |
| `add_condition` | no | Adds or updates a condition (name, type, height, depth, waste, unit cost). Creates the file if needed. |
| `set_scale` | no | Sets a page's scale from text, or from a calibration (distance in PDF points and the real length). |
| `add_measurement` | no | Adds a length, area or count by points in PDF points. Needs a scale for lengths and areas to count. |

Results come back as readable text and as structured JSON, so a client can use either.

### What to ask

- *"List my takeoff files, then audit the newest one and tell me what to check before I price it."*
- *"Get the quantities for sample-plan.takeoff.json. Do the partition and flooring numbers look consistent with each other?"*
- *"Add conditions to bid.takeoff.json for footings (length, 24 in deep), slab on grade (area, 6 in, 5% waste) and rebar (count)."*
- *"Here is a title block: `FLOOR PLAN 1/4" = 1'-0"  DETAIL 1" = 1'-0"`. What scales does it state?"*
- *"Export the detail CSV so I can see which measurement is behind the 260 LF of exterior wall."*

### What it deliberately does not do

It does not look at a PDF or find things on a drawing, and it does not invent quantities: it works from measurements a person made. That keeps every number traceable. A future tool could propose measurements for a person to accept; until then, an assistant that wants to add geometry has to be given points.

### Building on it

`mcp/server.js` exports `TOOLS` and `handle`, and the maths lives in `src/` as plain CommonJS that also runs in the browser. `tests/mcp.test.mjs` drives the server the way a client does (JSON-RPC over stdio) and is a good starting point for a new tool.
