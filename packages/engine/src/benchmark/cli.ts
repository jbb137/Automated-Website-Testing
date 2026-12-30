import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runDiagnosticBenchmark } from './runner.js';

async function main(): Promise<void> {
  const outArgIndex = process.argv.indexOf('--out');
  const outPath =
    outArgIndex >= 0 && process.argv[outArgIndex + 1] ? process.argv[outArgIndex + 1]! : null;

  const report = await runDiagnosticBenchmark();

  console.log('\n=== SiteLens QA Phase 2D Diagnostic Benchmark ===');
  console.log(`Environment: ${report.environment}`);
  console.log(
    `Cases: ${report.summary.passedCases}/${report.summary.totalCases} passed | TP=${report.summary.totalTruePositives} FP=${report.summary.totalFalsePositives} FN=${report.summary.totalMissedDefects}`,
  );
  console.log(
    `Precision: ${report.summary.precision ?? 'N/A'} | Recall: ${report.summary.recall ?? 'N/A'} | ClassAcc: ${report.summary.classificationAccuracy} | GroupAcc: ${report.summary.groupingAccuracy} | OccAcc: ${report.summary.occurrenceAccuracy}`,
  );
  console.log('\nCases:');
  for (const c of report.cases) {
    console.log(
      `  [${c.passed ? 'PASS' : 'FAIL'}] ${c.id} (grp ${c.group}): det=${c.actualDetectedDefects}/${c.expectedDetectedDefects} fp=${c.falsePositives} fn=${c.missedDefects} (${c.durationMs}ms) — ${c.notes}`,
    );
  }
  console.log('\nRepeatability (3 runs each):');
  for (const r of report.repeatability) {
    console.log(
      `  [${r.signaturesIdentical ? 'STABLE' : 'DRIFT '}] ${r.target}: det=${JSON.stringify(r.detectedGroups)} broken=${JSON.stringify(r.uniqueBrokenLinks)} req=${JSON.stringify(r.requestsUsed)} median=${r.medianDurationMs}ms`,
    );
  }
  console.log(`\nNote: ${report.disclaimer}\n`);

  if (outPath) {
    const resolved = path.resolve(outPath);
    await mkdir(path.dirname(resolved), { recursive: true });
    await writeFile(resolved, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`Machine-readable report written to: ${resolved}`);
  }

  if (report.summary.failedCases > 0 || report.repeatability.some((r) => !r.signaturesIdentical)) {
    process.exitCode = 1;
  }
}

void main().catch((error: unknown) => {
  console.error('[benchmark] Fatal error:', error);
  process.exit(1);
});
