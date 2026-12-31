import { z } from 'zod';

export const DEFAULT_DEMO_SITE_ORIGIN = 'http://127.0.0.1:4174';

export const DemoTargetIdSchema = z.enum([
  'healthy-demo',
  'faulty-demo',
  'a11y-healthy-demo',
  'a11y-faulty-demo',
  'a11y-ambiguous-demo',
  'a11y-mixed-demo',
]);
export type DemoTargetId = z.infer<typeof DemoTargetIdSchema>;

export const DemoTargetSchema = z.object({
  id: DemoTargetIdSchema,
  name: z.string().min(1),
  description: z.string().min(1),
  path: z.string().startsWith('/'),
  expectedOutcome: z.enum(['passed', 'issues_found']),
  expectedFindingsSummary: z.string().min(1),
  isControlledFixture: z.literal(true),
  isAccessibilityFixture: z.boolean().optional(),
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
  {
    id: 'a11y-healthy-demo',
    name: 'Accessible Page Demo (Fixture A)',
    description:
      'Clean semantic page with valid lang, title, landmarks, labeled form, named controls, meaningful alt text, decorative alt="", and strong contrast.',
    path: '/a11y/healthy',
    expectedOutcome: 'passed',
    expectedFindingsSummary:
      '0 expected automated WCAG 2.2 A/AA violations (not proof of full compliance).',
    isControlledFixture: true,
    isAccessibilityFixture: true,
  },
  {
    id: 'a11y-faulty-demo',
    name: 'Accessibility Faults Demo (Fixture B)',
    description:
      'Intentionally defective page containing missing alt text, low contrast, unlabeled input, unnamed button & link, invalid ARIA, and missing lang.',
    path: '/a11y/faulty',
    expectedOutcome: 'issues_found',
    expectedFindingsSummary:
      '7 intentional WCAG violations: html-has-lang, image-alt, color-contrast, label, button-name, link-name, aria-valid-attr.',
    isControlledFixture: true,
    isAccessibilityFixture: true,
  },
  {
    id: 'a11y-ambiguous-demo',
    name: 'Ambiguous Accessibility Demo (Fixture D)',
    description:
      'Controlled page with gradient-background text requiring manual contrast review and a sandboxed/cross-origin iframe skipped transparently.',
    path: '/a11y/ambiguous',
    expectedOutcome: 'passed',
    expectedFindingsSummary:
      'Expected Needs Verification / skipped-frame limitations rather than fabricated confirmed violations.',
    isControlledFixture: true,
    isAccessibilityFixture: true,
  },
  {
    id: 'a11y-mixed-demo',
    name: 'Mixed Diagnostic & A11y Demo (Fixture E)',
    description:
      'Combines Phase 2 diagnostic defects (console error, JS TypeError, missing image 404) with intentional accessibility violations.',
    path: '/a11y/mixed',
    expectedOutcome: 'issues_found',
    expectedFindingsSummary:
      'Independent diagnostic and accessibility findings without duplicate cross-module inflation.',
    isControlledFixture: true,
    isAccessibilityFixture: true,
  },
] as const;

export const MultiPageFixtureIdSchema = z.enum(['multipage-demo', 'a11y-multipage-demo']);
export type MultiPageFixtureId = z.infer<typeof MultiPageFixtureIdSchema>;

export interface MultiPageFixtureTarget {
  id: MultiPageFixtureId;
  name: string;
  description: string;
  path: string;
  isControlledFixture: true;
  isAccessibilityFixture?: boolean;
}

export const MULTI_PAGE_DEMO_TARGET: MultiPageFixtureTarget = {
  id: 'multipage-demo',
  name: 'Multi-Page Diagnostics Site (Controlled Fixture)',
  description:
    'Isolated local multi-page fixture containing healthy pages, nested relative links, a depth-changing redirect, <base href>, broken 404/410 links, HEAD->GET fallbacks, restricted 403, redirect loop, JS/image faults, query links, external links, and excluded state-changing routes.',
  path: '/multipage/',
  isControlledFixture: true,
};

export const A11Y_MULTI_PAGE_DEMO_TARGET: MultiPageFixtureTarget = {
  id: 'a11y-multipage-demo',
  name: 'Multi-Page Accessibility Site (Fixture C)',
  description:
    'Bounded local multi-page fixture with a shared nav accessibility defect across pages, unique per-page issues, repeated same-rule elements on one page, and a healthy page.',
  path: '/a11y/multipage/',
  isControlledFixture: true,
  isAccessibilityFixture: true,
};

export function resolveMultiPageFixtureUrl(
  origin: string = DEFAULT_DEMO_SITE_ORIGIN,
  fixtureId: MultiPageFixtureId = 'multipage-demo',
): string {
  const normalizedOrigin = origin.endsWith('/') ? origin.slice(0, -1) : origin;
  const target =
    fixtureId === 'a11y-multipage-demo' ? A11Y_MULTI_PAGE_DEMO_TARGET : MULTI_PAGE_DEMO_TARGET;
  return `${normalizedOrigin}${target.path}`;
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
