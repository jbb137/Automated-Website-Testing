import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runCrossBrowserBenchmark } from './cross-browser-runner.js';

async function main(): Promise<void> {
  const outIdx = process.argv.indexOf('--out');
  const outPath =
    outIdx !== -1 && process.argv[outIdx + 1] ? resolve(process.argv[outIdx + 1]!) : null;
  const report = await runCrossBrowserBenchmark();

  console.log('\n=== SiteLens QA Phase 3B.2 Cross-Browser Benchmark ===');
  console.log(`Environment: ${report.environment}`);
  console.log(
    `Engines: ${Object.entries(report.engineVersions)
      .map(([k, v]) => `${k}=${v ?? 'unavailable'}`)
      .join(', ')}`,
  );
  console.log(`Cases: ${report.summary.passedCases}/${report.summary.totalCases} passed\n`);

  console.log('Cases:');
  for (const c of report.cases) {
    console.log(
      `  [${c.passed ? 'PASS' : 'FAIL'}] ${c.id} [${c.group}] (${c.durationMs}ms) — ${c.description}: ${c.actualSummary}`,
    );
  }

  console.log('\nWorkload Comparison:');
  for (const w of report.workloads) {
    console.log(
      `  ${w.workload} (${w.engines}): ${w.durationMs}ms | pages=${w.pagesFullyAnalyzed} | combos=${w.combosCompleted}/${w.combosPlanned} (reused=${w.reusedChromium}, sec=${w.secondaryNavs}) | req=${w.requestsUsed ?? 'n/a'}/${w.maxRequests ?? 'n/a'} | shots=${w.screenshots} | det=${w.detectedGroups} verify=${w.verifyGroups} info=${w.infoGroups} | status=${w.status}`,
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
