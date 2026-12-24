import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AmazonBrowser } from './amazon.js';
import { runClient, runWorker, stopWorker } from './local-worker.js';
import { createServer } from './tools.js';

if (process.argv.includes('--stop')) {
  await stopWorker();
} else if (process.argv.includes('--worker')) {
  await runWorker(new AmazonBrowser(), createServer);
} else if (process.env.AMAZON_CHROME_MODE === 'headless') {
  const amazon = new AmazonBrowser();
  const server = createServer(amazon);
  server.server.onclose = () => void amazon.close().catch(error => console.error(error));
  process.once('SIGTERM', () => void amazon.close().finally(() => process.exit()));
  await server.connect(new StdioServerTransport());
} else {
  await runClient(fileURLToPath(import.meta.url));
}
