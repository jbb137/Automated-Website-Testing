import { z } from 'zod';

export const DEFAULT_DEMO_SITE_ORIGIN = 'http://127.0.0.1:4174';

export const DemoTargetIdSchema = z.enum(['healthy-demo', 'faulty-demo']);
export type DemoTargetId = z.infer<typeof DemoTargetIdSchema>;

export const DemoTargetSchema = z.object({
  id: DemoTargetIdSchema,
  name: z.string().min(1),
  description: z.string().min(1),
  path: z.string().startsWith('/'),
  expectedOutcome: z.enum(['passed', 'issues_found']),
  expectedFindingsSummary: z.string().min(1),
  isControlledFixture: z.literal(true),
});

export type DemoTarget = z.infer<typeof DemoTargetSchema>;

export const DEMO_TARGETS: readonly DemoTarget[] = [
  {
    id: 'healthy-demo',
    name: 'Healthy Storefront Demo',
    description:
      'Clean local mock storefront with valid HTML, CSS, JavaScript, logo, and favicon assets.',
    path: '/healthy',
    expectedOutcome: 'passed',
    expectedFindingsSummary: '0 expected findings (HTTP 200, no console or network errors).',
    isControlledFixture: true,
  },
  {
    id: 'faulty-demo',
    name: 'Faulty Diagnostics Demo',
    description:
      'Controlled local mock page containing intentionally introduced defects to validate detection accuracy.',
    path: '/faulty',
    expectedOutcome: 'issues_found',
    expectedFindingsSummary:
      '3 expected findings: 1 console error, 1 uncaught JS exception, and 1 HTTP 404 image.',
    isControlledFixture: true,
  },
] as const;

export const MultiPageFixtureIdSchema = z.enum(['multipage-demo']);
export type MultiPageFixtureId = z.infer<typeof MultiPageFixtureIdSchema>;

export interface MultiPageFixtureTarget {
  id: MultiPageFixtureId;
  name: string;
  description: string;
  path: string;
  isControlledFixture: true;
}

export const MULTI_PAGE_DEMO_TARGET: MultiPageFixtureTarget = {
  id: 'multipage-demo',
  name: 'Multi-Page Diagnostics Site (Controlled Fixture)',
  description:
    'Isolated local multi-page fixture containing healthy pages, nested relative links, a depth-changing redirect, <base href>, broken 404/410 links, HEAD->GET fallbacks, restricted 403, redirect loop, JS/image faults, query links, external links, and excluded state-changing routes.',
  path: '/multipage/',
  isControlledFixture: true,
};

export function resolveMultiPageFixtureUrl(origin: string = DEFAULT_DEMO_SITE_ORIGIN): string {
  const normalizedOrigin = origin.endsWith('/') ? origin.slice(0, -1) : origin;
  return `${normalizedOrigin}${MULTI_PAGE_DEMO_TARGET.path}`;
}

export function getDemoTargetById(targetId: DemoTargetId): DemoTarget {
  const target = DEMO_TARGETS.find((item) => item.id === targetId);
  if (!target) {
    throw new Error(`Unknown authorized demo target: ${targetId}`);
  }
  return target;
}

export function resolveDemoTargetUrl(
  targetId: DemoTargetId,
  origin: string = DEFAULT_DEMO_SITE_ORIGIN,
): string {
  const target = getDemoTargetById(targetId);
  const normalizedOrigin = origin.endsWith('/') ? origin.slice(0, -1) : origin;
  return `${normalizedOrigin}${target.path}`;
}
