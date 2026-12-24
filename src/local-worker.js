import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, connect } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { configuredMarketplace } from './marketplaces.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const host = '127.0.0.1';
const port = Number(process.env.AMAZON_MCP_PORT ?? 39271);
const stateRoot = process.env.LOCALAPPDATA
  ?? (process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') : homedir());
const newStateDir = join(stateRoot, 'AmazonMcp');
const legacyStateDir = join(process.env.LOCALAPPDATA ?? homedir(), 'AmazonUkMcp');
// Continue using the existing token when upgrading an active or installed worker.
const stateDir = process.env.AMAZON_MCP_STATE_DIR ?? (
  !existsSync(join(newStateDir, 'worker-token')) && existsSync(join(legacyStateDir, 'worker-token'))
    ? legacyStateDir : newStateDir
);
const tokenPath = join(stateDir, 'worker-token');

async function token() {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  await writeFile(tokenPath, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
    .catch(error => { if (error.code !== 'EEXIST') throw error; });
  for (let attempt = 0; attempt < 10; attempt++) {
    const value = await readFile(tokenPath, 'utf8');
    if (/^[a-f0-9]{64}$/.test(value)) return value;
    await delay(30);
  }
  throw new Error('The local Amazon MCP worker token could not be read.');
}

function readLine(socket) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('Worker handshake timed out.')), 2000);
    let buffer = Buffer.alloc(0);
    const onError = error => finish(error);
    const onClose = () => finish(new Error('Worker connection closed during handshake.'));
    function finish(error, line) {
      clearTimeout(timeout);
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
      socket.pause();
      if (error) reject(error);
      else resolve(line);
    }
    function onData(chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf(10);
      if (end > 128 || (end < 0 && buffer.length > 128)) {
        finish(new Error('Invalid worker handshake.'));
        return;
      }
      if (end < 0) return;
      const line = buffer.subarray(0, end).toString('utf8');
      finish(null, line);
      if (end + 1 < buffer.length) socket.unshift(buffer.subarray(end + 1));
    }
    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('close', onClose);
    socket.resume();
  });
}

async function openWorker(secret, action = 'MCP', marketplace) {
  const socket = connect({ host, port });
  socket.on('error', () => {});
  try {
    const response = readLine(socket);
    socket.write([action, secret, marketplace].filter(Boolean).join(' ') + '\n');
    if (await response !== 'OK') throw new Error('Local worker rejected the connection. If you just updated, run node src/server.js --stop and reconnect.');
    return socket;
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

export async function runClient(entrypoint) {
  const marketplace = configuredMarketplace().code;
  const secret = await token();
  let socket;
  try {
    socket = await openWorker(secret, 'MCP', marketplace);
  } catch (error) {
    if (error.code !== 'ECONNREFUSED') throw error;
    const worker = spawn(process.execPath, [entrypoint, '--worker'], {
      detached: true, stdio: 'ignore', windowsHide: true,
    });
    worker.once('error', () => {});
    worker.unref();
    for (let attempt = 0; attempt < 50; attempt++) {
      await delay(100);
      try {
        socket = await openWorker(secret, 'MCP', marketplace);
        break;
      } catch (retryError) {
        if (retryError.code !== 'ECONNREFUSED') throw retryError;
      }
    }
    if (!socket) throw new Error('The local Amazon MCP worker did not start.');
  }
  socket.once('close', () => {
    process.stdin.unpipe(socket);
    process.stdin.pause();
  });
  process.stdin.pipe(socket);
  socket.pipe(process.stdout, { end: false });
}

export async function runWorker(amazon, createMcpServer) {
  const expected = Buffer.from(await token());
  const clients = new Set();
  const listener = createServer(async socket => {
    clients.add(socket);
    socket.once('close', () => clients.delete(socket));
    socket.on('error', () => {});
    try {
      const [action, secret, marketplace, extra] = (await readLine(socket)).split(' ');
      const candidate = Buffer.from(secret ?? '');
      if (extra || candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) {
        socket.end('DENIED\n');
        return;
      }
      if (action === 'STOP') {
        socket.end('OK\n', () => void stop());
        return;
      }
      if (action !== 'MCP') {
        socket.end('DENIED\n');
        return;
      }
      const server = createMcpServer(amazon, configuredMarketplace(marketplace || 'GB'));
      await server.connect(new StdioServerTransport(socket, socket));
      socket.once('close', () => void server.close().catch(() => {}));
      socket.write('OK\n');
      socket.resume();
    } catch {
      socket.destroy();
    }
  });

  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    listener.close();
    for (const socket of clients) socket.destroy();
    await amazon.close();
  }

  listener.on('error', error => {
    if (error.code !== 'EADDRINUSE') console.error(error);
    void amazon.close();
    process.exitCode = 1;
  });
  listener.listen({ host, port, exclusive: true });
  process.once('SIGTERM', () => void stop());
}

export async function stopWorker() {
  try {
    const socket = await openWorker(await token(), 'STOP');
    socket.end();
    socket.resume();
  } catch (error) {
    if (error.code !== 'ECONNREFUSED') throw error;
  }
}
