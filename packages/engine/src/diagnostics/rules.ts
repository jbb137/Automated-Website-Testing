import { isSameAuthorizedScope, redactSensitiveUrl, type FrameContext } from '@sitelens/shared';

export const FETCH_FAILURE_PATTERN =
  /failed to fetch|networkerror|load failed|err_blocked_by_client/i;

/**
 * Generalizable browser privacy, storage-access, sandbox, and permission-denial patterns.
 * Handles camelCase API names (e.g. `requestStorageAccess: Permission denied.`) without relying
 * on vendor-specific domain blacklists.
 */
export const STORAGE_PERMISSION_PATTERN =
  /requeststorageaccess|storage\s*access(?:\s*api)?[\s:_-]*(?:permission\s*denied|denied|not\s*allowed|blocked)|access\s+to\s+storage\s+is\s+not\s+allowed|securityerror[^\n]*(?:localstorage|sessionstorage|cookie|indexeddb|storage)|permissions?[\s-]policy\s+violation|feature[\s-]policy\s+violation|blocked\s+a\s+frame\s+with\s+origin[^\n]*from\s+accessing|failed\s+to\s+read\s+the\s+'(?:localstorage|sessionstorage|cookie)'\s+property|sandbox(?:ed)?\s+iframe|notallowederror[^\n]*(?:storage|permission|user\s+activation|user\s+gesture)|third[\s-]party\s+cookie[^\n]*(?:blocked|partitioned|denied)|storage\s+partitioning|cannot\s+set\s+cookie[^\n]*(?:third[\s-]party|partition)/i;

export const CHALLENGE_WIDGET_PATTERN =
  /recaptcha|hcaptcha|turnstile|challenge-platform|bot.?check/i;

export const UNDEFINED_IDENTIFIER_PATTERN =
  /(?:ReferenceError:\s*)?([A-Za-z_$][A-Za-z0-9_$]*)\s+is\s+not\s+defined\b/i;

export const INIT_DEPENDENCY_ERROR_PATTERN =
  /is\s+not\s+a\s+function|cannot\s+read\s+properties\s+of\s+(?:undefined|null)|cannot\s+read\s+property\b/i;

export const USER_ACTIVATION_PATTERN =
  /user\s+activation|user\s+gesture|requeststorageaccess|notallowederror/i;

export interface SourceContextInfo {
  sourceOrigin: string | null;
  sourceResource: string | null;
  frameContext: FrameContext;
  isThirdPartySource: boolean;
  sourceAttribution: 'explicit_location' | 'stack_frame' | 'frame_url' | 'page_fallback';
}

export function extractOriginSafe(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function isDifferentOriginFromPage(
  candidateUrl: string | null | undefined,
  pageUrl: string | null | undefined,
): boolean {
  if (!candidateUrl || !pageUrl) return false;
  try {
    const page = new URL(pageUrl);
    const candidate = new URL(candidateUrl);
    if (candidate.protocol !== 'http:' && candidate.protocol !== 'https:') return false;
    return !isSameAuthorizedScope(page.hostname, candidate.hostname);
  } catch {
    return false;
  }
}

export function extractStackScriptUrl(stackSnippet: string | null | undefined): string | null {
  if (!stackSnippet) return null;
  // Matches Chrome V8 stack frames such as `at foo (https://example.com/app.js:12:4)` or `at https://...`
  const match = /\(?(https?:\/\/[^\s):]+(?::\d+)?(?:\/[^\s):]*)?)(?::\d+:\d+)?\)?/i.exec(
    stackSnippet,
  );
  if (!match?.[1]) return null;
  return redactSensitiveUrl(match[1]);
}

export function deriveSourceContext(options: {
  explicitSourceUrl?: string | null;
  stackSnippet?: string | null;
  frameUrl?: string | null;
  isMainFrame?: boolean;
  pageUrl: string;
}): SourceContextInfo {
  const stackUrl = extractStackScriptUrl(options.stackSnippet);
  let chosenUrl: string | null;
  let sourceAttribution: SourceContextInfo['sourceAttribution'];

  if (options.explicitSourceUrl) {
    chosenUrl = redactSensitiveUrl(options.explicitSourceUrl);
    sourceAttribution = 'explicit_location';
  } else if (stackUrl) {
    chosenUrl = stackUrl;
    sourceAttribution = 'stack_frame';
  } else if (options.frameUrl && options.frameUrl !== options.pageUrl) {
    chosenUrl = redactSensitiveUrl(options.frameUrl);
    sourceAttribution = 'frame_url';
  } else {
    chosenUrl = redactSensitiveUrl(options.pageUrl);
    sourceAttribution = 'page_fallback';
  }

  const sourceOrigin = extractOriginSafe(chosenUrl);
  const thirdPartyFromSource = isDifferentOriginFromPage(chosenUrl, options.pageUrl);
  const thirdPartyFromFrame = isDifferentOriginFromPage(options.frameUrl, options.pageUrl);
  const isThirdPartySource = thirdPartyFromSource || thirdPartyFromFrame;

  let frameContext: FrameContext;
  if (options.isMainFrame === true && !isThirdPartySource) {
    frameContext = 'main';
  } else if (options.isMainFrame === false) {
    frameContext = thirdPartyFromFrame ? 'iframe_third_party' : 'iframe_same_origin';
  } else if (thirdPartyFromFrame) {
    frameContext = 'iframe_third_party';
  } else if (sourceAttribution === 'page_fallback') {
    frameContext = 'main';
  } else {
    frameContext = isThirdPartySource ? 'iframe_third_party' : 'main';
  }

  return {
    sourceOrigin,
    sourceResource: chosenUrl,
    frameContext,
    isThirdPartySource,
    sourceAttribution,
  };
}

export function extractUndefinedIdentifier(text: string): string | null {
  const match = UNDEFINED_IDENTIFIER_PATTERN.exec(text);
  return match?.[1] ?? null;
}

export function isStorageOrPermissionMessage(text: string): boolean {
  return STORAGE_PERMISSION_PATTERN.test(text);
}

export function isChallengeWidgetMessageOrUrl(
  text: string,
  url: string | null | undefined,
): boolean {
  return CHALLENGE_WIDGET_PATTERN.test(`${text} ${url ?? ''}`);
}
