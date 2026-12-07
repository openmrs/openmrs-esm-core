import { createServer as createHttpServer, type RequestListener, type Server } from 'node:http';
import { connect, createServer, type Server as NetServer } from 'node:net';

const MAX_PORT = 65535;

const loopbackHosts = ['127.0.0.1', '::1'];

/**
 * Whether a bind error means the host has no loopback address of that family to bind to, as
 * opposed to the port being taken. `EAFNOSUPPORT` is what a host with the address family disabled
 * reports, and `EADDRNOTAVAIL` is what one with it enabled but no loopback address for it reports.
 */
function isAddressFamilyUnavailable(err: NodeJS.ErrnoException) {
  return err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL';
}

/**
 * Binds and releases `port` on `host`. Resolves to `'bound'` if that worked, `'unavailable'` if the
 * host has no loopback address of that family, and `'failed'` for any other error, including the
 * port being in use.
 */
function tryBind(port: number, host: string): Promise<'bound' | 'unavailable' | 'failed'> {
  return new Promise((resolve) => {
    const server = createServer();

    server.once('error', (err: NodeJS.ErrnoException) => {
      resolve(isAddressFamilyUnavailable(err) ? 'unavailable' : 'failed');
    });

    server.once('listening', () => {
      server.close(() => {
        resolve('bound');
      });
    });

    server.listen(port, host);
  });
}

/** How long a loopback connection may take before the port counts as in use. */
const CONNECT_TIMEOUT_MS = 500;

/**
 * Resolves to whether anything accepts a connection to `port` on `host`. A connection that is neither accepted
 * nor refused within `CONNECT_TIMEOUT_MS` counts as accepted: something is holding the port, even if it's hung.
 */
function acceptsConnections(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, host);

    const settle = (accepted: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(accepted);
    };

    const timer = setTimeout(() => settle(true), CONNECT_TIMEOUT_MS);
    socket.once('connect', () => settle(true));
    socket.once('error', () => settle(false));
  });
}

/**
 * Checks if a port is available for use on both the IPv4 (127.0.0.1) and IPv6 (::1) loopback addresses. On
 * hosts without one of those loopback addresses, only the other check applies.
 *
 * A port counts as in use if it can't be bound or if anything accepts connections on it. Both checks are
 * needed: a server listening on all interfaces (`0.0.0.0` or `::`), like macOS's AirPlay Receiver on port
 * 5000, doesn't stop a bind to a single loopback address on every OS, but still answers requests to it.
 * @param port The port number to check
 * @returns A promise that resolves to true if the port is available, false otherwise
 */
export async function isPortAvailable(port: number): Promise<boolean> {
  const ipv4 = await tryBind(port, '127.0.0.1');
  if (ipv4 === 'failed') {
    return false;
  }

  const ipv6 = await tryBind(port, '::1');
  if (ipv6 === 'failed') {
    return false;
  }

  // A missing address family has nothing on it to collide with, but at least one bind has to work
  if (ipv4 !== 'bound' && ipv6 !== 'bound') {
    return false;
  }

  for (const host of loopbackHosts) {
    if (await acceptsConnections(port, host)) {
      return false;
    }
  }

  return true;
}

/** An HTTP server listening on one or more addresses, as returned by `listenOnHost`. */
export interface HostServer {
  /** The HTTP server that handles every connection, whichever address it arrived on. */
  server: Server;
  /** Stops listening on every address. Resolves once all of them are closed. */
  close(): Promise<void>;
}

function listen(server: NetServer, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

function closeServer(server: NetServer): Promise<void> {
  return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

/**
 * Serves `handler` on `port`. Given `localhost`, it listens on both the IPv4 and IPv6 loopback addresses,
 * since a browser may resolve `localhost` to either, and skips one the host doesn't have. Given any other
 * host, it listens on that host alone.
 *
 * Connections on every address go to the one HTTP server, so listeners such as `'upgrade'` only need to be
 * attached to `server`. Stop serving with `close()` rather than `server.close()`, which leaves the other
 * addresses listening.
 * @returns The server, once it is listening on every address.
 */
export async function listenOnHost(handler: RequestListener, port: number, host: string): Promise<HostServer> {
  const hosts = host === 'localhost' ? loopbackHosts : [host];
  const server = createHttpServer(handler);
  const listeners: Array<NetServer> = [];
  const close = async () => {
    await Promise.all(listeners.map(closeServer));
  };
  let lastError: NodeJS.ErrnoException | undefined;

  for (const address of hosts) {
    // The HTTP server listens on the first address itself, so its request timeouts are enforced
    const listener = listeners.length === 0 ? server : createServer((socket) => server.emit('connection', socket));

    try {
      await listen(listener, port, address);
      listeners.push(listener);
    } catch (err) {
      lastError = err as NodeJS.ErrnoException;
      if (hosts.length === 1 || !isAddressFamilyUnavailable(lastError)) {
        await close();
        throw lastError;
      }
    }
  }

  if (listeners.length === 0) {
    throw lastError;
  }

  return { server, close };
}

/**
 * Finds the next available port starting from the given port.
 * @param startPort The port number to start searching from
 * @returns A promise that resolves to an available port number
 * @throws Error if no available port is found up to port 65535
 */
export async function getAvailablePort(startPort: number): Promise<number> {
  for (let port = startPort; port <= MAX_PORT; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }

  throw new Error(`Could not find an available port between ${startPort} and ${MAX_PORT}`);
}
