import { request } from 'node:http';
import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { getAvailablePort, isPortAvailable, listenOnHost } from './port';

/** Runs `test` with a server listening on a free port on `host`, and closes the server afterwards. */
async function withServerOn(host: string, test: (port: number) => Promise<void>) {
  const server = createServer();

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, host, resolve);
    });

    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected a TCP server address');
    }

    await test(address.port);
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  }
}

describe('isPortAvailable with real sockets', () => {
  // With the old localhost bind, the IPv4 case fails only when localhost resolves to ::1. The wildcard cases
  // are how macOS's AirPlay Receiver holds port 5000, and a bind to a single loopback address doesn't
  // collide with them.
  it.each(['127.0.0.1', '0.0.0.0', '::'])('rejects a port occupied on %s', async (host) => {
    await withServerOn(host, async (port) => {
      await expect(isPortAvailable(port)).resolves.toBe(false);
    });
  });
});

describe('listenOnHost with real sockets', () => {
  it('serves localhost on both loopback addresses from one HTTP server', async () => {
    const port = await getAvailablePort(19900);
    const { server, close } = await listenOnHost((req, res) => res.end(req.socket.localAddress), port, 'localhost');
    const upgradedFrom: Array<string | undefined> = [];
    server.on('upgrade', (req, socket) => {
      upgradedFrom.push(req.socket.localAddress);
      socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
    });

    try {
      for (const [host, address] of [
        ['127.0.0.1', '127.0.0.1'],
        ['[::1]', '::1'],
      ]) {
        const res = await fetch(`http://${host}:${port}/`);
        expect(await res.text()).toBe(address);
      }

      for (const host of ['127.0.0.1', '::1']) {
        await new Promise<void>((resolve, reject) =>
          request({ host, port, headers: { Connection: 'Upgrade', Upgrade: 'websocket' } })
            .on('upgrade', (_, socket) => {
              socket.destroy();
              resolve();
            })
            .on('error', reject)
            .end(),
        );
      }
      expect(upgradedFrom).toEqual(['127.0.0.1', '::1']);

      await expect(isPortAvailable(port)).resolves.toBe(false);
    } finally {
      await close();
    }

    await expect(isPortAvailable(port)).resolves.toBe(true);
  });
});
