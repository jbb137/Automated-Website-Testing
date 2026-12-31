import { createHash } from 'node:crypto';
import type { Page } from 'playwright';
import {
  RESPONSIVE_MAX_HTML_EXCERPT_LENGTH,
  RESPONSIVE_MAX_INSPECTED_NODES,
  RESPONSIVE_MAX_OVERLAP_PAIRS,
  RESPONSIVE_OVERFLOW_TOLERANCE_PX,
  redactSensitiveUrl,
  sanitizeEvidenceText,
  type FindingClassification,
  type FindingSeverity,
  type RelatedResponsiveObservation,
  type ResponsiveBoundingBox,
  type ResponsiveCheckId,
  type ResponsiveGeometrySnapshot,
  type ResponsiveOccurrence,
  type ResponsiveOverlayBox,
  type ResponsiveProfileSpec,
} from '@sitelens/shared';
import { sanitizeHtmlExcerpt } from '../accessibility/mapper.js';

export interface RawResponsiveObservation {
  checkId: ResponsiveCheckId;
  classification: FindingClassification;
  severity: FindingSeverity;
  confidence: 'directly_observed' | 'supported_by_correlation' | 'requires_manual_verification';
  title: string;
  description: string;
  potentialImpact: string;
  suggestedInvestigation: string;
  manualVerificationNeeded: boolean;
  selector: string;
  secondarySelector: string | null;
  htmlExcerpt: string;
  boundingBox: ResponsiveBoundingBox | null;
  containerBox: ResponsiveBoundingBox | null;
  measuredOverflowPx: number | null;
  cssProperties: Record<string, string>;
  observation: string;
  overlayKind: ResponsiveOverlayBox['kind'] | null;
  relatedObservations: RelatedResponsiveObservation[];
  noiseCategory: string | null;
}

export interface ResponsivePageCheckResult {
  geometry: ResponsiveGeometrySnapshot;
  observations: RawResponsiveObservation[];
  overlayBoxes: ResponsiveOverlayBox[];
  inspectedNodeCount: number;
  nodeCapReached: boolean;
  overlapPairCapReached: boolean;
  limitations: string[];
}

interface RawBrowserPayload {
  geometry: ResponsiveGeometrySnapshot;
  observations: Array<{
    checkId: ResponsiveCheckId;
    classification: FindingClassification;
    severity: FindingSeverity;
    confidence: 'directly_observed' | 'supported_by_correlation' | 'requires_manual_verification';
    title: string;
    description: string;
    potentialImpact: string;
    suggestedInvestigation: string;
    manualVerificationNeeded: boolean;
    selector: string;
    secondarySelector: string | null;
    html: string;
    boundingBox: ResponsiveBoundingBox | null;
    containerBox: ResponsiveBoundingBox | null;
    measuredOverflowPx: number | null;
    cssProperties: Record<string, string>;
    observation: string;
    overlayKind: ResponsiveOverlayBox['kind'] | null;
    relatedObservations?: RelatedResponsiveObservation[];
    noiseCategory?: string | null;
  }>;
  inspectedNodeCount: number;
  nodeCapReached: boolean;
  overlapPairCapReached: boolean;
  compositePatternsSkipped: number;
}

export async function collectResponsivePageAnalysis(
  page: Page,
  profile: ResponsiveProfileSpec,
  options: {
    tolerancePx?: number;
    maxNodes?: number;
    maxOverlapPairs?: number;
  } = {},
): Promise<ResponsivePageCheckResult> {
  const tolerancePx = options.tolerancePx ?? RESPONSIVE_OVERFLOW_TOLERANCE_PX;
  const maxNodes = options.maxNodes ?? RESPONSIVE_MAX_INSPECTED_NODES;
  const maxOverlapPairs = options.maxOverlapPairs ?? RESPONSIVE_MAX_OVERLAP_PAIRS;
  const isMobileLike = profile.isMobile || profile.width <= 768;

  const raw = (await page.evaluate(
    `(() => {
      const TOLERANCE = ${tolerancePx};
      const MAX_NODES = ${maxNodes};
      const MAX_OVERLAP_PAIRS = ${maxOverlapPairs};
      const IS_MOBILE_LIKE = ${isMobileLike ? 'true' : 'false'};
      const PROFILE_W = ${profile.width};

      const round = (n) => Math.round(n * 100) / 100;
      const boxOf = (r) => ({
        x: round(r.x),
        y: round(r.y),
        width: round(Math.max(0, r.width)),
        height: round(Math.max(0, r.height)),
      });

      const makeSelector = (el) => {
        if (!el || !(el instanceof Element)) return 'document';
        if (el.id) return '#' + el.id;
        const parts = [];
        let cur = el;
        let depth = 0;
        while (cur && cur.nodeType === 1 && cur !== document.documentElement && depth < 4) {
          let part = cur.tagName.toLowerCase();
          if (cur.id) {
            parts.unshift('#' + cur.id);
            break;
          }
          const cls = typeof cur.className === 'string'
            ? cur.className.trim().split(/\\s+/).filter((c) => c && !c.includes(':')).slice(0, 2)
            : [];
          if (cls.length > 0) part += '.' + cls.join('.');
          const parent = cur.parentElement;
          if (parent && cls.length === 0) {
            const siblings = Array.from(parent.children).filter((s) => s.tagName === cur.tagName);
            if (siblings.length > 1) {
              part += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
            }
          }
          parts.unshift(part);
          cur = parent;
          depth += 1;
        }
        return parts.join(' > ').slice(0, 260) || el.tagName.toLowerCase();
      };

      const isHidden = (el, style) => {
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return true;
        if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
        return false;
      };

      const hasScrollableAncestorX = (el) => {
        let p = el.parentElement;
        while (p && p !== document.body && p !== document.documentElement) {
          const ps = window.getComputedStyle(p);
          if (ps.overflowX === 'auto' || ps.overflowX === 'scroll') {
            return true;
          }
          p = p.parentElement;
        }
        return false;
      };

      const hasClippedHiddenAncestor = (el) => {
        let p = el.parentElement;
        while (p && p !== document.body && p !== document.documentElement) {
          const ps = window.getComputedStyle(p);
          if (ps.overflowX === 'hidden' || ps.overflowX === 'clip') {
            const pr = p.getBoundingClientRect();
            const r = el.getBoundingClientRect();
            if (r.right <= pr.left + 1 || r.left >= pr.right - 1) return true;
          }
          p = p.parentElement;
        }
        return false;
      };

      const isOverlayRole = (el) => {
        let cur = el;
        while (cur && cur !== document.body) {
          const role = (cur.getAttribute('role') || '').toLowerCase();
          const cls = typeof cur.className === 'string' ? cur.className.toLowerCase() : '';
          const style = window.getComputedStyle(cur);
          if (
            role === 'dialog' ||
            role === 'alertdialog' ||
            role === 'tooltip' ||
            role === 'menu' ||
            role === 'listbox' ||
            cur.getAttribute('aria-modal') === 'true' ||
            style.position === 'fixed' ||
            style.position === 'sticky' ||
            cls.includes('modal') ||
            cls.includes('backdrop') ||
            cls.includes('cookie') ||
            cls.includes('consent') ||
            cls.includes('tooltip') ||
            cls.includes('dropdown') ||
            cls.includes('popover') ||
            cls.includes('banner') ||
            cls.includes('overlay')
          ) {
            return true;
          }
          cur = cur.parentElement;
        }
        return false;
      };

      const docEl = document.documentElement;
      const body = document.body;
      const vpW = window.innerWidth;
      const vpH = window.innerHeight;
      const visVpW = window.visualViewport ? round(window.visualViewport.width) : null;
      const docScrollW = docEl ? docEl.scrollWidth : vpW;
      const docScrollH = docEl ? docEl.scrollHeight : vpH;
      const bodyScrollW = body ? body.scrollWidth : vpW;
      const dir = (window.getComputedStyle(docEl).direction || docEl.dir || 'ltr').toLowerCase() === 'rtl' ? 'rtl' : 'ltr';
      const maxDocW = Math.max(docScrollW, bodyScrollW);
      const metaEl = document.querySelector('meta[name="viewport"]');
      const metaContent = metaEl ? (metaEl.getAttribute('content') || '').trim() : null;
      let metaStatus = 'missing';
      if (metaContent !== null) {
        const lower = metaContent.toLowerCase();
        const widthMatch = /width\\s*=\\s*([0-9]+)/.exec(lower);
        const disablesZoom = /user-scalable\\s*=\\s*(no|0)/.test(lower) || /maximum-scale\\s*=\\s*1(\\.0+)?(\\s|,|$)/.test(lower);
        if (widthMatch && Number(widthMatch[1]) > 0) {
          metaStatus = 'fixed_width';
        } else if (disablesZoom) {
          metaStatus = 'disables_zoom';
        } else if (lower.includes('width=device-width')) {
          metaStatus = 'present_responsive';
        } else {
          metaStatus = 'other';
        }
      }
      // On Chromium with isMobile:true + responsive viewport meta, Chromium auto-expands window.innerWidth
      // to match overflowing content while profile.width / visualViewport.width stays at the real device width.
      const effectiveVpW =
        IS_MOBILE_LIKE && metaStatus === 'present_responsive'
          ? Math.min(vpW, PROFILE_W, visVpW && visVpW > 0 ? visVpW : PROFILE_W)
          : vpW;
      const rawOverflowX = Math.max(0, maxDocW - effectiveVpW);
      const overflowXpx = rawOverflowX > TOLERANCE ? round(rawOverflowX) : 0;

      const geometry = {
        viewportWidth: round(effectiveVpW),
        viewportHeight: vpH,
        visualViewportWidth: visVpW,
        documentScrollWidth: round(docScrollW),
        documentScrollHeight: round(docScrollH),
        bodyScrollWidth: round(bodyScrollW),
        overflowXpx,
        direction: dir,
        metaViewportContent: metaContent,
        metaViewportStatus: metaStatus,
      };

      const observations = [];
      const seenOverflowSelectors = new Set();
      const allElements = body ? Array.from(body.querySelectorAll('*')) : [];
      const nodeCapReached = allElements.length > MAX_NODES;
      const inspected = nodeCapReached ? allElements.slice(0, MAX_NODES) : allElements;
      const leafCandidates = [];
      const overflowCulprits = [];
      const clippedReported = new Set();
      const fixedReported = new Set();

      for (const el of inspected) {
        if (!(el instanceof HTMLElement || el instanceof SVGElement)) continue;
        const tag = el.tagName.toLowerCase();
        if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'meta' || tag === 'link') continue;
        const style = window.getComputedStyle(el);
        if (isHidden(el, style)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) continue;

        const isScrollableX = style.overflowX === 'auto' || style.overflowX === 'scroll';
        const isClippedSelf = style.overflowX === 'hidden' || style.overflowX === 'clip';
        const insideScrollX = hasScrollableAncestorX(el);
        const insideClipped = hasClippedHiddenAncestor(el);
        const scrollRightOverflow =
          el instanceof HTMLElement && !isClippedSelf && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + TOLERANCE
            ? rect.left + el.scrollWidth - effectiveVpW
            : -Infinity;
        const outsideRight = Math.max(rect.right - effectiveVpW, scrollRightOverflow);
        const outsideLeft = -rect.left;
        const overflowAmt = dir === 'rtl' ? Math.max(outsideLeft, outsideRight) : outsideRight;

        // Track fixed-position out-of-bounds controls explicitly.
        if (
          style.position === 'fixed' &&
          overflowAmt > TOLERANCE &&
          (tag === 'button' || tag === 'a' || tag === 'input' || el.matches('nav,header,[role="button"]')) &&
          !insideClipped
        ) {
          const sel = makeSelector(el);
          if (!fixedReported.has(sel)) {
            fixedReported.add(sel);
            observations.push({
              checkId: 'fixed_control_overflow',
              classification: 'detected_issue',
              severity: effectiveVpW <= 430 ? 'high' : 'medium',
              confidence: 'directly_observed',
              title: 'Fixed-position element extends outside viewport',
              description: 'A fixed-position control or bar extends ' + round(overflowAmt) + 'px beyond the ' + round(effectiveVpW) + 'px viewport.',
              potentialImpact: 'Controls positioned past the viewport edge may be unreachable without zooming or scrolling.',
              suggestedInvestigation: 'Review fixed positioning offsets (left/right/width) and add responsive constraints or wrapping.',
              manualVerificationNeeded: false,
              selector: sel,
              secondarySelector: null,
              html: el.outerHTML.slice(0, 450),
              boundingBox: boxOf(rect),
              containerBox: { x: 0, y: 0, width: round(effectiveVpW), height: vpH },
              measuredOverflowPx: round(overflowAmt),
              cssProperties: { position: style.position, width: style.width, right: style.right, left: style.left },
              observation: sel + ' extends ' + round(overflowAmt) + 'px beyond the ' + round(effectiveVpW) + 'px viewport.',
              overlayKind: 'fixed_control',
            });
          }
        }

        // Collect oversized elements extending beyond the viewport outside scrollable/clipped containers.
        if (
          !isScrollableX &&
          !isClippedSelf &&
          !insideScrollX &&
          !insideClipped &&
          overflowAmt > TOLERANCE &&
          style.position !== 'fixed' &&
          tag !== 'html' &&
          tag !== 'body'
        ) {
          // Prefer deepest meaningful culprit or media element so container+child are not blindly double counted.
          const hasWiderChild = Array.from(el.children).some((c) => {
            if (!(c instanceof Element)) return false;
            const cr = c.getBoundingClientRect();
            const cs = window.getComputedStyle(c);
            if (isHidden(c, cs)) return false;
            const cClippedSelf = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
            const cScrollOverflow =
              c instanceof HTMLElement && !cClippedSelf && c.clientWidth > 0 && c.scrollWidth > c.clientWidth + TOLERANCE
                ? cr.left + c.scrollWidth - effectiveVpW
                : -Infinity;
            const cOutRight = Math.max(cr.right - effectiveVpW, cScrollOverflow);
            const cOut = dir === 'rtl' ? Math.max(-cr.left, cOutRight) : cOutRight;
            return cOut > TOLERANCE && Math.abs(cOut - overflowAmt) <= 4;
          });
          if (!hasWiderChild && overflowXpx > 0) {
            const sel = makeSelector(el);
            if (!seenOverflowSelectors.has(sel)) {
              seenOverflowSelectors.add(sel);
              const text = (el.textContent || '').trim();
              const hasLongToken = text.split(/\\s+/).some((w) => w.length >= 28 && !w.includes('/'));
              overflowCulprits.push({
                el,
                sel,
                rect,
                overflowAmt: round(overflowAmt),
                tag,
                style,
                hasLongToken,
              });
            }
          }
        }

        // Unexpected horizontal/vertical clipping inside overflow:hidden|clip ancestors.
        if (
          (style.overflowX === 'hidden' || style.overflowX === 'clip') &&
          style.textOverflow !== 'ellipsis' &&
          el.clientWidth > 0 &&
          el.scrollWidth > el.clientWidth + TOLERANCE + 2
        ) {
          const textLen = (el.innerText || '').trim().length;
          const isEllipsisChild = el.children.length === 1 && window.getComputedStyle(el.children[0]).textOverflow === 'ellipsis';
          const isDrawer = rect.width <= 10 || rect.right <= 1 || rect.left >= vpW - 1;
          if (textLen > 0 && !isEllipsisChild && !isDrawer) {
            const sel = makeSelector(el);
            if (!clippedReported.has(sel)) {
              clippedReported.add(sel);
              const clipAmt = round(el.scrollWidth - el.clientWidth);
              observations.push({
                checkId: 'clipped_content',
                classification: 'potential_issue',
                severity: clipAmt >= 40 ? 'medium' : 'low',
                confidence: 'requires_manual_verification',
                title: 'Content may be horizontally clipped inside overflow-hidden container',
                description: 'Measured scrollWidth (' + round(el.scrollWidth) + 'px) exceeds clientWidth (' + round(el.clientWidth) + 'px) by ' + clipAmt + 'px inside overflow: ' + style.overflowX + '.',
                potentialImpact: 'Text or controls may be cut off without a scrollbar.',
                suggestedInvestigation: 'Confirm whether truncation is intentional; otherwise allow wrapping or responsive width.',
                manualVerificationNeeded: true,
                selector: sel,
                secondarySelector: null,
                html: el.outerHTML.slice(0, 450),
                boundingBox: boxOf(rect),
                containerBox: boxOf(rect),
                measuredOverflowPx: clipAmt,
                cssProperties: { overflowX: style.overflowX, width: style.width, maxWidth: style.maxWidth, whiteSpace: style.whiteSpace },
                observation: sel + ' hides ' + clipAmt + 'px of horizontal content without scrollbars.',
                overlayKind: 'clipped',
              });
            }
          }
        }

        // Candidate leaf blocks for conservative overlap check (skip overlay/fixed/sticky/decorative roles).
        if (
          rect.top < vpH &&
          rect.bottom > 0 &&
          rect.left < vpW &&
          rect.right > 0 &&
          rect.width >= 24 &&
          rect.height >= 16 &&
          !isOverlayRole(el) &&
          !insideClipped &&
          el.children.length <= 2
        ) {
          const ownText = (el.textContent || '').trim();
          const isInteractiveOrText =
            tag === 'button' ||
            tag === 'a' ||
            tag === 'input' ||
            tag === 'select' ||
            tag === 'h1' ||
            tag === 'h2' ||
            tag === 'h3' ||
            tag === 'p' ||
            tag === 'img' ||
            ownText.length >= 4;
          if (isInteractiveOrText && el.tagName.toLowerCase() !== 'div') {
            leafCandidates.push({ el, rect, tag, sel: makeSelector(el) });
          } else if (tag === 'div' && ownText.length >= 4 && el.children.length === 0) {
            leafCandidates.push({ el, rect, tag, sel: makeSelector(el) });
          }
        }
      }

      const getCompositeHref = (el) => {
        if (el.tagName.toLowerCase() === 'a' && el.hasAttribute('href')) {
          return (el.getAttribute('href') || '').trim().split('#')[0];
        }
        const closestA = el.closest('a[href]');
        if (closestA) return (closestA.getAttribute('href') || '').trim().split('#')[0];
        return null;
      };

      const isCompositeCardLinkPattern = (aEl, bEl) => {
        const aHref = getCompositeHref(aEl);
        const bHref = getCompositeHref(bEl);
        if (aHref && bHref && aHref === bHref) return true;
        // Stretched-link overlay pattern: absolute/full-card anchor pointing at same card wrapper as an image.
        const aTag = aEl.tagName.toLowerCase();
        const bTag = bEl.tagName.toLowerCase();
        const anchor = aTag === 'a' ? aEl : bTag === 'a' ? bEl : null;
        const other = anchor === aEl ? bEl : aEl;
        if (anchor && other) {
          const otherTag = other.tagName.toLowerCase();
          if (otherTag === 'img' || otherTag === 'picture' || otherTag === 'svg') {
            const common = aEl.parentElement && aEl.parentElement.parentElement;
            if (common && common.contains(other) && common.querySelectorAll('a[href]').length === 1) {
              return true;
            }
          }
        }
        return false;
      };

      // Report document-level horizontal overflow once per page-profile.
      // Correlate the primary culprit oversized element under relatedObservations instead of double-counting it.
      if (overflowXpx > 0) {
        const sortedCulprits = [...overflowCulprits].sort((a, b) => b.overflowAmt - a.overflowAmt);
        const primaryCulprit = sortedCulprits[0] || null;
        const primaryRelated = [];
        const absorbedPrimary =
          primaryCulprit && Math.abs(primaryCulprit.overflowAmt - overflowXpx) <= 4
            ? primaryCulprit
            : null;
        if (absorbedPrimary) {
          primaryRelated.push({
            checkId: absorbedPrimary.hasLongToken ? 'unbroken_text_overflow' : 'oversized_element',
            selector: absorbedPrimary.sel,
            boundingBox: boxOf(absorbedPrimary.rect),
            measuredOverflowPx: absorbedPrimary.overflowAmt,
            cssProperties: {
              width: absorbedPrimary.style.width,
              minWidth: absorbedPrimary.style.minWidth,
              maxWidth: absorbedPrimary.style.maxWidth,
              overflowWrap: absorbedPrimary.style.overflowWrap,
            },
            observation: absorbedPrimary.sel + ' width ' + round(absorbedPrimary.rect.width) + 'px exceeds viewport ' + round(effectiveVpW) + 'px by ' + absorbedPrimary.overflowAmt + 'px.',
            reason: 'Correlated with root document horizontal overflow on the same page and viewport (delta <= 4px).',
          });
        }

        observations.unshift({
          checkId: 'horizontal_overflow',
          classification: 'detected_issue',
          severity: overflowXpx >= 80 && effectiveVpW <= 430 ? 'high' : overflowXpx >= 20 ? 'medium' : 'low',
          confidence: 'directly_observed',
          title: 'Document horizontal overflow detected',
          description: 'Document scrollWidth (' + round(maxDocW) + 'px) exceeds the ' + round(effectiveVpW) + 'px layout viewport by ' + overflowXpx + 'px.',
          potentialImpact: 'Visitors may need to scroll horizontally to read content or reach controls on this viewport.',
          suggestedInvestigation: 'Inspect wide fixed-width elements, minimum widths, flex/grid items (min-width: 0), images (max-width: 100%), and media queries.',
          manualVerificationNeeded: false,
          selector: primaryCulprit ? primaryCulprit.sel : 'document',
          secondarySelector: null,
          html: primaryCulprit ? primaryCulprit.el.outerHTML.slice(0, 450) : '',
          boundingBox: primaryCulprit ? boxOf(primaryCulprit.rect) : { x: 0, y: 0, width: maxDocW, height: Math.min(vpH, docScrollH) },
          containerBox: { x: 0, y: 0, width: round(effectiveVpW), height: vpH },
          measuredOverflowPx: overflowXpx,
          cssProperties: primaryCulprit
            ? { width: primaryCulprit.style.width, minWidth: primaryCulprit.style.minWidth, maxWidth: primaryCulprit.style.maxWidth }
            : { direction: dir },
          observation: primaryCulprit
            ? 'Root overflow +' + overflowXpx + 'px; widest extending element: ' + primaryCulprit.sel + ' (+' + primaryCulprit.overflowAmt + 'px).'
            : 'Root overflow +' + overflowXpx + 'px (scrollWidth ' + round(maxDocW) + 'px vs viewport ' + round(effectiveVpW) + 'px).',
          overlayKind: 'overflow',
          relatedObservations: primaryRelated,
          noiseCategory: null,
        });

        // Report independent secondary oversized elements not already absorbed as the primary culprit (capped at 6).
        // Non-media descendants strictly inside the absorbed primary container share its overflow root cause.
        for (const c of sortedCulprits.slice(0, 6)) {
          if (absorbedPrimary && c.sel === absorbedPrimary.sel) continue;
          if (
            absorbedPrimary &&
            absorbedPrimary.el.contains(c.el) &&
            c.overflowAmt <= absorbedPrimary.overflowAmt &&
            c.tag !== 'img' &&
            c.tag !== 'svg' &&
            c.tag !== 'table'
          ) {
            primaryRelated.push({
              checkId: c.hasLongToken ? 'unbroken_text_overflow' : 'oversized_element',
              selector: c.sel,
              boundingBox: boxOf(c.rect),
              measuredOverflowPx: c.overflowAmt,
              cssProperties: {
                width: c.style.width,
                minWidth: c.style.minWidth,
                maxWidth: c.style.maxWidth,
                overflowWrap: c.style.overflowWrap,
              },
              observation: c.sel + ' width ' + round(c.rect.width) + 'px inherits overflow from ' + absorbedPrimary.sel + '.',
              reason: 'Descendant block inside the primary overflowing container.',
            });
            continue;
          }
          const isUnbroken = c.hasLongToken;
          observations.push({
            checkId: isUnbroken ? 'unbroken_text_overflow' : 'oversized_element',
            classification: 'detected_issue',
            severity: c.overflowAmt >= 80 && effectiveVpW <= 430 ? 'medium' : 'low',
            confidence: 'directly_observed',
            title: isUnbroken
              ? 'Long unbroken text extends beyond viewport'
              : 'Element extends beyond layout viewport',
            description: c.sel + ' extends ' + c.overflowAmt + 'px past the ' + round(effectiveVpW) + 'px layout viewport (width ' + round(c.rect.width) + 'px).',
            potentialImpact: isUnbroken
              ? 'Unbroken words or tokens can push containers wider than mobile screens.'
              : 'Inflexible widths or media sizing may force horizontal scrolling or clip content.',
            suggestedInvestigation: isUnbroken
              ? 'Apply overflow-wrap: anywhere or word-break: break-word on long text containers.'
              : 'Inspect width, min-width, max-width: 100%, and responsive media query rules.',
            manualVerificationNeeded: false,
            selector: c.sel,
            secondarySelector: null,
            html: c.el.outerHTML.slice(0, 450),
            boundingBox: boxOf(c.rect),
            containerBox: { x: 0, y: 0, width: round(effectiveVpW), height: vpH },
            measuredOverflowPx: c.overflowAmt,
            cssProperties: {
              width: c.style.width,
              minWidth: c.style.minWidth,
              maxWidth: c.style.maxWidth,
              overflowWrap: c.style.overflowWrap,
            },
            observation: c.sel + ' width ' + round(c.rect.width) + 'px exceeds viewport ' + round(effectiveVpW) + 'px by ' + c.overflowAmt + 'px.',
            overlayKind: 'overflow',
            relatedObservations: [],
            noiseCategory: null,
          });
        }
      }

      // Conservative bounded pairwise overlap check with hit-testing verification.
      let overlapPairsChecked = 0;
      let overlapPairCapReached = false;
      let compositePatternsSkipped = 0;
      const reportedOverlapPairs = new Set();
      for (let i = 0; i < leafCandidates.length; i += 1) {
        const a = leafCandidates[i];
        for (let j = i + 1; j < leafCandidates.length; j += 1) {
          if (overlapPairsChecked >= MAX_OVERLAP_PAIRS) {
            overlapPairCapReached = true;
            break;
          }
          const b = leafCandidates[j];
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          const ix1 = Math.max(a.rect.left, b.rect.left);
          const iy1 = Math.max(a.rect.top, b.rect.top);
          const ix2 = Math.min(a.rect.right, b.rect.right);
          const iy2 = Math.min(a.rect.bottom, b.rect.bottom);
          const iw = ix2 - ix1;
          const ih = iy2 - iy1;
          if (iw < 8 || ih < 8) continue;
          overlapPairsChecked += 1;
          const smallerArea = Math.min(a.rect.width * a.rect.height, b.rect.width * b.rect.height);
          if ((iw * ih) / smallerArea < 0.1) continue;

          // Exclude intentional same-destination composite card/stretched-link patterns.
          if (isCompositeCardLinkPattern(a.el, b.el)) {
            compositePatternsSkipped += 1;
            continue;
          }

          // Verify via hit-testing at intersection center that both elements stack visually.
          const cx = Math.max(0, Math.min(vpW - 1, ix1 + iw / 2));
          const cy = Math.max(0, Math.min(vpH - 1, iy1 + ih / 2));
          const stack = document.elementsFromPoint(cx, cy);
          const aHit = stack.some((s) => s === a.el || a.el.contains(s));
          const bHit = stack.some((s) => s === b.el || b.el.contains(s));
          if (!aHit || !bHit) continue;

          const pairKey = a.sel < b.sel ? a.sel + '||' + b.sel : b.sel + '||' + a.sel;
          if (reportedOverlapPairs.has(pairKey)) continue;
          reportedOverlapPairs.add(pairKey);

          observations.push({
            checkId: 'potential_overlap',
            classification: 'potential_issue',
            severity: 'low',
            confidence: 'requires_manual_verification',
            title: 'Potential unintended overlap between visible elements',
            description: a.sel + ' and ' + b.sel + ' overlap by approximately ' + round(iw) + '×' + round(ih) + 'px.',
            potentialImpact: 'Overlapping text or interactive controls may obscure content or block clicks.',
            suggestedInvestigation: 'Verify visually at this viewport width whether layering is intentional; otherwise adjust grid/flex spacing or positioning.',
            manualVerificationNeeded: true,
            selector: a.sel,
            secondarySelector: b.sel,
            html: a.el.outerHTML.slice(0, 450),
            boundingBox: boxOf({ x: ix1, y: iy1, width: iw, height: ih }),
            containerBox: boxOf(a.rect),
            measuredOverflowPx: null,
            cssProperties: {
              aPosition: window.getComputedStyle(a.el).position,
              bPosition: window.getComputedStyle(b.el).position,
            },
            observation: 'Intersection ' + round(iw) + '×' + round(ih) + 'px confirmed by elementsFromPoint().',
            overlayKind: 'overlap',
            relatedObservations: [],
            noiseCategory: 'suspected_layout_overlap',
          });
        }
        if (overlapPairCapReached) break;
      }

      // Mobile/tablet viewport meta configuration observation (not automatically proof of unusability).
      if (IS_MOBILE_LIKE && metaStatus !== 'present_responsive') {
        observations.push({
          checkId: 'viewport_meta',
          classification: metaStatus === 'missing' || metaStatus === 'fixed_width' ? 'potential_issue' : 'informational',
          severity: metaStatus === 'missing' || metaStatus === 'fixed_width' ? 'low' : 'info',
          confidence: 'directly_observed',
          title:
            metaStatus === 'missing'
              ? 'Missing mobile viewport meta tag'
              : metaStatus === 'fixed_width'
                ? 'Fixed-width viewport meta tag configured'
                : 'Viewport meta tag restricts scaling or uses non-standard value',
          description:
            metaStatus === 'missing'
              ? 'No <meta name="viewport"> tag was detected. Mobile browsers may render a wide virtual desktop viewport and scale content down.'
              : 'Viewport meta tag content: "' + metaContent + '".',
          potentialImpact:
            metaStatus === 'disables_zoom'
              ? 'Restricting pinch-zoom can impair readability for low-vision visitors.'
              : 'Mobile layout rendering may differ significantly from expected CSS pixel widths.',
          suggestedInvestigation: 'Consider <meta name="viewport" content="width=device-width, initial-scale=1" /> and verify responsive rendering.',
          manualVerificationNeeded: true,
          selector: metaEl ? 'meta[name="viewport"]' : 'head',
          secondarySelector: null,
          html: metaEl ? metaEl.outerHTML.slice(0, 300) : '',
          boundingBox: null,
          containerBox: null,
          measuredOverflowPx: null,
          cssProperties: {},
          observation: metaContent ? 'meta viewport="' + metaContent + '"' : 'No viewport meta tag present.',
          overlayKind: null,
        });
      }

      return {
        geometry,
        observations,
        inspectedNodeCount: inspected.length,
        nodeCapReached,
        overlapPairCapReached,
        compositePatternsSkipped,
      };
    })()`,
  )) as RawBrowserPayload;

  const limitations: string[] = [];
  if (raw.nodeCapReached) {
    limitations.push(
      `DOM element inspection capped at ${maxNodes} nodes to keep memory and runtime bounded.`,
    );
  }
  if (raw.overlapPairCapReached) {
    limitations.push(
      `Potential overlap comparison capped at ${maxOverlapPairs} candidate element pairs.`,
    );
  }
  if (raw.compositePatternsSkipped > 0) {
    limitations.push(
      `Skipped ${raw.compositePatternsSkipped} intentional same-destination composite card/link overlap pattern(s).`,
    );
  }

  const observations: RawResponsiveObservation[] = raw.observations.map((o) => ({
    checkId: o.checkId,
    classification: o.classification,
    severity: o.severity,
    confidence: o.confidence,
    title: sanitizeEvidenceText(o.title),
    description: sanitizeEvidenceText(o.description),
    potentialImpact: sanitizeEvidenceText(o.potentialImpact),
    suggestedInvestigation: sanitizeEvidenceText(o.suggestedInvestigation),
    manualVerificationNeeded: o.manualVerificationNeeded,
    selector: sanitizeEvidenceText(o.selector).slice(0, 300),
    secondarySelector: o.secondarySelector
      ? sanitizeEvidenceText(o.secondarySelector).slice(0, 300)
      : null,
    htmlExcerpt: sanitizeHtmlExcerpt(o.html).slice(0, RESPONSIVE_MAX_HTML_EXCERPT_LENGTH),
    boundingBox: o.boundingBox,
    containerBox: o.containerBox,
    measuredOverflowPx: o.measuredOverflowPx,
    cssProperties: o.cssProperties,
    observation: sanitizeEvidenceText(o.observation).slice(0, 400),
    overlayKind: o.overlayKind,
    relatedObservations: (o.relatedObservations ?? []).map((r) => ({
      ...r,
      selector: sanitizeEvidenceText(r.selector).slice(0, 300),
      observation: sanitizeEvidenceText(r.observation).slice(0, 400),
      reason: sanitizeEvidenceText(r.reason).slice(0, 300),
    })),
    noiseCategory: o.noiseCategory ?? null,
  }));

  const overlayBoxes: ResponsiveOverlayBox[] = [];
  for (const obs of observations) {
    if (overlayBoxes.length >= 20) break;
    if (!obs.boundingBox || !obs.overlayKind) continue;
    // Only include boxes intersecting the captured viewport (no fabricated off-screen overlays).
    const b = obs.boundingBox;
    if (
      b.width <= 0 ||
      b.height <= 0 ||
      b.y >= raw.geometry.viewportHeight ||
      b.y + b.height <= 0 ||
      b.x >= raw.geometry.viewportWidth ||
      b.x + b.width <= 0
    ) {
      continue;
    }
    overlayBoxes.push({
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      kind: obs.overlayKind,
      label: obs.checkId.replace(/_/g, ' '),
      selector: obs.selector,
      checkId: obs.checkId,
    });
  }

  return {
    geometry: raw.geometry,
    observations,
    overlayBoxes,
    inspectedNodeCount: raw.inspectedNodeCount,
    nodeCapReached: raw.nodeCapReached,
    overlapPairCapReached: raw.overlapPairCapReached,
    limitations,
  };
}

export function normalizeResponsiveSelector(selector: string): string {
  return selector
    .replace(/:nth-(?:of-type|child)\(\d+\)/gi, '')
    .replace(/#[A-Za-z0-9_-]*[0-9a-f]{8,}[A-Za-z0-9_-]*/gi, '#<id>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

export function buildResponsiveFingerprint(
  checkId: ResponsiveCheckId,
  classification: FindingClassification,
  selector: string,
  secondarySelector: string | null,
): string {
  const parts = [
    'resp',
    checkId,
    classification,
    normalizeResponsiveSelector(selector),
    secondarySelector ? normalizeResponsiveSelector(secondarySelector) : '',
  ];
  return createHash('sha256').update(parts.join('||')).digest('hex').slice(0, 16);
}

export function buildResponsiveOccurrence(
  obs: RawResponsiveObservation,
  pageUrl: string,
  profile: ResponsiveProfileSpec,
  screenshotArtifactId: string | null,
  screenshotUrl: string | null,
): ResponsiveOccurrence {
  return {
    pageUrl: redactSensitiveUrl(pageUrl),
    profileId: profile.id,
    viewportLabel: profile.label,
    viewportWidth: profile.width,
    viewportHeight: profile.height,
    deviceScaleFactor: profile.deviceScaleFactor,
    selector: obs.selector,
    secondarySelector: obs.secondarySelector,
    htmlExcerpt: obs.htmlExcerpt,
    boundingBox: obs.boundingBox,
    containerBox: obs.containerBox,
    measuredOverflowPx: obs.measuredOverflowPx,
    cssProperties: obs.cssProperties,
    screenshotArtifactId,
    screenshotUrl,
    observation: obs.observation,
  };
}
