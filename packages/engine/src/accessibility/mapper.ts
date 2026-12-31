import { createHash } from 'node:crypto';
import type { CheckResult, ImpactValue, NodeResult, Result as AxeResult } from 'axe-core';
import {
  ACCESSIBILITY_MAX_HTML_EXCERPT_LENGTH,
  redactSensitiveUrl,
  sanitizeEvidenceText,
  type AccessibilityBucket,
  type AccessibilityContrastData,
  type AccessibilityElementOccurrence,
  type AxeImpact,
  type FindingClassification,
  type FindingSeverity,
} from '@sitelens/shared';

export interface RuleGuidanceTemplate {
  whyItMayMatter: string;
  remediation: string;
  exampleHtml: string | null;
}

const RULE_GUIDANCE: Readonly<Record<string, RuleGuidanceTemplate>> = {
  'image-alt': {
    whyItMayMatter:
      'Screen reader users rely on alternative text to understand informative images. Without it, assistive technology may read the raw filename or skip meaning.',
    remediation:
      'Provide concise, meaningful alt text for informative images, or use alt="" for purely decorative images. Manually verify that descriptions match image intent.',
    exampleHtml:
      '<img src="chart.png" alt="Quarterly revenue trend" />\n<!-- Decorative -->\n<img src="divider.svg" alt="" />',
  },
  'color-contrast': {
    whyItMayMatter:
      'Low contrast between text and its background can make content difficult or impossible to read for visitors with low vision or color-vision differences.',
    remediation:
      'Adjust foreground or background colors to meet WCAG AA contrast ratios (at least 4.5:1 for normal text, 3:1 for large text). Manually verify gradients or overlapping layers.',
    exampleHtml: '<p style="color: #1e293b; background: #ffffff;">Readable text</p>',
  },
  label: {
    whyItMayMatter:
      'Form controls without associated labels prevent assistive technology users from knowing what information is requested.',
    remediation:
      'Associate each input with a visible <label for="..."> element matching the control id (or an appropriate accessible name) and verify its announced name.',
    exampleHtml:
      '<label for="email">Email address</label>\n<input id="email" type="email" name="email" />',
  },
  'select-name': {
    whyItMayMatter:
      'Select dropdowns without accessible names cannot be reliably identified by screen reader or voice-control users.',
    remediation: 'Associate a <label for="..."> element or aria-label with the <select> control.',
    exampleHtml:
      '<label for="country">Country</label>\n<select id="country"><option>Canada</option></select>',
  },
  'button-name': {
    whyItMayMatter:
      'Unnamed buttons (such as icon-only buttons) leave keyboard and screen reader users unable to determine what action the button performs.',
    remediation:
      'Add visible button text, an aria-label describing the action, or an aria-labelledby reference. Verify the announced button label.',
    exampleHtml: '<button type="button" aria-label="Close dialog">×</button>',
  },
  'link-name': {
    whyItMayMatter:
      'Links without discernible text make destination navigation unclear for assistive technology users.',
    remediation:
      'Provide descriptive link text (or alt text on a linked image) indicating where the link leads.',
    exampleHtml: '<a href="/pricing">View pricing plans</a>',
  },
  'html-has-lang': {
    whyItMayMatter:
      'Without a valid document language attribute, screen readers may announce text with the wrong pronunciation rules.',
    remediation: 'Add a valid BCP 47 lang attribute to the root <html> element.',
    exampleHtml: '<html lang="en">',
  },
  'html-lang-valid': {
    whyItMayMatter:
      'An invalid lang attribute value can prevent screen readers from selecting the correct speech profile.',
    remediation:
      'Replace the lang value on <html> with a valid BCP 47 language tag (e.g., "en", "fr", "es-MX").',
    exampleHtml: '<html lang="en">',
  },
  'document-title': {
    whyItMayMatter:
      'A descriptive <title> helps users identify the page across browser tabs, bookmarks, and screen reader announcements.',
    remediation:
      'Provide a concise, unique <title> element inside <head> describing the page topic.',
    exampleHtml: '<title>Contact Us — Example Site</title>',
  },
  'aria-valid-attr': {
    whyItMayMatter:
      'Misspelled or unsupported ARIA attributes are ignored by assistive technologies, leaving intended semantics broken.',
    remediation:
      'Check attribute spelling against the WAI-ARIA specification and remove unsupported attributes.',
    exampleHtml: '<button type="button" aria-expanded="false">Menu</button>',
  },
  'aria-valid-attr-value': {
    whyItMayMatter:
      'Invalid ARIA attribute values prevent assistive technologies from announcing accurate states or relationships.',
    remediation: 'Set each ARIA attribute to a permitted token, boolean, or valid ID reference.',
    exampleHtml: '<div role="alert" aria-live="assertive">Saved</div>',
  },
  'aria-required-attr': {
    whyItMayMatter:
      'ARIA roles missing required state/property attributes do not expose complete semantics to assistive technology.',
    remediation:
      'Supply every required attribute for the declared role (or prefer native HTML controls).',
    exampleHtml: '<div role="checkbox" aria-checked="false" tabindex="0">Accept</div>',
  },
  'aria-roles': {
    whyItMayMatter:
      'Invalid role values prevent browsers and screen readers from recognizing the purpose of a component.',
    remediation:
      'Use a valid WAI-ARIA role value or replace the custom element with native semantic HTML.',
    exampleHtml: '<nav aria-label="Main navigation">...</nav>',
  },
  'heading-order': {
    whyItMayMatter:
      'Skipped heading levels can make document outlines harder to scan for keyboard and screen reader users.',
    remediation:
      'Structure headings sequentially (h1 → h2 → h3) without skipping levels for visual sizing.',
    exampleHtml: '<h1>Page Title</h1>\n<h2>Section Heading</h2>',
  },
  'landmark-one-main': {
    whyItMayMatter:
      'A single primary <main> landmark helps assistive technology users jump directly to primary page content.',
    remediation:
      'Wrap the primary content area in one <main> element (avoid multiple unlabelled main landmarks).',
    exampleHtml: '<main><h1>Welcome</h1></main>',
  },
  'target-size': {
    whyItMayMatter:
      'Small interactive targets can be difficult to activate reliably for users with limited dexterity or touch devices.',
    remediation:
      'Increase clickable control size or spacing to meet WCAG 2.2 AA target-size criteria (at least 24×24 CSS px unless an exception applies).',
    exampleHtml: '<button style="min-width: 24px; min-height: 24px;">+</button>',
  },
};

export function mapAxeImpactToSeverity(impact: ImpactValue | undefined): {
  axeImpact: AxeImpact;
  mappedSeverity: FindingSeverity;
  impactUnrated: boolean;
} {
  if (impact === 'critical') {
    return { axeImpact: 'critical', mappedSeverity: 'critical', impactUnrated: false };
  }
  if (impact === 'serious') {
    return { axeImpact: 'serious', mappedSeverity: 'high', impactUnrated: false };
  }
  if (impact === 'moderate') {
    return { axeImpact: 'moderate', mappedSeverity: 'medium', impactUnrated: false };
  }
  if (impact === 'minor') {
    return { axeImpact: 'minor', mappedSeverity: 'low', impactUnrated: false };
  }
  return { axeImpact: null, mappedSeverity: 'info', impactUnrated: true };
}

export function extractWcagMetadata(tags: readonly string[]): {
  hasWcagTag: boolean;
  isBestPracticeOnly: boolean;
  wcagCriteria: string[];
  wcagLevel: 'A' | 'AA' | 'AAA' | null;
} {
  const wcagCriteria: string[] = [];
  let hasWcagTag = false;
  let wcagLevel: 'A' | 'AA' | 'AAA' | null = null;

  for (const tag of tags) {
    if (/^wcag\d*(?:aaa)$/.test(tag)) {
      hasWcagTag = true;
      wcagLevel = wcagLevel ?? 'AAA';
    } else if (/^wcag\d*(?:aa)$/.test(tag)) {
      hasWcagTag = true;
      wcagLevel = 'AA';
    } else if (/^wcag\d*(?:a)$/.test(tag)) {
      hasWcagTag = true;
      if (wcagLevel !== 'AA') wcagLevel = 'A';
    } else {
      const criterionMatch = /^wcag(\d)(\d)(\d+)$/.exec(tag);
      if (criterionMatch) {
        hasWcagTag = true;
        wcagCriteria.push(`${criterionMatch[1]}.${criterionMatch[2]}.${criterionMatch[3]}`);
      }
    }
  }

  return {
    hasWcagTag,
    isBestPracticeOnly: !hasWcagTag && tags.includes('best-practice'),
    wcagCriteria: Array.from(new Set(wcagCriteria)).sort(),
    wcagLevel,
  };
}

/**
 * Redacts input values, token-like attribute values, and sensitive text from captured HTML excerpts
 * while capping length so untrusted DOM snippets stay safe and compact.
 */
export function sanitizeHtmlExcerpt(rawHtml: string): string {
  const strippedValues = rawHtml
    .replace(
      /\b(value|data-token|data-csrf|data-auth|data-api-key|data-secret|nonce)=("[^"]*"|'[^']*')/gi,
      '$1="[REDACTED]"',
    )
    .replace(/\b(href|src)=("(?:[^"]*)"|'(?:[^']*)')/gi, (_match, attr: string, quoted: string) => {
      const quote = quoted[0] ?? '"';
      const inner = quoted.slice(1, -1);
      return `${attr}=${quote}${redactSensitiveUrl(inner)}${quote}`;
    });
  const sanitized = sanitizeEvidenceText(strippedValues).replace(/\s+/g, ' ').trim();
  if (sanitized.length <= ACCESSIBILITY_MAX_HTML_EXCERPT_LENGTH) {
    return sanitized;
  }
  return `${sanitized.slice(0, ACCESSIBILITY_MAX_HTML_EXCERPT_LENGTH - 3)}...`;
}

export function normalizeSelectorForSubgroup(rawSelector: string): string {
  return rawSelector
    .replace(/:nth-(?:of-type|child)\(\d+\)/gi, '')
    .replace(/#[A-Za-z0-9_-]*[0-9a-f]{8,}[A-Za-z0-9_-]*/gi, '#<id>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

function formatTarget(target: NodeResult['target']): {
  selector: string;
  targetPath: string;
  shadowDom: boolean;
} {
  const flatParts: string[] = [];
  let shadowDom = false;
  for (const part of target) {
    if (Array.isArray(part)) {
      shadowDom = true;
      flatParts.push(part.join(' >>> '));
    } else if (typeof part === 'string') {
      flatParts.push(part);
    } else {
      flatParts.push(String(part));
    }
  }
  const targetPath = flatParts.join(' | ').slice(0, 300) || 'document';
  const selector = (flatParts[flatParts.length - 1] ?? 'document').slice(0, 300);
  return { selector, targetPath, shadowDom };
}

function extractContrastData(checks: readonly CheckResult[]): AccessibilityContrastData | null {
  for (const check of checks) {
    const data = check.data as Record<string, unknown> | undefined;
    if (!data || typeof data !== 'object') continue;
    if (
      'contrastRatio' in data ||
      'fgColor' in data ||
      'bgColor' in data ||
      'expectedContrastRatio' in data
    ) {
      return {
        fgColor: typeof data.fgColor === 'string' ? data.fgColor : null,
        bgColor: typeof data.bgColor === 'string' ? data.bgColor : null,
        contrastRatio:
          typeof data.contrastRatio === 'number' && Number.isFinite(data.contrastRatio)
            ? Number(data.contrastRatio.toFixed(2))
            : null,
        expectedContrastRatio:
          typeof data.expectedContrastRatio === 'string' ? data.expectedContrastRatio : null,
        fontSize: typeof data.fontSize === 'string' ? data.fontSize : null,
        fontWeight: typeof data.fontWeight === 'string' ? data.fontWeight : null,
      };
    }
  }
  return null;
}

function collectCheckDetails(node: NodeResult): string[] {
  const messages: string[] = [];
  for (const check of [...node.any, ...node.all, ...node.none]) {
    if (check.message) {
      messages.push(sanitizeEvidenceText(check.message).slice(0, 240));
    }
  }
  return messages.slice(0, 8);
}

export interface MappedRuleFinding {
  ruleId: string;
  bucket: AccessibilityBucket;
  fingerprint: string;
  title: string;
  description: string;
  axeImpact: AxeImpact;
  mappedSeverity: FindingSeverity;
  impactUnrated: boolean;
  classification: FindingClassification;
  confidence: 'directly_observed' | 'requires_manual_verification';
  tags: string[];
  wcagCriteria: string[];
  wcagLevel: 'A' | 'AA' | 'AAA' | null;
  helpUrl: string | null;
  whyItMayMatter: string;
  remediation: string;
  exampleHtml: string | null;
  manualVerificationNeeded: boolean;
  elements: AccessibilityElementOccurrence[];
}

export function buildAccessibilityRuleFingerprint(
  ruleId: string,
  bucket: AccessibilityBucket,
  axeImpact: AxeImpact,
): string {
  return createHash('sha256')
    .update(['a11y', ruleId, bucket, axeImpact ?? 'unrated'].join('||'))
    .digest('hex')
    .slice(0, 16);
}

export interface FrameIdentityMeta {
  frameUrl?: string | null;
  frameSelector?: string | null;
  frameIndex?: number | null;
  frameTitle?: string | null;
}

export function mapAxeRuleResult(
  rule: AxeResult,
  rawBucket: 'violation' | 'incomplete',
  pageUrl: string,
  frameContext: 'main' | 'iframe_same_origin',
  frameMeta?: FrameIdentityMeta,
): MappedRuleFinding {
  const redactedPage = redactSensitiveUrl(pageUrl);
  const wcag = extractWcagMetadata(rule.tags);
  const impact = mapAxeImpactToSeverity(rule.impact);

  let bucket: AccessibilityBucket;
  let classification: FindingClassification;
  let confidence: 'directly_observed' | 'requires_manual_verification';
  let manualVerificationNeeded: boolean;

  if (rawBucket === 'incomplete') {
    bucket = 'incomplete';
    classification = 'potential_issue';
    confidence = 'requires_manual_verification';
    manualVerificationNeeded = true;
  } else if (wcag.isBestPracticeOnly) {
    bucket = 'best_practice';
    classification = 'informational';
    confidence = 'directly_observed';
    manualVerificationNeeded = false;
  } else {
    bucket = 'violation';
    classification = 'detected_issue';
    confidence = 'directly_observed';
    manualVerificationNeeded = false;
  }

  const guidance = RULE_GUIDANCE[rule.id] ?? {
    whyItMayMatter:
      bucket === 'incomplete'
        ? 'Automated checks could not determine compliance conclusively. Human review is required to assess actual visitor impact.'
        : bucket === 'best_practice'
          ? 'This recommendation reflects widely adopted accessibility best practices beyond strict WCAG pass/fail criteria.'
          : sanitizeEvidenceText(rule.description),
    remediation:
      bucket === 'incomplete'
        ? `Manually inspect the listed element(s) in a browser and with assistive technology to verify whether "${rule.help}" is satisfied.`
        : `${sanitizeEvidenceText(rule.help)}. Review the affected element(s) and rule documentation for conforming patterns.`,
    exampleHtml: null,
  };

  const frameSelector = frameMeta?.frameSelector ?? null;
  const frameIndex = frameMeta?.frameIndex ?? null;
  const frameTitle = frameMeta?.frameTitle
    ? sanitizeEvidenceText(frameMeta.frameTitle).slice(0, 120)
    : null;
  const frameUrl = frameMeta?.frameUrl ? redactSensitiveUrl(frameMeta.frameUrl) : null;
  const framePrefix =
    frameContext === 'iframe_same_origin'
      ? frameSelector
        ? `${frameSelector} -> `
        : frameIndex !== null
          ? `iframe[${frameIndex}] -> `
          : 'iframe -> '
      : '';

  const elements: AccessibilityElementOccurrence[] = rule.nodes.map((node) => {
    const formatted = formatTarget(node.target);
    const checks = [...node.any, ...node.all, ...node.none];
    return {
      pageUrl: redactedPage,
      selector: formatted.selector,
      targetPath: `${framePrefix}${formatted.targetPath}`.slice(0, 320),
      htmlExcerpt: sanitizeHtmlExcerpt(node.html ?? ''),
      failureSummary: sanitizeEvidenceText(node.failureSummary ?? '').slice(0, 400),
      checkDetails: collectCheckDetails(node),
      frameContext,
      frameUrl,
      frameSelector,
      frameIndex,
      frameTitle,
      shadowDom: formatted.shadowDom,
      boundingBox: null,
      elementArtifactId: null,
      elementScreenshotUrl: null,
      contrastData: extractContrastData(checks),
    };
  });

  return {
    ruleId: rule.id,
    bucket,
    fingerprint: buildAccessibilityRuleFingerprint(rule.id, bucket, impact.axeImpact),
    title: sanitizeEvidenceText(rule.help),
    description: sanitizeEvidenceText(rule.description),
    axeImpact: impact.axeImpact,
    mappedSeverity: impact.mappedSeverity,
    impactUnrated: impact.impactUnrated,
    classification,
    confidence,
    tags: [...rule.tags],
    wcagCriteria: wcag.wcagCriteria,
    wcagLevel: wcag.wcagLevel,
    helpUrl: rule.helpUrl ? rule.helpUrl : null,
    whyItMayMatter: guidance.whyItMayMatter,
    remediation: guidance.remediation,
    exampleHtml: guidance.exampleHtml,
    manualVerificationNeeded,
    elements,
  };
}
