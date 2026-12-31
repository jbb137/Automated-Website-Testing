import { describe, expect, it } from 'vitest';
import {
  CreateRunRequestSchema,
  DEMO_TARGETS,
  UuidSchema,
  countSeverities,
  resolveDemoTargetUrl,
} from './index.js';

describe('@sitelens/shared schemas', () => {
  it('accepts authorized demo target IDs', () => {
    expect(CreateRunRequestSchema.safeParse({ targetId: 'healthy-demo' }).success).toBe(true);
    expect(CreateRunRequestSchema.safeParse({ targetId: 'faulty-demo' }).success).toBe(true);
  });

  it('rejects arbitrary URLs and unknown keys in CreateRunRequestSchema', () => {
    expect(CreateRunRequestSchema.safeParse({ targetId: 'https://example.com' }).success).toBe(
      false,
    );
    expect(CreateRunRequestSchema.safeParse({ url: 'http://127.0.0.1:4174/healthy' }).success).toBe(
      false,
    );
    expect(
      CreateRunRequestSchema.safeParse({ targetId: 'healthy-demo', extraField: 'nope' }).success,
    ).toBe(false);
  });

  it('resolves demo URLs from the configured origin', () => {
    expect(DEMO_TARGETS).toHaveLength(6);
    expect(resolveDemoTargetUrl('healthy-demo', 'http://127.0.0.1:9999')).toBe(
      'http://127.0.0.1:9999/healthy',
    );
    expect(resolveDemoTargetUrl('faulty-demo', 'http://127.0.0.1:9999')).toBe(
      'http://127.0.0.1:9999/faulty',
    );
  });

  it('validates strict UUIDs and rejects path traversal strings', () => {
    expect(UuidSchema.safeParse('550e8400-e29b-41d4-a716-446655440000').success).toBe(true);
    expect(UuidSchema.safeParse('../secret.json').success).toBe(false);
    expect(UuidSchema.safeParse('550e8400-e29b-41d4-a716-446655440000/../../etc').success).toBe(
      false,
    );
  });

  it('counts finding severities accurately', () => {
    const counts = countSeverities([
      { severity: 'critical' },
      { severity: 'high' },
      { severity: 'medium' },
      { severity: 'medium' },
    ]);
    expect(counts).toEqual({ critical: 1, high: 1, medium: 2, low: 0, info: 0 });
  });
});
