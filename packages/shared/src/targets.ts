import { z } from 'zod';

export const DEFAULT_DEMO_SITE_ORIGIN = 'http://127.0.0.1:4174';

export const DemoTargetIdSchema = z.enum([
  'healthy-demo',
  'faulty-demo',
  'a11y-healthy-demo',
  'a11y-faulty-demo',
  'a11y-ambiguous-demo',
  'a11y-mixed-demo',
  'a11y-iframes-demo',
  'responsive-healthy-demo',
  'responsive-faulty-demo',
  'responsive-meta-demo',
  'responsive-ambiguous-demo',
  'responsive-mixed-demo',
  'xb-healthy-demo',
  'xb-js-fault-demo',
  'xb-resource-fault-demo',
  'xb-legit-diff-demo',
  'xb-mixed-demo',
  'perf-healthy-demo',
  'perf-heavy-demo',
  'perf-delayed-demo',
  'perf-blocking-demo',
  'perf-cls-demo',
  'perf-mixed-demo',
  'perf-policy-blocked-demo',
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
  isResponsiveFixture: z.boolean().optional(),
  isCrossBrowserFixture: z.boolean().optional(),
  isPerformanceFixture: z.boolean().optional(),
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
  {
    id: 'a11y-iframes-demo',
    name: 'Accessibility Iframes Regression (Phase 3B.1)',
    description:
      'Healthy main document containing empty auxiliary about:blank iframes plus a meaningful same-origin content iframe with an intentional image-alt violation.',
    path: '/a11y/iframes',
    expectedOutcome: 'issues_found',
    expectedFindingsSummary:
      'Empty auxiliary frames skipped transparently; real defect inside meaningful same-origin iframe still detected with distinct frame identity.',
    isControlledFixture: true,
    isAccessibilityFixture: true,
  },
  {
    id: 'responsive-healthy-demo',
    name: 'Healthy Responsive Site (Fixture A)',
    description:
      'Fluid layout with responsive navigation, flexible images, CSS grid/flex, valid viewport meta, and legitimately scrollable nested table.',
    path: '/responsive/healthy',
    expectedOutcome: 'passed',
    expectedFindingsSummary:
      '0 expected confirmed responsive layout issues across all 4 emulated viewport profiles.',
    isControlledFixture: true,
    isResponsiveFixture: true,
  },
  {
    id: 'responsive-faulty-demo',
    name: 'Responsive Faults Demo (Fixture B)',
    description:
      'Healthy at 1280×720 desktop with deterministic mobile overflow, oversized image, clipped text box, and overlapping cards at narrower viewports.',
    path: '/responsive/faulty',
    expectedOutcome: 'issues_found',
    expectedFindingsSummary:
      'Expected horizontal_overflow, oversized_element, clipped_content, and potential_overlap at narrow emulated viewports.',
    isControlledFixture: true,
    isResponsiveFixture: true,
  },
  {
    id: 'responsive-meta-demo',
    name: 'Viewport Configuration Demo (Fixture C)',
    description:
      'Missing viewport meta tag demonstrating configuration observation versus directly measured layout defects.',
    path: '/responsive/viewport-meta',
    expectedOutcome: 'passed',
    expectedFindingsSummary:
      'Expected viewport_meta observation without falsely marking the site unusable.',
    isControlledFixture: true,
    isResponsiveFixture: true,
  },
  {
    id: 'responsive-ambiguous-demo',
    name: 'Ambiguous Responsive Patterns (Fixture D)',
    description:
      'Scrollable table, off-canvas drawer, sticky header, decorative overlay, modal backdrop, hidden element, ellipsis truncation, and subpixel rounding.',
    path: '/responsive/ambiguous',
    expectedOutcome: 'passed',
    expectedFindingsSummary:
      'Expected 0 confirmed layout defects from legitimate responsive UI patterns.',
    isControlledFixture: true,
    isResponsiveFixture: true,
  },
  {
    id: 'responsive-mixed-demo',
    name: 'Mixed 3-Module Demo (Fixture F)',
    description:
      'Combines Phase 2 core diagnostic defects, Phase 3A accessibility violations, and Phase 3B.1 responsive overflow simultaneously.',
    path: '/responsive/mixed',
    expectedOutcome: 'issues_found',
    expectedFindingsSummary:
      'All 3 modules independently report their respective findings under a unified overall outcome.',
    isControlledFixture: true,
    isAccessibilityFixture: true,
    isResponsiveFixture: true,
  },
  {
    id: 'xb-healthy-demo',
    name: 'Healthy Cross-Browser Site (Fixture A)',
    description:
      'Well-structured desktop page exercising text, navigation, images, flex/grid layout, named controls, and safe JavaScript across Chromium, Firefox, and WebKit.',
    path: '/xb/healthy',
    expectedOutcome: 'passed',
    expectedFindingsSummary: '0 expected confirmed compatibility defects across available engines.',
    isControlledFixture: true,
    isCrossBrowserFixture: true,
  },
  {
    id: 'xb-js-fault-demo',
    name: 'Browser-Specific JS Fault (Fixture B)',
    description:
      'Controlled fixture that intentionally throws an uncaught TypeError when served to Playwright Firefox while succeeding in Chromium and WebKit.',
    path: '/xb/js-fault',
    expectedOutcome: 'issues_found',
    expectedFindingsSummary: 'Firefox-only uncaught JS exception flagged with baseline comparison.',
    isControlledFixture: true,
    isCrossBrowserFixture: true,
  },
  {
    id: 'xb-resource-fault-demo',
    name: 'Browser-Specific Resource Fault (Fixture C)',
    description:
      'Controlled fixture returning HTTP 404 for a stylesheet asset specifically when requested by Playwright WebKit while succeeding in Chromium and Firefox.',
    path: '/xb/resource-fault',
    expectedOutcome: 'issues_found',
    expectedFindingsSummary: 'WebKit-only missing stylesheet HTTP 404 detected.',
    isControlledFixture: true,
    isCrossBrowserFixture: true,
  },
  {
    id: 'xb-legit-diff-demo',
    name: 'Legitimate Browser Differences (Fixture D)',
    description:
      'Uses native form controls, system fonts, and default browser styling where subtle visual variations are expected and must not count as defects.',
    path: '/xb/legit-diff',
    expectedOutcome: 'passed',
    expectedFindingsSummary: '0 expected confirmed compatibility defects.',
    isControlledFixture: true,
    isCrossBrowserFixture: true,
  },
  {
    id: 'xb-mixed-demo',
    name: 'Mixed 4-Module Demo (Fixture E)',
    description:
      'Combines core diagnostic faults, accessibility violations, mobile responsive overflow, and a Firefox-specific JavaScript error.',
    path: '/xb/mixed',
    expectedOutcome: 'issues_found',
    expectedFindingsSummary: 'All 4 modules report findings independently under a unified outcome.',
    isControlledFixture: true,
    isAccessibilityFixture: true,
    isResponsiveFixture: true,
    isCrossBrowserFixture: true,
  },
  {
    id: 'perf-healthy-demo',
    name: 'Healthy Performance Site (Fixture A)',
    description:
      'Minimal local page with small HTML/CSS/JS, sized SVG assets, and stable layout for baseline timing measurements.',
    path: '/perf/healthy',
    expectedOutcome: 'passed',
    expectedFindingsSummary:
      'Valid lightweight/lab measurements with 0 major intentional performance issues (no exact score 100 assertion).',
    isControlledFixture: true,
    isPerformanceFixture: true,
  },
  {
    id: 'perf-heavy-demo',
    name: 'Resource-Heavy Page (Fixture B)',
    description:
      'Controlled local page with oversized image bytes, large CSS/JS payloads, and multiple local subresource requests.',
    path: '/perf/heavy',
    expectedOutcome: 'passed',
    expectedFindingsSummary:
      'Accurate resource breakdown and evidence-supported optimization opportunities (not core defects).',
    isControlledFixture: true,
    isPerformanceFixture: true,
  },
  {
    id: 'perf-delayed-demo',
    name: 'Delayed Loading Page (Fixture C)',
    description:
      'Controlled local page with bounded server delay (~450ms) on an asset and document response.',
    path: '/perf/delayed',
    expectedOutcome: 'passed',
    expectedFindingsSummary:
      'Delay visible in TTFB/LCP and network waterfall timeline without fabricated unrelated defects.',
    isControlledFixture: true,
    isPerformanceFixture: true,
  },
  {
    id: 'perf-blocking-demo',
    name: 'Main-Thread Blocking Page (Fixture D)',
    description:
      'Controlled local page running a bounded synchronous JS long task (~220ms) during load.',
    path: '/perf/blocking',
    expectedOutcome: 'passed',
    expectedFindingsSummary:
      'Measurable long-task count/duration and lab TBT; INP remains explicitly not measured.',
    isControlledFixture: true,
    isPerformanceFixture: true,
  },
  {
    id: 'perf-cls-demo',
    name: 'Layout Instability Page (Fixture E)',
    description:
      'Controlled local page inserting an unsized banner post-render to trigger deterministic layout shifts.',
    path: '/perf/cls',
    expectedOutcome: 'passed',
    expectedFindingsSummary:
      'Measurable session-window CLS and affected element shift observations.',
    isControlledFixture: true,
    isPerformanceFixture: true,
  },
  {
    id: 'perf-mixed-demo',
    name: 'Mixed 5-Module Demo (Fixture F)',
    description:
      'Combines core diagnostic faults, accessibility violations, mobile overflow, Firefox-only JS fault, and performance inefficiencies.',
    path: '/perf/mixed',
    expectedOutcome: 'issues_found',
    expectedFindingsSummary:
      'All 5 modules report findings independently under a unified outcome without duplicate counting.',
    isControlledFixture: true,
    isAccessibilityFixture: true,
    isResponsiveFixture: true,
    isCrossBrowserFixture: true,
    isPerformanceFixture: true,
  },
  {
    id: 'perf-policy-blocked-demo',
    name: 'Scanner-Influenced Performance (Fixture H)',
    description:
      'Controlled local page issuing a blocked POST telemetry call to verify policy attribution and qualified provenance.',
    path: '/perf/policy-blocked',
    expectedOutcome: 'passed',
    expectedFindingsSummary:
      'Blocked POST attributed as scan limitation with qualified provenance, never a website perf defect.',
    isControlledFixture: true,
    isPerformanceFixture: true,
  },
] as const;

export const MultiPageFixtureIdSchema = z.enum([
  'multipage-demo',
  'a11y-multipage-demo',
  'responsive-multipage-demo',
  'heavy-multipage-demo',
  'xb-multipage-demo',
]);
export type MultiPageFixtureId = z.infer<typeof MultiPageFixtureIdSchema>;

export interface MultiPageFixtureTarget {
  id: MultiPageFixtureId;
  name: string;
  description: string;
  path: string;
  isControlledFixture: true;
  isAccessibilityFixture?: boolean;
  isResponsiveFixture?: boolean;
  isCrossBrowserFixture?: boolean;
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

export const RESPONSIVE_MULTI_PAGE_DEMO_TARGET: MultiPageFixtureTarget = {
  id: 'responsive-multipage-demo',
  name: 'Multi-Page Responsive Site (Fixture E)',
  description:
    'Bounded local multi-page fixture with a shared overflowing nav across 3 pages, unique per-page responsive issues, and a clean responsive subpage.',
  path: '/responsive/multipage/',
  isControlledFixture: true,
  isResponsiveFixture: true,
};

export const HEAVY_MULTI_PAGE_DEMO_TARGET: MultiPageFixtureTarget = {
  id: 'heavy-multipage-demo',
  name: 'Resource-Heavy Multi-Page Site (8 Pages)',
  description:
    'Controlled local 8-page website with shared CSS, JS, images, and local font assets (~55–65 subresources/render) plus a stretched-link card pattern, mobile overflow, 404 image, and missing alt defect.',
  path: '/heavy/',
  isControlledFixture: true,
  isAccessibilityFixture: true,
  isResponsiveFixture: true,
};

export const XB_MULTI_PAGE_DEMO_TARGET: MultiPageFixtureTarget = {
  id: 'xb-multipage-demo',
  name: 'Multi-Page Cross-Browser Site (Fixture F)',
  description:
    'Controlled 4-page fixture with a healthy homepage, recurring Firefox-only JS fault across 2 pages, page-specific WebKit HTTP 404 stylesheet, and native controls page.',
  path: '/xb/multipage/',
  isControlledFixture: true,
  isCrossBrowserFixture: true,
};

export function resolveMultiPageFixtureUrl(
  origin: string = DEFAULT_DEMO_SITE_ORIGIN,
  fixtureId: MultiPageFixtureId = 'multipage-demo',
): string {
  const normalizedOrigin = origin.endsWith('/') ? origin.slice(0, -1) : origin;
  const target =
    fixtureId === 'a11y-multipage-demo'
      ? A11Y_MULTI_PAGE_DEMO_TARGET
      : fixtureId === 'responsive-multipage-demo'
        ? RESPONSIVE_MULTI_PAGE_DEMO_TARGET
        : fixtureId === 'heavy-multipage-demo'
          ? HEAVY_MULTI_PAGE_DEMO_TARGET
          : fixtureId === 'xb-multipage-demo'
            ? XB_MULTI_PAGE_DEMO_TARGET
            : MULTI_PAGE_DEMO_TARGET;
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
