import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { createServer, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const run = promisify(execFile);
const entrypoint = fileURLToPath(new URL('../src/server.js', import.meta.url));

test('reuses the worker after disconnect and rejects unauthenticated clients', { timeout: 20_000 }, async t => {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));

  const directory = await mkdtemp(join(tmpdir(), 'amazon-worker-test-'));
  const env = {
    AMAZON_MCP_PORT: String(port),
    AMAZON_MCP_STATE_DIR: directory,
    AMAZON_CHROME_MODE: 'attached',
  };
  t.after(async () => {
    await run(process.execPath, [entrypoint, '--stop'], { env: { ...process.env, ...env }, windowsHide: true });
    await rm(join(directory, 'worker-token'), { force: true });
    await rmdir(directory);
  });

  async function session(marketplace, domain) {
    const client = new Client({ name: 'worker-test', version: '1.0.0' });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [entrypoint], env: { ...env, AMAZON_MARKETPLACE: marketplace },
    }));
    try {
      assert.equal(client.getServerVersion()?.name, 'amazon-mcp');
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map(tool => tool.name).sort(), ['amazon_add_to_basket', 'amazon_list_orders', 'amazon_order_details', 'amazon_product_details', 'amazon_search', 'amazon_search_orders', 'amazon_set_basket_quantity', 'amazon_view_basket']);
      assert.ok(tools.find(tool => tool.name === 'amazon_search').description.includes(domain));
    } finally {
      await client.close();
    }
  }

  await session('GB', 'amazon.co.uk');
  const denied = await new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port }, () => socket.write('MCP ' + '0'.repeat(64) + '\n'));
    socket.on('error', reject);
    socket.setEncoding('utf8');
    socket.once('data', data => {
      socket.destroy();
      resolve(data);
    });
    socket.setTimeout(3000, () => socket.destroy(new Error('No worker response.')));
  });
  assert.equal(denied, 'DENIED\n');
  await session('DE', 'amazon.de');
});
