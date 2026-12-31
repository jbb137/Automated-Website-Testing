import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runResponsiveBenchmark } from './responsive-runner.js';

async function main(): Promise<void> {
  const outArgIndex = process.argv.indexOf('--out');
  const outPath =
    outArgIndex >= 0 && process.argv[outArgIndex + 1] ? process.argv[outArgIndex + 1]! : null;

  const report = await runResponsiveBenchmark();

  console.log('\n=== SiteLens QA Phase 3B.1 Responsive Benchmark ===');
  console.log(`Environment: ${report.environment}`);
  console.log(`Cases: ${report.summary.passedCases}/${report.summary.totalCases} passed`);
  console.log('\nCases:');
  for (const c of report.cases) {
    console.log(
      `  [${c.passed ? 'PASS' : 'FAIL'}] ${c.id} (${c.durationMs}ms) — ${c.description}: ${c.actualSummary}`,
    );
  }
  console.log('\n4-Way Overhead (3 runs each):');
  for (const o of report.overhead) {
    console.log(
      `  ${o.configuration}: median=${o.medianMs}ms ${JSON.stringify(o.durationsMs)} | respMod=${o.responsiveModuleMs}ms | navs=${o.navigations} | shots=${o.screenshots}`,
    );
  }
  console.log('\n1-Viewport vs 3-Viewport:');
  for (const v of report.viewportComparison) {
    console.log(
      `  ${v.configuration}: median=${v.medianMs}ms ${JSON.stringify(v.durationsMs)} | navs=${v.navigations} | shots=${v.screenshots}`,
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
  console.error('[benchmark:responsive] Fatal error:', error);
  process.exit(1);
});
