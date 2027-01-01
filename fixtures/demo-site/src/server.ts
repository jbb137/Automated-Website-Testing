import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAccessibilityFixtureHandler } from './accessibility.js';
import { createCrossBrowserFixtureHandler } from './cross-browser.js';
import { createHeavyFixtureHandler } from './heavy.js';
import { createMultiPageFixtureHandler } from './multipage.js';
import { createPerformanceFixtureHandler } from './performance.js';
import { createResponsiveFixtureHandler } from './responsive.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

const ALLOWED_ASSETS = new Set([
  'healthy.css',
  'healthy.js',
  'logo-books.svg',
  'faulty.css',
  'faulty.js',
  'logo-apparel.svg',
]);

export interface DemoSiteServerOptions {
  host?: string;
  port?: number;
}

export interface DemoSiteServerHandle {
  server: Server;
  host: string;
  port: number;
  origin: string;
  close: () => Promise<void>;
}

function resolvePublicDir(): string {
  const currentDir = fileURLToPath(new URL('.', import.meta.url));
  const candidates = [join(currentDir, 'public'), resolve(currentDir, '..', 'src', 'public')];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Demo site public directory not found. Checked: ${candidates.join(', ')}`);
}

function sendText(
  res: ServerResponse,
  statusCode: number,
  contentType: string,
  body: string,
): void {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendFile(res: ServerResponse, filePath: string): void {
  const extension = extname(filePath);
  const contentType = MIME_TYPES[extension] ?? 'application/octet-stream';
  const contents = readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': contents.byteLength,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(contents);
}

function handleRequest(
  publicDir: string,
  multiPageHandler: ReturnType<typeof createMultiPageFixtureHandler>['handle'],
  a11yHandler: ReturnType<typeof createAccessibilityFixtureHandler>['handle'],
  responsiveHandler: ReturnType<typeof createResponsiveFixtureHandler>['handle'],
  heavyHandler: ReturnType<typeof createHeavyFixtureHandler>['handle'],
  crossBrowserHandler: ReturnType<typeof createCrossBrowserFixtureHandler>['handle'],
  performanceHandler: ReturnType<typeof createPerformanceFixtureHandler>['handle'],
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const requestUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
  const pathname = requestUrl.pathname;

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(
      res,
      405,
      'application/json; charset=utf-8',
      JSON.stringify({ error: 'Method not allowed' }),
    );
    return;
  }

  if (multiPageHandler(req, res, requestUrl)) {
    return;
  }

  if (a11yHandler(req, res, requestUrl)) {
    return;
  }

  if (responsiveHandler(req, res, requestUrl)) {
    return;
  }

  if (heavyHandler(req, res, requestUrl)) {
    return;
  }

  if (crossBrowserHandler(req, res, requestUrl)) {
    return;
  }

  if (performanceHandler(req, res, requestUrl)) {
    return;
  }

  if (pathname === '/health') {
    sendText(
      res,
      200,
      'application/json; charset=utf-8',
      JSON.stringify({ status: 'ok', service: 'sitelens-demo-site' }),
    );
    return;
  }

  if (pathname === '/favicon.svg') {
    sendFile(res, join(publicDir, 'favicon.svg'));
    return;
  }

  if (pathname === '/favicon.ico') {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if (pathname === '/' || pathname === '/index.html') {
    sendFile(res, join(publicDir, 'index.html'));
    return;
  }

  if (pathname === '/healthy' || pathname === '/healthy/') {
    sendFile(res, join(publicDir, 'healthy', 'index.html'));
    return;
  }

  if (pathname === '/faulty' || pathname === '/faulty/') {
    sendFile(res, join(publicDir, 'faulty', 'index.html'));
    return;
  }

  if (pathname.startsWith('/assets/')) {
    const requestedName = normalize(pathname.slice('/assets/'.length));
    if (ALLOWED_ASSETS.has(requestedName)) {
      sendFile(res, join(publicDir, 'assets', requestedName));
      return;
    }
    sendText(res, 404, 'text/plain; charset=utf-8', `Asset not found: ${pathname}`);
    return;
  }

  sendText(res, 404, 'text/plain; charset=utf-8', `Demo route not found: ${pathname}`);
}

export async function startDemoSiteServer(
  options: DemoSiteServerOptions = {},
): Promise<DemoSiteServerHandle> {
  const host = options.host ?? process.env.DEMO_SITE_HOST ?? '127.0.0.1';
  const requestedPort = options.port ?? Number(process.env.DEMO_SITE_PORT ?? '4174');
  const publicDir = resolvePublicDir();
  const multiPageFixture = createMultiPageFixtureHandler();
  const a11yFixture = createAccessibilityFixtureHandler();
  const responsiveFixture = createResponsiveFixtureHandler();
  const heavyFixture = createHeavyFixtureHandler();
  const crossBrowserFixture = createCrossBrowserFixtureHandler();
  const performanceFixture = createPerformanceFixtureHandler();

  const server = createServer((req, res) => {
    handleRequest(
      publicDir,
      multiPageFixture.handle,
      a11yFixture.handle,
      responsiveFixture.handle,
      heavyFixture.handle,
      crossBrowserFixture.handle,
      performanceFixture.handle,
      req,
      res,
    );
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(requestedPort, host, () => {
      server.removeListener('error', rejectListen);
      resolveListen();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind demo site server address.');
  }

  const origin = `http://${host}:${address.port}`;

  return {
    server,
    host,
    port: address.port,
    origin,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => {
          if (error) {
            rejectClose(error);
          } else {
            resolveClose();
          }
        });
      }),
  };
}

const isEntrypoint =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  startDemoSiteServer()
    .then((handle) => {
      console.log(`[demo-site] Listening at ${handle.origin} (/healthy, /faulty)`);

      const shutdown = (signal: string) => {
        console.log(`[demo-site] Received ${signal}, shutting down...`);
        void handle.close().then(() => process.exit(0));
      };

      process.on('SIGINT', () => shutdown('SIGINT'));
      process.on('SIGTERM', () => shutdown('SIGTERM'));
    })
    .catch((error: unknown) => {
      console.error('[demo-site] Failed to start:', error);
      process.exit(1);
    });
}
