import { runPerformanceBenchmarkSuite } from './performance-runner.js';

const report = await runPerformanceBenchmarkSuite();

console.log('\n=== SiteLens QA Phase 3C Performance Benchmark ===');
console.log(`Environment: ${report.environment}`);
console.log(`Lighthouse: ${report.lighthouseVersion ?? 'unavailable'}`);
console.log(`Cases: ${report.passedCount}/${report.totalCount} passed\n`);

console.log('Cases:');
for (const c of report.cases) {
  console.log(
    `  [${c.passed ? 'PASS' : 'FAIL'}] ${c.id} [${c.category}] (${c.durationMs}ms) — ${c.description}: ${c.summary}`,
  );
}

console.log('\nWorkload Comparison (A–G):');
for (const w of report.workloadComparison) {
  console.log(
    `  ${w.label}: ${w.durationMs}ms | primary=${w.primaryNavs} | extraPerf=${w.extraPerfNavs} | req=${w.requestsObservedOrUsed} | score=${w.score} | ev=${w.evidenceBytes}B | status=${w.status}`,
  );
}

console.log(
  '\nNote: Controlled local Chromium/Lighthouse laboratory measurements only. Not real-user field Core Web Vitals or CrUX data.',
);

if (report.passedCount !== report.totalCount) {
  process.exitCode = 1;
}
