import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runResourcePlanningBenchmark } from './resources-runner.js';

async function main(): Promise<void> {
  const outIdx = process.argv.indexOf('--out');
  const outPath =
    outIdx !== -1 && process.argv[outIdx + 1] ? resolve(process.argv[outIdx + 1]!) : null;
  const report = await runResourcePlanningBenchmark();

  console.log('\n=== SiteLens QA Phase 3B.1.1 Resource & Planning Benchmark ===');
  console.log(`Environment: ${report.environment}`);
  console.log(`Cases: ${report.summary.passedCases}/${report.summary.totalCases} passed\n`);

  console.log('Cases:');
  for (const c of report.cases) {
    console.log(
      `  [${c.passed ? 'PASS' : 'FAIL'}] ${c.id} [${c.group}] (${c.durationMs}ms) — ${c.description}: ${c.actualSummary}`,
    );
  }

  console.log('\nStrategy & Workload Comparison:');
  for (const row of report.comparisons) {
    console.log(
      `  ${row.workload} | ${row.configuration}: ${row.durationMs}ms | pages=${row.primaryPages} | resp=${row.respCompleted}/${row.respPlanned} (${row.respScope}) | req=${row.requestsUsed}/${row.maxRequests} | obsRes=${row.observedResponses} | data=${row.bytesMB}MB | shots=${row.shotsMB}MB | cov=${row.coverage} (${row.terminationReason}) | det(c/a/r)=${row.coreDetected}/${row.a11yViolations}/${row.respDetected} | verify=${row.respVerifyGroups}`,
    );
  }

  console.log(`\nNote: ${report.disclaimer}\n`);
  if (outPath) {
    writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(`Machine-readable report written to: ${outPath}`);
  }
  if (report.summary.failedCases > 0) {
    process.exitCode = 1;
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
