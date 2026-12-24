# Amazon UK MCP

A local MCP server for comparing Amazon UK products. Search returns structured product cards, and an ASIN lookup reads the selected offer, specifications, and available media links. CamelCamelCamel price summaries are included when available.

This is an unofficial project. See the [Amazon UK Conditions of Use](https://digprjsurvey.amazon.co.uk/csad/help/node/GLSBYFE9MGKKQXXM) and the relevant provider terms before using automated access.

## Prerequisites

- macOS or Windows. The interactive Chrome approval flow has been tested on Windows.
- Node.js 20 or newer and npm.
- Google Chrome 144 or newer for attaching to an existing browser.
- Claude Code, Claude Desktop, or another MCP client that supports local stdio servers.

## Install

Clone the repository and install the locked dependencies.

```bash
git clone https://github.com/tommy5dollar/amazon-uk-mcp.git
cd amazon-uk-mcp
npm ci
```

## Connect Claude

Enable remote debugging in Chrome at `chrome://inspect/#remote-debugging`. Chrome will ask for approval on the first Amazon tool call.

### Claude Code

From the repository directory, register the server for the CLI and the Code tab in Claude Desktop.

```bash
claude mcp add --transport stdio --scope user amazon-uk -- "$(command -v node)" "$PWD/src/server.js"
```

Start a new Code session after registering. The command saves absolute paths so Claude can launch the server from another directory. [Claude Code desktop setup](https://code.claude.com/docs/en/desktop#shared-configuration)

### Claude Desktop chat

Open **Settings → Developer → Edit Config** and merge this entry into `mcpServers`. Substitute the absolute paths from `command -v node` and your checkout. On Windows, use the full path to `node.exe` if Claude cannot find `node`. Restart Claude Desktop after saving.

```json
{
  "mcpServers": {
    "amazon-uk": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/amazon-uk-mcp/src/server.js"]
    }
  }
}
```

The server opens a dedicated Amazon tab and shares the attached Chrome profile’s session. Use a dedicated Chrome profile to isolate it from other browsing. If Amazon requests verification, complete it in the visible tab and repeat the tool call.

For an isolated headless session, set `AMAZON_CHROME_MODE=headless` using `--env` before `--` in the CLI command or add `"env": { "AMAZON_CHROME_MODE": "headless" }` to the JSON entry.

## Tools

| Tool | Inputs | Returns |
| --- | --- | --- |
| `amazon_search` | `query`, optional `limit` and zero-based `offset` | First-page results with ASIN, brand, name, tagline, price, voucher price, rating, ratings count, delivery text, and sponsored status |
| `amazon_product_details` | `asin` | Selected offer, seller, dispatcher, condition, availability, delivery, ratings, variants, feature bullets, description, labelled specs, and available media references |

- Search Amazon for kitchen scales
- tell me the price history for {amazon_url}

Search returns all usable cards from the first page by default. Use `nextOffset` to request the next slice of that page. Amazon can reorder results between requests. Ambiguous card prices appear in `priceOptions`, and explicitly labelled voucher prices appear in `voucherPrice`. Delivery estimates reflect the active Chrome session and can change at checkout.

Product Information preserves Amazon’s section headings and label/value rows. Product media consists of links and available metadata. When CamelCamelCamel returns usable history, `priceHistory` identifies the source, offer type, and recorded dates. A failed history lookup still returns the Amazon listing details.

## Local worker

Attached mode starts an authenticated loopback worker on demand. It holds the approved Chrome connection and one Amazon tab across client sessions. After a reboot, the first tool call starts the worker again. Chrome can prompt again whenever the connection is re-established.

The worker listens on `127.0.0.1:39271` and stores its local authentication token in `~/AmazonUkMcp` on macOS or `%LOCALAPPDATA%\AmazonUkMcp` on Windows. Keep that directory private. The worker exposes the Amazon MCP tools.

Stop the worker from the project directory when you want to disconnect it or reload its code after an update:

```bash
node src/server.js --stop
```

The Amazon tab stays open. Reconnect or restart the MCP client after stopping the worker.

## Development

```bash
npm test
node --test test/search-cards.test.js test/product-content.test.js
npm run test:live
```

The browser fixture tests need installed Chrome. Live tests use isolated Chrome and can fail if Amazon serves a verification or service-unavailable page.
