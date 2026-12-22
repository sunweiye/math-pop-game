import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

export async function pwaServer(a: string, b: string) {
  // This fixture owns both the initial a/b build discriminator and the empty string request log; neither assertion accepts external input.
  const state = {
    build: 'a' as 'a' | 'b',
    reachable: true,
    requests: [] as string[],
    overrides: new Map<string, Response>(),
  };
  const mime: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.webmanifest': 'application/manifest+json',
    '.ico': 'image/x-icon',
    '.json': 'application/json',
  };
  async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const pathname = decodeURIComponent(new URL(request.url || '/', 'http://localhost').pathname);
    state.requests.push(`${state.build}:${pathname}`);
    if (!state.reachable) {
      request.socket.destroy();
      return;
    }
    const override = state.overrides.get(pathname);
    if (override) {
      response.writeHead(override.status, Object.fromEntries(override.headers));
      response.end(await override.clone().text());
      return;
    }
    const root = resolve(state.build === 'a' ? a : b);
    const path = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    response.setHeader('Cache-Control', 'no-store');
    if (!path.startsWith(root + sep)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const responseBytes = await readFile(path);
      response.setHeader('Content-Type', mime[extname(path)] || 'application/octet-stream');
      response.end(responseBytes);
    } catch {
      response.writeHead(404).end();
    }
  }
  const server = createServer((request, response) => {
    // Node does not await request listeners. Surface unexpected failures as broken connections.
    void serve(request, response).catch((error: unknown) => {
      response.destroy(error instanceof Error ? error : undefined);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('QA server did not bind a TCP port');
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    state,
    close: () =>
      new Promise<void>((done, reject) => {
        server.close((error) => (error ? reject(error) : done()));
        server.closeAllConnections();
      }),
  };
}
