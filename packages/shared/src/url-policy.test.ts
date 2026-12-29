import { describe, expect, it } from 'vitest';
import {
  CreateRunRequestSchema,
  RunRecordSchema,
  isSameAuthorizedScope,
  redactSensitiveUrl,
  sanitizeEvidenceRecord,
  sanitizeEvidenceText,
  validateExternalUrlSyntax,
} from './index.js';

describe('@sitelens/shared URL policy and Phase 2A schemas', () => {
  it('accepts valid http/https external URLs and rejects unsafe syntax', () => {
    const ok = validateExternalUrlSyntax('https://Example.COM/docs?page=2');
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.normalizedUrl).toBe('https://example.com/docs?page=2');
      expect(ok.port).toBe(443);
    }

    expect(validateExternalUrlSyntax('file:///etc/passwd').ok).toBe(false);
    expect(validateExternalUrlSyntax('javascript:alert(1)').ok).toBe(false);
    expect(validateExternalUrlSyntax('ftp://example.com/file').ok).toBe(false);
    expect(validateExternalUrlSyntax('https://user:pass@example.com/').ok).toBe(false);
    expect(validateExternalUrlSyntax('https://example.com:8443/').ok).toBe(false);
    expect(validateExternalUrlSyntax('http://localhost/admin').ok).toBe(false);
    expect(validateExternalUrlSyntax('http://127.0.0.1/api').ok).toBe(false);
    expect(validateExternalUrlSyntax('http://169.254.169.254/latest/meta-data/').ok).toBe(false);
    expect(validateExternalUrlSyntax('http://[::1]/').ok).toBe(false);
    expect(validateExternalUrlSyntax('https://example.com\\@evil.com').ok).toBe(false);
  });

  it('enforces apex <-> www. scope equivalence only', () => {
    expect(isSameAuthorizedScope('example.com', 'example.com')).toBe(true);
    expect(isSameAuthorizedScope('example.com', 'www.example.com')).toBe(true);
    expect(isSameAuthorizedScope('www.example.com', 'example.com')).toBe(true);
    expect(isSameAuthorizedScope('example.com', 'other.com')).toBe(false);
    expect(isSameAuthorizedScope('app.example.com', 'admin.example.com')).toBe(false);
  });

  it('redacts sensitive query params, fragments, nested redirect_uri, path tokens, and free-text evidence', () => {
    expect(
      redactSensitiveUrl(
        'https://example.com/callback?page=2&token=abc123&api_key=secret&SessionId=xyz#access_token=oauth99&view=home',
      ),
    ).toBe(
      'https://example.com/callback?page=2&token=[REDACTED]&api_key=[REDACTED]&SessionId=[REDACTED]#access_token=[REDACTED]&view=home',
    );

    expect(
      redactSensitiveUrl(
        'https://example.com/reset-password/abcdefghijklmnopqrstuvwxyz123456/step',
      ),
    ).toBe('https://example.com/reset-password/[REDACTED_TOKEN]/step');

    expect(redactSensitiveUrl('https://example.com/users/alice%40example.com/profile')).toBe(
      'https://example.com/users/[REDACTED_EMAIL]/profile',
    );

    expect(
      redactSensitiveUrl(
        'https://example.com/login?redirect_uri=https%3A%2F%2Fapp.example.com%2Fdone%3Fcode%3Dsecretcode',
      ),
    ).toContain('code%3D%5BREDACTED%5D');

    const rawText =
      'page.goto: failed navigating to "https://example.com/?token=raw123" with Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghijkl.mnopqr for alice@example.com cookie: sid=999';
    const sanitized = sanitizeEvidenceText(rawText);
    expect(sanitized).not.toContain('raw123');
    expect(sanitized).not.toContain('alice@example.com');
    expect(sanitized).not.toContain('sid=999');
    expect(sanitized).toContain('[REDACTED]');
    expect(sanitized).toContain('[REDACTED_EMAIL]');

    const rec = sanitizeEvidenceRecord({
      message: 'Contact bob@example.com',
      nested: { session: 'abc123', safe: 'ok' },
    });
    expect(rec.message).toBe('Contact [REDACTED_EMAIL]');
    expect((rec.nested as Record<string, unknown>).session).toBe('[REDACTED]');
    expect((rec.nested as Record<string, unknown>).safe).toBe('ok');
  });

  it('validates demo, legacy, and external URL request variants strictly', () => {
    expect(CreateRunRequestSchema.safeParse({ targetId: 'healthy-demo' }).success).toBe(true);
    expect(
      CreateRunRequestSchema.safeParse({ mode: 'demo', targetId: 'faulty-demo' }).success,
    ).toBe(true);
    expect(
      CreateRunRequestSchema.safeParse({
        mode: 'url',
        url: 'https://example.com',
        authorized: true,
      }).success,
    ).toBe(true);
    expect(
      CreateRunRequestSchema.safeParse({
        mode: 'url',
        url: 'https://example.com',
        authorized: false,
      }).success,
    ).toBe(false);
    expect(
      CreateRunRequestSchema.safeParse({
        mode: 'demo',
        targetId: 'healthy-demo',
        url: 'https://example.com',
      }).success,
    ).toBe(false);
  });

  it('parses legacy Phase 1 run JSON records with safe defaults', () => {
    const legacy = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      targetId: 'healthy-demo',
      targetName: 'Healthy Storefront Demo',
      targetUrl: 'http://127.0.0.1:4174/healthy',
      isControlledFixture: true,
      executionStatus: 'completed',
      siteOutcome: 'passed',
      currentStep: 'Scan completed',
      createdAt: '2026-12-27T12:00:00.000Z',
      startedAt: '2026-12-27T12:00:00.100Z',
      completedAt: '2026-12-27T12:00:00.400Z',
      totalDurationMs: 300,
      page: {
        requestedUrl: 'http://127.0.0.1:4174/healthy',
        finalUrl: 'http://127.0.0.1:4174/healthy',
        navigationSucceeded: true,
        httpStatus: 200,
        pageTitle: 'Northwind Books — Healthy Demo',
        loadDurationMs: 40,
      },
      findings: [],
      findingCount: 0,
      severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
      artifacts: [],
      engineError: null,
    };

    const parsed = RunRecordSchema.parse(legacy);
    expect(parsed.sourceType).toBe('demo_fixture');
    expect(parsed.authorizationConfirmed).toBe(false);
    expect(parsed.redirectChain).toEqual([]);
    expect(parsed.limitations).toEqual([]);
    expect(parsed.page.observationDurationMs).toBe(0);
    expect(parsed.page.redirectCount).toBe(0);
  });
});
