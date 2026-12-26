# Amazon MCP

Find the right product on your local Amazon site without juggling tabs. Ask Claude to narrow down your options, compare prices and delivery estimates, or check price history to see whether today’s price is a good deal.

This is an unofficial project. Review the Conditions of Use for the Amazon site you use and the terms of any price-history provider before using automated access.

## Instructions for the setup agent

1. Check for Node.js 20 or newer, npm, the Claude Code CLI, and Google Chrome 144 or newer. Use macOS or Windows. Help the user install anything missing.
2. Find an existing checkout or clone the repository, then run `npm ci` from its root.
3. Ask which Amazon site the user shops on. Look it up in [Supported marketplaces](#supported-marketplaces) and set `AMAZON_MARKETPLACE` to its code. If the user leaves it unspecified, the server defaults to GB.
4. Check `claude mcp get amazon-mcp`. Reuse a registration that points to this checkout and uses the chosen marketplace. If an older registration points to this checkout under a different name, carry its settings over and remove the duplicate. Register in user scope with absolute paths so the tool is available across projects.

```bash
git clone https://github.com/tommy5dollar/amazon-mcp.git
cd amazon-mcp
npm ci
marketplace=US  # Example. Use the chosen country code.
claude mcp add --transport stdio --scope user amazon-mcp --env "AMAZON_MARKETPLACE=$marketplace" -- "$(command -v node)" "$PWD/src/server.js"
```

If using PowerShell, resolve Node with `(Get-Command node.exe).Source` and pass the absolute path to `src/server.js`. Local Claude Code sessions and the Code tab in Claude Desktop share this registration. [Claude Code desktop setup](https://code.claude.com/docs/en/desktop#shared-configuration)

5. Have the user open Chrome, visit `chrome://inspect/#remote-debugging`, and enable remote debugging.
6. Start a fresh Claude Code session and run the search example below. Have the user approve Chrome’s prompt. The local worker opens an Amazon tab and reuses the connection across Claude sessions. If Amazon asks for verification, have the user complete it in that tab and retry.
7. Confirm that the search returns results from the chosen site.

## Supported marketplaces

| Amazon site | Code |
| --- | --- |
| United States · `amazon.com` | `US` |
| Canada · `amazon.ca` | `CA` |
| United Kingdom · `amazon.co.uk` | `GB` |
| Germany · `amazon.de` | `DE` |
| France · `amazon.fr` | `FR` |
| Italy · `amazon.it` | `IT` |
| Spain · `amazon.es` | `ES` |
| Australia · `amazon.com.au` | `AU` |
| Japan · `amazon.co.jp` | `JP` |

A product link uses the marketplace in its URL. Prices use the currency Amazon displays. Price history is attempted for GB, US, and CA when the provider has data. [Marketplace definitions](src/marketplaces.js)

## Example prompts

- **Product search** — “Search Amazon for kitchen scales.”
- **Price history** — “Show me the price history for this product.” Paste the Amazon product link after the prompt.

## Basket

Ask Claude to show your Amazon basket to see the active items, quantities, and the merchandise subtotal when Amazon displays it. Review the final delivered total in Amazon checkout before placing an order.

To add an item, ask Claude to add a specific product and quantity to your basket. It checks the selected offer, declines a protection plan if Amazon offers a clear No option, and verifies the change in your basket.

Ask Claude to set a basket item's quantity to a specific number, or ask it to remove the item. The quantity tool treats zero as removal.

## Order history

Ask Claude to show your past orders and what was in them, or to search your order history for a product. These tools read Your Orders in the signed-in Chrome profile. They return items, dates, displayed totals, and shipment status where available.

## Stop or update

Run `node src/server.js --stop` from the checkout to stop the worker. Reconnect Claude Code to start it again. After updating, this loads the new code. Chrome may ask for approval again.
