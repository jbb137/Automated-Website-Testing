import type { Finding, FindingSeverity } from '@sitelens/shared';

export interface SeverityContext {
  isStartingPage?: boolean;
  pageDepth?: number;
  affectedPageCount?: number;
  hasCorrelatedException?: boolean;
  renderBlocked?: boolean;
}

export interface SeverityAssessment {
  severity: FindingSeverity;
  severityReason: string;
}

/**
 * Context-aware deterministic severity assessment (strictly separated from confidence/evidence strength).
 * Never makes unsupported business or revenue-loss claims.
 */
export function assessFindingSeverity(
  finding: Finding,
  context: SeverityContext = {},
): SeverityAssessment {
  const resourceType = String(finding.evidence.resourceType ?? '').toLowerCase();
  const httpStatus =
    typeof finding.evidence.httpStatus === 'number' ? finding.evidence.httpStatus : null;
  const affectedPages = context.affectedPageCount ?? 1;
  const isStart = Boolean(context.isStartingPage || context.pageDepth === 0);

  if (finding.category === 'evidence_error') {
    return {
      severity: 'high',
      severityReason: 'Required screenshot evidence could not be captured.',
    };
  }

  if (finding.category === 'proxy_error') {
    return {
      severity: 'info',
      severityReason:
        'Local guard proxy or transport connection failed before receiving a complete HTTP response; not confirmed as a website defect.',
    };
  }

  if (finding.category === 'resource_limit') {
    return {
      severity: 'info',
      severityReason:
        'Scan-wide resource budget limit reached; related blocked attempts are aggregated as a coverage limitation rather than website defects.',
    };
  }

  if (finding.classification === 'informational') {
    return {
      severity: 'info',
      severityReason: 'Informational observation with no confirmed website defect.',
    };
  }

  if (finding.classification === 'scan_limitation') {
    if (
      finding.category === 'policy_blocked' &&
      (finding.evidence.isTopLevel === true ||
        ['URL_PRIVATE_IP_DISALLOWED', 'URL_LOCAL_HOST_DISALLOWED', 'URL_PORT_DISALLOWED'].includes(
          String(finding.evidence.reasonCode ?? ''),
        ))
    ) {
      return {
        severity: 'medium',
        severityReason:
          'Top-level navigation or safety policy block prevented inspecting the intended page.',
      };
    }
    return {
      severity: 'info',
      severityReason: 'Coverage limitation introduced by access restrictions or scanner policy.',
    };
  }

  if (finding.category === 'soft_404_suspected') {
    return {
      severity: 'low',
      severityReason:
        'HTTP 200 page contains missing-content signals; requires manual verification before treating as broken.',
    };
  }

  if (finding.category === 'navigation') {
    if (isStart && (httpStatus === null || httpStatus >= 500 || httpStatus >= 400)) {
      return {
        severity: 'critical',
        severityReason: 'Starting page was unavailable or failed to load.',
      };
    }
    if (httpStatus !== null && httpStatus >= 500) {
      return {
        severity: 'high',
        severityReason: `Main document returned server error HTTP ${httpStatus}.`,
      };
    }
    return {
      severity: 'medium',
      severityReason:
        httpStatus !== null
          ? `Secondary page returned HTTP ${httpStatus}.`
          : 'Secondary page navigation failed to complete.',
    };
  }

  if (finding.category === 'broken_link') {
    if (affectedPages >= 3) {
      return {
        severity: 'high',
        severityReason: `Confirmed broken internal link referenced across ${affectedPages} pages.`,
      };
    }
    return {
      severity: 'medium',
      severityReason:
        affectedPages > 1
          ? `Confirmed broken internal link referenced on ${affectedPages} pages.`
          : 'Confirmed broken internal link referenced from a single page.',
    };
  }

  if (finding.category === 'http_error') {
    if (resourceType === 'script' || resourceType === 'stylesheet') {
      if (affectedPages >= 2 || context.hasCorrelatedException || context.renderBlocked) {
        return {
          severity: 'high',
          severityReason: `Shared or critical ${resourceType} failed to load (${httpStatus ?? 'error'}) across ${affectedPages} page(s) or correlated with runtime/render impact.`,
        };
      }
      return {
        severity: 'medium',
        severityReason: `Single-page ${resourceType} resource returned HTTP ${httpStatus ?? 'error'}.`,
      };
    }
    if (resourceType === 'image' || resourceType === 'media' || resourceType === 'font') {
      return {
        severity: httpStatus !== null && httpStatus >= 500 ? 'medium' : 'low',
        severityReason: `Non-script ${resourceType} asset returned HTTP ${httpStatus ?? 'error'}.`,
      };
    }
    return {
      severity: httpStatus !== null && httpStatus >= 500 ? 'high' : 'medium',
      severityReason: `Subresource (${resourceType || 'asset'}) returned HTTP ${httpStatus ?? 'error'}.`,
    };
  }

  if (finding.category === 'uncaught_exception') {
    if (finding.classification === 'potential_issue') {
      return {
        severity: 'low',
        severityReason:
          'Exception may be caused by a blocked request, missing dependency, or third-party environment restriction; verify manually.',
      };
    }
    return {
      severity: affectedPages >= 2 || context.renderBlocked ? 'high' : 'medium',
      severityReason:
        affectedPages >= 2 || context.renderBlocked
          ? `Uncaught JavaScript exception occurred across ${affectedPages} page(s) or alongside incomplete rendering.`
          : 'Isolated uncaught JavaScript exception observed on a rendered page.',
    };
  }

  if (finding.category === 'console_error') {
    if (finding.classification === 'potential_issue') {
      return {
        severity: 'low',
        severityReason: finding.isThirdPartySource
          ? 'Third-party console error or browser permission restriction without confirmed functional impact.'
          : 'Ambiguous browser/permission console error requiring manual verification.',
      };
    }
    return {
      severity: affectedPages >= 2 ? 'medium' : 'low',
      severityReason:
        affectedPages >= 2
          ? `Console error recurred across ${affectedPages} pages.`
          : 'Isolated console error logged without confirmed render failure.',
    };
  }

  if (finding.category === 'network_failure') {
    if (finding.classification === 'potential_issue') {
      return {
        severity: 'low',
        severityReason: 'Transport abort/failure with uncertain causation; verify manually.',
      };
    }
    return {
      severity: resourceType === 'script' || resourceType === 'document' ? 'high' : 'medium',
      severityReason: `Transport-level failure on ${resourceType || 'network'} request.`,
    };
  }

  return {
    severity: finding.severity,
    severityReason: 'Retained baseline severity classification.',
  };
}
