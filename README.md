# Amazon UK MCP

A local MCP server for comparing Amazon UK products. Search returns structured product cards, and an ASIN lookup reads the selected offer, specifications, and available media links. CamelCamelCamel price summaries are included when available.

This is an unofficial project. See the [Amazon UK Conditions of Use](https://digprjsurvey.amazon.co.uk/csad/help/node/GLSBYFE9MGKKQXXM) and the relevant provider terms before using automated access.

## Prerequisites

- Windows, the platform this project has been tested on.
- Node.js 20 or newer and npm.
- Google Chrome 144 or newer for attaching to an existing browser.
- Claude Desktop or another MCP client that supports local stdio servers.

## Install

Clone the repository and install the locked dependencies.

```powershell
git clone https://github.com/tommy5dollar/amazon-uk-mcp.git
cd amazon-uk-mcp
npm.cmd ci
```

If Claude Desktop cannot find Node, run `(Get-Command node.exe).Source` in PowerShell and use the resulting absolute path in the client configuration.

## Configure Claude Desktop

1. In Chrome, go to `chrome://inspect/#remote-debugging` and enable remote debugging.
2. In Claude Desktop, open **Settings → Developer → Edit Config**. On Windows, the file is at `%APPDATA%\Claude\claude_desktop_config.json`. Merge the following entry into your existing `mcpServers` object. Use the absolute path to your checkout and escape each Windows backslash in the JSON.
3. Restart Claude Desktop. On the first Amazon tool call, approve Chrome’s remote debugging prompt.

```json
{
  "mcpServers": {
    "amazon-uk": {
      "command": "node",
      "args": ["C:/path/to/amazon-uk-mcp/src/server.js"]
    }
  }
}
```

The server opens a dedicated Amazon tab and shares the attached Chrome profile’s session. Use a dedicated Chrome profile if you want to isolate that session from other browsing. If Amazon requests verification, complete it in the visible tab and repeat the tool call.

For an isolated headless session, add `"env": { "AMAZON_CHROME_MODE": "headless" }` to the server entry. Headless mode uses a fresh browser context and has no visible tab for manual verification.

## Tools

| Tool | Inputs | Returns |
| --- | --- | --- |
| `amazon_search` | `query`, optional `limit` and zero-based `offset` | First-page results with ASIN, brand, name, tagline, price, voucher price, rating, ratings count, delivery text, and sponsored status |
| `amazon_product_details` | `asin` | Selected offer, seller, dispatcher, condition, availability, delivery, ratings, variants, feature bullets, description, labelled specs, and available media references |

Try asking Claude to “Use Amazon UK MCP to search for kitchen scales and show five results,” or “Look up this Amazon UK ASIN and compare the live offer with its recorded price history.”

Search returns all usable cards from the first page by default. Use `nextOffset` to request the next slice of that page. Amazon can reorder results between requests. Ambiguous card prices appear in `priceOptions`, and explicitly labelled voucher prices appear in `voucherPrice`. Delivery estimates reflect the active Chrome session and can change at checkout.

Product Information preserves Amazon’s section headings and label/value rows. Product media consists of links and available metadata. When CamelCamelCamel returns usable history, `priceHistory` identifies the source, offer type, and recorded dates. A failed history lookup still returns the Amazon listing details.

## Local worker

Attached mode starts an authenticated loopback worker on demand. It holds the approved Chrome connection and one Amazon tab across client sessions. After a reboot, the first tool call starts the worker again. Chrome can prompt again whenever the connection is re-established.

The worker listens on `127.0.0.1:39271` and stores its local authentication token under `%LOCALAPPDATA%\AmazonUkMcp`. Keep that directory private. The worker exposes the Amazon MCP tools.

Stop the worker from the project directory when you want to disconnect it or reload its code after an update:

```powershell
node src/server.js --stop
```

The Amazon tab stays open. Reconnect or restart the MCP client after stopping the worker.

## Development

```powershell
npm.cmd test
node --test test/search-cards.test.js test/product-content.test.js
npm.cmd run test:live
```

The browser fixture tests need installed Chrome. Live tests use isolated Chrome and can fail if Amazon serves a verification or service-unavailable page.
