export {
  attachCdpSecurityGuard,
  type CdpBlockedRecord,
  type CdpGuardHandle,
  type CdpGuardOptions,
  type CdpGuardStats,
} from './cdp-guard.js';
export {
  LIGHTWEIGHT_PERF_INIT_SCRIPT,
  classifyResourceCategory,
  collectLightweightPerformanceCell,
  computeResourceBreakdown,
  computeSessionWindowCls,
} from './lightweight.js';
export {
  createPerformanceEvidenceBudget,
  detectPerformanceAvailability,
  runGuardedLighthouseAudit,
  type PerformanceEvidenceBudget,
  type RawLighthouseOpportunity,
  type RunGuardedLighthouseInput,
  type RunGuardedLighthouseOutput,
} from './lighthouse-runner.js';
export { extractLightweightObservations, groupPerformanceOpportunities } from './checks.js';
export { buildPerformanceRunPayload, performanceSummaryToModuleResult } from './aggregate.js';
