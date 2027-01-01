import { createHash } from 'node:crypto';
import type {
  FindingClassification,
  FindingSeverity,
  PerformanceOpportunityCategory,
  PerformanceOpportunityGroup,
  PerformanceOpportunityOccurrence,
  PerformancePageProfileCell,
  PerformanceProfileId,
  PerformanceRating,
} from '@sitelens/shared';
import type { RawLighthouseOpportunity } from './lighthouse-runner.js';

function mapAuditCategory(auditId: string, group: string): PerformanceOpportunityCategory {
  if (group === 'policy_limitation' || auditId.startsWith('policy-blocked:')) {
    return 'policy_limitation';
  }
  if (auditId.includes('image') || auditId === 'unsized-images') return 'images';
  if (
    auditId.includes('javascript') ||
    auditId === 'bootup-time' ||
    auditId === 'long-tasks' ||
    auditId === 'mainthread-work-breakdown'
  ) {
    return 'javascript';
  }
  if (auditId.includes('css')) return 'css';
  if (auditId.includes('font')) return 'fonts';
  if (
    auditId.includes('cache') ||
    auditId === 'total-byte-weight' ||
    auditId.includes('modern-http')
  ) {
    return 'delivery_caching';
  }
  if (auditId.includes('third-parties')) return 'third_party';
  if (auditId.includes('cls') || auditId.includes('layout-shift')) return 'layout_stability';
  if (
    auditId.includes('lcp') ||
    auditId.includes('document-latency') ||
    auditId.includes('render-blocking') ||
    auditId.includes('network-dependency')
  ) {
    return 'loading';
  }
  return 'other';
}

function guidanceForCategory(category: PerformanceOpportunityCategory): {
  why: string;
  investigate: string;
} {
  switch (category) {
    case 'images':
      return {
        why: 'Oversized or unoptimized images consume substantial network transfer and can delay Largest Contentful Paint.',
        investigate:
          'Serve appropriately sized modern image formats (WebP/AVIF) and set explicit width/height attributes.',
      };
    case 'javascript':
      return {
        why: 'Heavy or blocking JavaScript increases parsing/execution work on the main thread and contributes to higher TBT.',
        investigate:
          'Inspect script sizes, defer non-critical bundles, and profile long tasks in Chrome DevTools before removing code.',
      };
    case 'css':
      return {
        why: 'Large or render-blocking stylesheets delay First Contentful Paint.',
        investigate:
          'Minify CSS, inline critical styles where appropriate, and verify whether rules are actually unused across routes.',
      };
    case 'fonts':
      return {
        why: 'Unoptimized font loading can delay text visibility or trigger layout shifts.',
        investigate: 'Review font-display settings, subsetting, and total font file weights.',
      };
    case 'delivery_caching':
      return {
        why: 'Large payloads or missing cache lifetimes increase repeat download cost.',
        investigate:
          'Check HTTP compression (br/gzip), Cache-Control headers, and overall page transfer budgets.',
      };
    case 'third_party':
      return {
        why: 'Third-party scripts and assets add network and main-thread cost outside first-party control.',
        investigate:
          'Evaluate tradeoffs before altering required security, analytics, payment, or business integrations.',
      };
    case 'layout_stability':
      return {
        why: 'Unexpected layout shifts degrade reading comfort during initial page load.',
        investigate:
          'Reserve explicit dimensions for images, embeds, and dynamic banners inserted after first paint.',
      };
    case 'loading':
      return {
        why: 'Document latency or render-blocking chains delay when primary content first becomes visible.',
        investigate:
          'Review TTFB, redirects, compression, and critical-path CSS/JS blocking order.',
      };
    case 'policy_limitation':
      return {
        why: 'SiteLens intentionally blocked non-observational HTTP methods or restricted destinations; this is a scanner constraint, not a website defect.',
        investigate:
          'No optimization action is implied by this block. Verify normal behavior manually if this endpoint impacts real users.',
      };
    default:
      return {
        why: 'Measured laboratory evidence suggests room to investigate loading or rendering efficiency.',
        investigate:
          'Review supporting resource evidence and reproduce in DevTools before making production changes.',
      };
  }
}

function makeGroupId(key: string): string {
  return `perf_${createHash('sha256').update(key).digest('hex').slice(0, 16)}`;
}

/**
 * Generates deterministic evidence-supported lightweight observations directly from
 * measured browser timings (zero fabricated scores or unmeasured byte savings).
 */
export function extractLightweightObservations(
  cell: PerformancePageProfileCell,
): RawLighthouseOpportunity[] {
  if (cell.mode !== 'lightweight' || cell.executionStatus !== 'completed') return [];
  const out: RawLighthouseOpportunity[] = [];
  const metric = (id: string) => cell.metrics.find((m) => m.id === id)?.value ?? null;

  const ttfb = metric('ttfb');
  if (ttfb !== null && ttfb > 350) {
    out.push({
      auditId: 'lw-slow-document-response',
      title: 'Elevated document TTFB observed',
      description: `Measured guarded document TTFB was ${Math.round(ttfb)} ms (may include local guard proxy forwarding).`,
      group: 'loading',
      score: ttfb > 800 ? 0.3 : 0.6,
      displayValue: `${Math.round(ttfb)} ms`,
      savingsBytes: null,
      savingsMs: null,
      sampleResources: [cell.pageUrl],
      evidenceItems: [`TTFB ${Math.round(ttfb)} ms on ${cell.pageUrl}`],
      pageUrl: cell.pageUrl,
      profile: cell.profile,
    });
  }

  const ltCount = metric('long_task_count') ?? 0;
  const ltTotal = metric('long_task_duration') ?? 0;
  if (ltCount > 0) {
    out.push({
      auditId: 'lw-long-tasks',
      title: 'Main-thread long task(s) observed (>50ms)',
      description: `Observed ${ltCount} main-thread long task(s) totaling ${Math.round(ltTotal)} ms during initial page load.`,
      group: 'javascript',
      score: ltTotal > 200 ? 0.3 : 0.6,
      displayValue: `${ltCount} task(s) · ${Math.round(ltTotal)} ms`,
      savingsBytes: null,
      savingsMs: null,
      sampleResources: [],
      evidenceItems: [`${ltCount} long task(s), total ${Math.round(ltTotal)} ms`],
      pageUrl: cell.pageUrl,
      profile: cell.profile,
    });
  }

  const cls = metric('cls');
  if (cls !== null && cls > 0.1) {
    out.push({
      auditId: 'lw-layout-shifts',
      title: 'Notable layout shift observed during load',
      description: `Session-window CLS reached ${cls.toFixed(3)} during the initial page-load window.`,
      group: 'layout_stability',
      score: cls > 0.25 ? 0.2 : 0.6,
      displayValue: `CLS ${cls.toFixed(3)}`,
      savingsBytes: null,
      savingsMs: null,
      sampleResources: [],
      evidenceItems: cell.layoutShifts
        .slice(0, 4)
        .map((s) => `${s.targetSelector ?? 'element'} (+${s.value.toFixed(3)})`),
      pageUrl: cell.pageUrl,
      profile: cell.profile,
    });
  }

  const bigImages = cell.resources.filter(
    (r) => r.resourceType === 'image' && (r.transferSizeBytes ?? 0) >= 200 * 1024,
  );
  if (bigImages.length > 0) {
    out.push({
      auditId: 'lw-large-images',
      title: 'Large image transfer(s) observed',
      description: `${bigImages.length} image resource(s) transferred 200 KB or more. Large images are not automatically broken, but may offer compression or resizing opportunities.`,
      group: 'images',
      score: 0.6,
      displayValue: `${bigImages.length} image(s) ≥200 KB`,
      savingsBytes: null,
      savingsMs: null,
      sampleResources: bigImages.slice(0, 6).map((r) => r.url),
      evidenceItems: bigImages
        .slice(0, 5)
        .map((r) => `${r.url} · ${Math.round((r.transferSizeBytes ?? 0) / 1024)} KB`),
      pageUrl: cell.pageUrl,
      profile: cell.profile,
    });
  }

  const bigScripts = cell.resources.filter(
    (r) => r.resourceType === 'script' && (r.transferSizeBytes ?? 0) >= 150 * 1024,
  );
  if (bigScripts.length > 0) {
    out.push({
      auditId: 'lw-large-scripts',
      title: 'Large JavaScript transfer(s) observed',
      description: `${bigScripts.length} script resource(s) transferred 150 KB or more.`,
      group: 'javascript',
      score: 0.6,
      displayValue: `${bigScripts.length} script(s) ≥150 KB`,
      savingsBytes: null,
      savingsMs: null,
      sampleResources: bigScripts.slice(0, 6).map((r) => r.url),
      evidenceItems: bigScripts
        .slice(0, 5)
        .map((r) => `${r.url} · ${Math.round((r.transferSizeBytes ?? 0) / 1024)} KB`),
      pageUrl: cell.pageUrl,
      profile: cell.profile,
    });
  }

  const bigCss = cell.resources.filter(
    (r) => r.resourceType === 'stylesheet' && (r.transferSizeBytes ?? 0) >= 80 * 1024,
  );
  if (bigCss.length > 0) {
    out.push({
      auditId: 'lw-large-stylesheets',
      title: 'Large stylesheet transfer(s) observed',
      description: `${bigCss.length} stylesheet resource(s) transferred 80 KB or more.`,
      group: 'css',
      score: 0.6,
      displayValue: `${bigCss.length} stylesheet(s) ≥80 KB`,
      savingsBytes: null,
      savingsMs: null,
      sampleResources: bigCss.slice(0, 6).map((r) => r.url),
      evidenceItems: bigCss
        .slice(0, 5)
        .map((r) => `${r.url} · ${Math.round((r.transferSizeBytes ?? 0) / 1024)} KB`),
      pageUrl: cell.pageUrl,
      profile: cell.profile,
    });
  }

  const blocked = cell.resources.filter((r) => r.outcome === 'blocked');
  if (blocked.length > 0) {
    out.push({
      auditId: 'policy-blocked:observational',
      title: 'Blocked by inspection policy during lightweight measurement',
      description: `${blocked.length} request(s) were blocked by SiteLens observational/safety policy; affected measurements are marked policy-influenced.`,
      group: 'policy_limitation',
      score: null,
      displayValue: `${blocked.length} blocked`,
      savingsBytes: null,
      savingsMs: null,
      sampleResources: blocked.slice(0, 6).map((r) => r.url),
      evidenceItems: blocked
        .slice(0, 5)
        .map((r) => `${r.url} (${r.policyReasonCode ?? 'policy_blocked'})`),
      pageUrl: cell.pageUrl,
      profile: cell.profile,
    });
  }

  return out;
}

/**
 * Groups recurring performance opportunities and policy limitations across pages and profiles
 * without summing overlapping savings estimates across profiles.
 */
export function groupPerformanceOpportunities(
  rawList: readonly RawLighthouseOpportunity[],
  cells: readonly PerformancePageProfileCell[],
): PerformanceOpportunityGroup[] {
  const buckets = new Map<
    string,
    {
      auditId: string;
      category: PerformanceOpportunityCategory;
      title: string;
      description: string;
      scores: number[];
      pages: Set<string>;
      profiles: Set<PerformanceProfileId>;
      resources: Set<string>;
      maxBytes: number | null;
      maxMs: number | null;
      occurrences: PerformanceOpportunityOccurrence[];
      limitations: Set<string>;
    }
  >();

  for (const item of rawList) {
    const category = mapAuditCategory(item.auditId, item.group);
    // Group identical auditId + shared primary resource (when single shared asset) or auditId alone.
    const key =
      item.sampleResources.length === 1 && category !== 'policy_limitation'
        ? `${item.auditId}|${item.sampleResources[0]}`
        : item.auditId;

    let b = buckets.get(key);
    if (!b) {
      b = {
        auditId: item.auditId,
        category,
        title: item.title,
        description: item.description,
        scores: [],
        pages: new Set(),
        profiles: new Set(),
        resources: new Set(),
        maxBytes: null,
        maxMs: null,
        occurrences: [],
        limitations: new Set(),
      };
      buckets.set(key, b);
    }
    if (typeof item.score === 'number') b.scores.push(item.score);
    b.pages.add(item.pageUrl);
    b.profiles.add(item.profile);
    for (const r of item.sampleResources) b.resources.add(r);
    if (item.savingsBytes !== null) {
      b.maxBytes =
        b.maxBytes === null ? item.savingsBytes : Math.max(b.maxBytes, item.savingsBytes);
    }
    if (item.savingsMs !== null) {
      b.maxMs = b.maxMs === null ? item.savingsMs : Math.max(b.maxMs, item.savingsMs);
    }
    const mode =
      cells.find((c) => c.pageUrl === item.pageUrl && c.profile === item.profile)?.mode ??
      'detailed';
    b.occurrences.push({
      pageUrl: item.pageUrl,
      profile: item.profile,
      mode,
      displayValue: item.displayValue,
      estimatedSavingsBytes: item.savingsBytes,
      estimatedSavingsMs: item.savingsMs,
      evidenceItems: item.evidenceItems,
    });
  }

  const groups: PerformanceOpportunityGroup[] = [];
  for (const [key, b] of buckets) {
    const minScore = b.scores.length > 0 ? Math.min(...b.scores) : null;
    const isPolicy = b.category === 'policy_limitation';
    const isVerify =
      !isPolicy && (b.category === 'third_party' || b.auditId === 'lw-slow-document-response');

    let classification: FindingClassification;
    let severity: FindingSeverity;
    let rating: PerformanceRating;

    if (isPolicy) {
      classification = 'scan_limitation';
      severity = 'info';
      rating = 'scan_limitation';
    } else if (isVerify) {
      classification = 'potential_issue';
      severity = 'low';
      rating = 'needs_verification';
    } else {
      classification = 'informational';
      rating = minScore !== null && minScore < 0.5 ? 'opportunity' : 'opportunity';
      severity = minScore !== null && minScore < 0.5 ? 'medium' : 'low';
    }

    const guidance = guidanceForCategory(b.category);
    const lims = [...b.limitations];
    if (b.pages.size > 1 || b.profiles.size > 1) {
      lims.push(
        'Showing maximum single-observation estimated savings (never summed across pages or profiles).',
      );
    }

    groups.push({
      groupId: makeGroupId(key),
      auditId: b.auditId,
      category: b.category,
      classification,
      severity,
      rating,
      title: b.title,
      description: b.description,
      whyItMayMatter: guidance.why,
      suggestedInvestigation: guidance.investigate,
      affectedPages: [...b.pages].sort(),
      affectedProfiles: [...b.profiles].sort(),
      occurrenceCount: b.occurrences.length,
      maxEstimatedSavingsBytes: b.maxBytes,
      maxEstimatedSavingsMs: b.maxMs,
      sampleResources: [...b.resources].slice(0, 8),
      correlatedCoreHint: isPolicy
        ? 'Correlate with Core Diagnostics Scan Limitations to avoid duplicate counts.'
        : null,
      manualVerificationNeeded: isVerify,
      limitations: lims,
      occurrences: b.occurrences,
    });
  }

  return groups.sort((a, b) => {
    const rank = (g: PerformanceOpportunityGroup) =>
      g.classification === 'scan_limitation'
        ? 3
        : g.severity === 'high'
          ? 0
          : g.severity === 'medium'
            ? 1
            : 2;
    const d = rank(a) - rank(b);
    if (d !== 0) return d;
    return b.occurrenceCount - a.occurrenceCount;
  });
}
