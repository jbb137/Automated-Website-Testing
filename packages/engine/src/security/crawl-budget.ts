import { DEFAULT_EXTERNAL_SCAN_LIMITS } from '@sitelens/shared';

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

  isTimeExpired(): boolean {
    if (Date.now() >= this.deadlineMs) {
      this.timeLimitReached = true;
      return true;
    }
    return false;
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
    };
  }
}
