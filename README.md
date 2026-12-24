# Amazon UK MCP

Find the right product on Amazon UK without juggling tabs. Ask Claude to narrow down your options, compare prices and delivery estimates, or check price history to see whether today’s price is a good deal.

This is an unofficial project. See the [Amazon UK Conditions of Use](https://digprjsurvey.amazon.co.uk/csad/help/node/GLSBYFE9MGKKQXXM) before using automated access.

## Instructions for the setup agent

1. Check that Node.js 20 or newer, npm, the Claude Code CLI, and Google Chrome 144 or newer are installed. Use macOS or Windows. Help the user install any missing prerequisites.
2. Find the existing checkout or clone the repository. Install dependencies from its root.
3. Check `claude mcp get amazon-uk`. Reuse an existing registration if it points to this checkout. Otherwise register the server in user scope with absolute paths to Node and the entry point.

```bash
git clone https://github.com/tommy5dollar/amazon-uk-mcp.git
cd amazon-uk-mcp
npm ci
claude mcp add --transport stdio --scope user amazon-uk -- "$(command -v node)" "$PWD/src/server.js"
```

If using PowerShell, resolve Node with `(Get-Command node.exe).Source` and use the absolute path to `src/server.js` for the server argument. Local Claude Code sessions and the Code tab in Claude Desktop share this registration. [Claude Code desktop setup](https://code.claude.com/docs/en/desktop#shared-configuration)

4. Have the user open Chrome, visit `chrome://inspect/#remote-debugging`, and enable remote debugging. The MCP uses the active Chrome profile and opens its own Amazon tab.
5. Start a fresh Claude Code session so it loads the tool. Run the search example below and have the user approve Chrome’s debugging prompt when it appears. If Amazon asks for verification, have the user complete it in the Amazon tab and retry.
6. Confirm that a search returns results. The local worker starts automatically and keeps the approved Chrome connection across Claude sessions. A Chrome or worker restart can require approval again.

## Try it

- Search Amazon for kitchen scales
- tell me the price history for {amazon_url}

## Stop or update

Run `node src/server.js --stop` from the checkout to stop the worker, then reconnect Claude Code. Do this after updating the code so the next tool call starts the new worker.
