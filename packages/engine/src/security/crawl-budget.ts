import { DEFAULT_EXTERNAL_SCAN_LIMITS, type ResourceAccounting } from '@sitelens/shared';

export interface CrawlBudgetOptions {
  maxRequests?: number;
  maxTransferBytes?: number;
  maxDurationMs?: number;
  maxConnections?: number;
}

export interface CrawlBudgetStats {
  requestsUsed: number;
  connectionsUsed: number;
  bytesTransferred: number;
  requestLimitReached: boolean;
  connectionLimitReached: boolean;
  byteLimitReached: boolean;
  timeLimitReached: boolean;
  maxRequests: number;
  maxTransferBytes: number;
  maxConnections: number;
  maxDurationMs: number;
  elapsedMs: number;
  topLevelNavigationAttempts: number;
  routedRequestAttempts: number;
  browserAllowedRequests: number;
  browserBlockedBeforeSend: number;
  guardedFetchAttempts: number;
  observedHttpResponses: number;
  redirectHopsFollowed: number;
}

export class CrawlBudget {
  readonly maxRequests: number;
  readonly maxTransferBytes: number;
  readonly maxConnections: number;
  readonly maxDurationMs: number;
  readonly startedAtMs: number;
  readonly deadlineMs: number;

  private requestsUsed = 0;
  private connectionsUsed = 0;
  private bytesTransferred = 0;
  private requestLimitReached = false;
  private connectionLimitReached = false;
  private byteLimitReached = false;
  private timeLimitReached = false;

  private topLevelNavigationAttempts = 0;
  private routedRequestAttempts = 0;
  private browserAllowedRequests = 0;
  private browserBlockedBeforeSend = 0;
  private guardedFetchAttempts = 0;
  private observedHttpResponses = 0;
  private redirectHopsFollowed = 0;

  constructor(options: CrawlBudgetOptions = {}) {
    this.maxRequests = options.maxRequests ?? DEFAULT_EXTERNAL_SCAN_LIMITS.maxRequests;
    this.maxTransferBytes =
      options.maxTransferBytes ?? DEFAULT_EXTERNAL_SCAN_LIMITS.maxTransferBytes;
    this.maxConnections = options.maxConnections ?? Math.max(this.maxRequests * 2, 100);
    this.maxDurationMs = options.maxDurationMs ?? DEFAULT_EXTERNAL_SCAN_LIMITS.runTimeoutMs;
    this.startedAtMs = Date.now();
    this.deadlineMs = this.startedAtMs + this.maxDurationMs;
  }

  tryConsumeRequest(): boolean {
    if (this.requestsUsed >= this.maxRequests) {
      this.requestLimitReached = true;
      return false;
    }
    this.requestsUsed += 1;
    return true;
  }

  tryConsumeConnection(): boolean {
    if (this.connectionsUsed >= this.maxConnections) {
      this.connectionLimitReached = true;
      return false;
    }
    this.connectionsUsed += 1;
    return true;
  }

  consumeBytes(chunkBytes: number): boolean {
    this.bytesTransferred += chunkBytes;
    if (this.bytesTransferred > this.maxTransferBytes) {
      this.byteLimitReached = true;
      return false;
    }
    return true;
  }

  recordTopLevelNavigationAttempt(): void {
    this.topLevelNavigationAttempts += 1;
  }

  recordRoutedRequestAttempt(): void {
    this.routedRequestAttempts += 1;
  }

  recordBrowserAllowed(): void {
    this.browserAllowedRequests += 1;
  }

  recordBrowserBlocked(): void {
    this.browserBlockedBeforeSend += 1;
  }

  recordGuardedFetchAttempt(): void {
    this.guardedFetchAttempts += 1;
  }

  recordObservedHttpResponse(): void {
    this.observedHttpResponses += 1;
  }

  recordRedirectHop(): void {
    this.redirectHopsFollowed += 1;
  }

  isTimeExpired(): boolean {
    if (Date.now() >= this.deadlineMs) {
      this.timeLimitReached = true;
      return true;
    }
    return false;
  }

  remainingRequests(): number {
    return Math.max(0, this.maxRequests - this.requestsUsed);
  }

  remainingBytes(): number {
    return Math.max(0, this.maxTransferBytes - this.bytesTransferred);
  }

  remainingMs(): number {
    return Math.max(0, this.deadlineMs - Date.now());
  }

  hasAnyLimitReached(): boolean {
    return (
      this.requestLimitReached ||
      this.connectionLimitReached ||
      this.byteLimitReached ||
      this.timeLimitReached ||
      this.isTimeExpired()
    );
  }

  getStats(): CrawlBudgetStats {
    this.isTimeExpired();
    return {
      requestsUsed: this.requestsUsed,
      connectionsUsed: this.connectionsUsed,
      bytesTransferred: this.bytesTransferred,
      requestLimitReached: this.requestLimitReached,
      connectionLimitReached: this.connectionLimitReached,
      byteLimitReached: this.byteLimitReached,
      timeLimitReached: this.timeLimitReached,
      maxRequests: this.maxRequests,
      maxTransferBytes: this.maxTransferBytes,
      maxConnections: this.maxConnections,
      maxDurationMs: this.maxDurationMs,
      elapsedMs: Date.now() - this.startedAtMs,
      topLevelNavigationAttempts: this.topLevelNavigationAttempts,
      routedRequestAttempts: this.routedRequestAttempts,
      browserAllowedRequests: this.browserAllowedRequests,
      browserBlockedBeforeSend: this.browserBlockedBeforeSend,
      guardedFetchAttempts: this.guardedFetchAttempts,
      observedHttpResponses: this.observedHttpResponses,
      redirectHopsFollowed: this.redirectHopsFollowed,
    };
  }

  toResourceAccounting(extra: {
    proxyConnectionsAccepted: number;
    proxyConnectionsBlocked: number;
    bytesForwarded: number;
    screenshotBytesStored: number;
    maxScreenshotBytes: number;
    performanceEvidenceBytes?: number;
    maxPerformanceEvidenceBytes?: number;
  }): ResourceAccounting {
    return {
      topLevelNavigationAttempts: this.topLevelNavigationAttempts,
      routedRequestAttempts: this.routedRequestAttempts,
      browserAllowedRequests: this.browserAllowedRequests,
      browserBlockedBeforeSend: this.browserBlockedBeforeSend,
      guardedFetchAttempts: this.guardedFetchAttempts,
      observedHttpResponses: this.observedHttpResponses,
      redirectHopsFollowed: this.redirectHopsFollowed,
      retryAttempts: 0,
      budgetUnitsConsumed: this.requestsUsed,
      maxBudgetUnits: this.maxRequests,
      proxyConnectionsAccepted: extra.proxyConnectionsAccepted,
      proxyConnectionsBlocked: extra.proxyConnectionsBlocked,
      proxyVisibilityNote:
        'Proxy connection counts include encrypted HTTPS CONNECT tunnels; inner HTTPS HTTP requests are counted at the browser routing layer.',
      bytesTransferred: this.bytesTransferred,
      bytesForwarded: extra.bytesForwarded,
      maxTransferBytes: this.maxTransferBytes,
      screenshotBytesStored: extra.screenshotBytesStored,
      maxScreenshotBytes: extra.maxScreenshotBytes,
      performanceEvidenceBytes: extra.performanceEvidenceBytes ?? 0,
      maxPerformanceEvidenceBytes: extra.maxPerformanceEvidenceBytes ?? 5 * 1024 * 1024,
    };
  }
}
