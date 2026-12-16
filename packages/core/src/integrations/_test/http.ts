import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface TestServer {
  url: URL;
  close(): Promise<void>;
}

/** A real HTTP server on a free port, for a handler that takes a `Request`. */
export async function serve(handle: (request: Request) => Promise<Response>): Promise<TestServer> {
  const server = createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];

      for await (const chunk of req) chunks.push(chunk as Buffer);

      const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && chunks.length > 0;
      const request = new Request(`http://localhost${req.url ?? '/'}`, {
        method: req.method ?? 'GET',
        headers: req.headers as Record<string, string>,
        ...(hasBody ? { body: Buffer.concat(chunks) } : {}),
      });
      const response = await handle(request);

      res.writeHead(response.status, Object.fromEntries(response.headers));

      if (response.body !== null) {
        for await (const chunk of response.body) res.write(chunk);
      }

      res.end();
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const { port } = server.address() as AddressInfo;

  return {
    url: new URL(`http://127.0.0.1:${port}/mcp`),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
