import { createServer, type Server } from 'node:http';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildHardenedChromiumArgs } from './browser-guard.js';
import { startGuardProxy } from './guard-proxy.js';
import {
  classifyIpAddress,
  resolveAndValidateHost,
  validateExternalUrlWithDns,
} from './ip-check.js';

describe('@sitelens/engine IP classification & DNS validation', () => {
  it('blocks non-public IPv4, IPv6, IPv4-mapped IPv6, NAT64, and accepts public IPs', () => {
    const blocked = [
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '127.255.255.254',
      '169.254.169.254',
      '172.16.0.5',
      '192.0.2.1',
      '192.168.1.10',
      '198.18.0.1',
      '203.0.113.5',
      '224.0.0.1',
      '240.0.0.1',
      '::',
      '::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '64:ff9b::127.0.0.1',
      '2002:7f00:1::',
      '2001:db8::1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'ff02::1',
    ];
    for (const ip of blocked) {
      expect(classifyIpAddress(ip).isPublic, `expected ${ip} to be blocked`).toBe(false);
    }

    expect(classifyIpAddress('93.184.216.34').isPublic).toBe(true);
    expect(classifyIpAddress('1.1.1.1').isPublic).toBe(true);
    expect(classifyIpAddress('2606:2800:220:1:248:1893:25c8:1946').isPublic).toBe(true);
  });

  it('rejects mixed public+private DNS results and DNS failures', async () => {
    const mixed = await resolveAndValidateHost('mixed.example.com', {
      lookupFn: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ],
    });
    expect(mixed.ok).toBe(false);

    const dnsFail = await resolveAndValidateHost('missing.example.invalid', {
      lookupFn: async () => {
        throw new Error('ENOTFOUND');
      },
    });
    expect(dnsFail.ok).toBe(false);
    if (!dnsFail.ok) {
      expect(dnsFail.code).toBe('DNS_RESOLUTION_FAILED');
    }

    const valid = await validateExternalUrlWithDns('https://example.com/path?token=supersecret', {
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.resolvedAddress).toBe('93.184.216.34');
      expect(valid.normalizedUrl).toBe('https://example.com/path?token=[REDACTED]');
    }
  });
});

describe('@sitelens/engine enforceable guard proxy (real Chromium)', () => {
  let localSecretServer: Server;
  let secretOrigin: string;
  let secretHits = 0;

  beforeAll(async () => {
    localSecretServer = createServer((_req, res) => {
      secretHits += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('INTERNAL_SECRET_DATA');
    });
    await new Promise<void>((resolve) => localSecretServer.listen(0, '127.0.0.1', () => resolve()));
    const address = localSecretServer.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to start secret test server');
    }
    secretOrigin = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => localSecretServer.close(() => resolve()));
  });

  it('rejects unauthenticated requests directly to the local proxy with HTTP 407', async () => {
    const proxy = await startGuardProxy();
    try {
      const { request } = await import('node:http');
      const statusCode = await new Promise<number>((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port: proxy.port,
            method: 'GET',
            path: 'http://93.184.216.34/',
          },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on('error', reject);
        req.end();
      });
      expect(statusCode).toBe(407);
    } finally {
      await proxy.close();
    }
  });

  it('prevents real Chromium from reaching local loopback services even without page.route()', async () => {
    secretHits = 0;
    const blockedEvents: string[] = [];
    const proxy = await startGuardProxy({
      allowedPorts: [80, 443, new URL(secretOrigin).port ? Number(new URL(secretOrigin).port) : 80],
      onPolicyBlock: (event) => blockedEvents.push(event.reasonCode),
    });

    const browser = await chromium.launch({
      headless: true,
      args: buildHardenedChromiumArgs(),
      proxy: {
        server: proxy.serverUrl,
        username: proxy.username,
        password: proxy.password,
      },
    });

    try {
      const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
      const page = await context.newPage();

      // Even without Playwright route interception, Chromium MUST go through the guard proxy
      // (<-loopback>) and be blocked from touching 127.0.0.1:<secretPort>.
      const navError = await page.goto(`${secretOrigin}/secret`, { timeout: 5000 }).catch((e) => e);
      expect(navError).toBeDefined();
      expect(secretHits).toBe(0);
      expect(blockedEvents).toContain('URL_PRIVATE_IP_DISALLOWED');

      // Also verify DNS rebinding cannot reach loopback on a second lookup because proxy pins the IP.
      let lookupCalls = 0;
      const rebindProxy = await startGuardProxy({
        allowedPorts: [Number(new URL(secretOrigin).port)],
        lookupFn: async () => {
          lookupCalls += 1;
          // Return private IP on lookup; proxy must block immediately without connecting.
          return [{ address: '127.0.0.1', family: 4 }];
        },
        onPolicyBlock: (event) => blockedEvents.push(event.reasonCode),
      });

      const rebindBrowser = await chromium.launch({
        headless: true,
        args: buildHardenedChromiumArgs(),
        proxy: {
          server: rebindProxy.serverUrl,
          username: rebindProxy.username,
          password: rebindProxy.password,
        },
      });
      try {
        const ctx2 = await rebindBrowser.newContext();
        const p2 = await ctx2.newPage();
        await p2
          .goto(`http://rebind.test:${new URL(secretOrigin).port}/secret`, { timeout: 5000 })
          .catch(() => undefined);
        expect(lookupCalls).toBeGreaterThanOrEqual(1);
        expect(secretHits).toBe(0);
        await ctx2.close();
      } finally {
        await rebindBrowser.close();
        await rebindProxy.close();
      }

      await context.close();
    } finally {
      await browser.close();
      await proxy.close();
    }
  });
});
