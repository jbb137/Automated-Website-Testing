import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runAccessibilityBenchmark } from './a11y-runner.js';

async function main(): Promise<void> {
  const outArgIndex = process.argv.indexOf('--out');
  const outPath =
    outArgIndex >= 0 && process.argv[outArgIndex + 1] ? process.argv[outArgIndex + 1]! : null;

  const report = await runAccessibilityBenchmark();

  console.log('\n=== SiteLens QA Phase 3A Accessibility Benchmark ===');
  console.log(`Environment: ${report.environment} | Engine: ${report.engineVersion}`);
  console.log(`Cases: ${report.summary.passedCases}/${report.summary.totalCases} passed`);
  console.log('\nCases:');
  for (const c of report.cases) {
    console.log(
      `  [${c.passed ? 'PASS' : 'FAIL'}] ${c.id} (${c.durationMs}ms) — ${c.description}: ${c.actualSummary}`,
    );
  }
  console.log('\nOverhead (a11y disabled vs enabled, 3 runs each):');
  for (const o of report.overhead) {
    console.log(
      `  ${o.target}: disabled=${o.disabledMedianMs}ms ${JSON.stringify(o.disabledDurationsMs)} | enabled=${o.enabledMedianMs}ms ${JSON.stringify(o.enabledDurationsMs)} | delta=+${o.overheadMs}ms (${o.overheadPct ?? 'N/A'}%)`,
    );
  }
  console.log(`\nNote: ${report.disclaimer}\n`);

  if (outPath) {
    const resolved = path.resolve(outPath);
    await mkdir(path.dirname(resolved), { recursive: true });
    await writeFile(resolved, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`Machine-readable report written to: ${resolved}`);
  }

  if (report.summary.failedCases > 0) {
    process.exitCode = 1;
  }
}

void main().catch((error: unknown) => {
  console.error('[benchmark:a11y] Fatal error:', error);
  process.exit(1);
});
