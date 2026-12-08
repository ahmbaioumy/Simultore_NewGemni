import { DEFAULT_CONFIG } from '../src/engine/config';
import { runAllSelfTests } from '../src/engine/selfTests';
import { runUatBenchmark } from '../src/engine/uatBenchmark';

function pad(str: string, len: number): string {
  if (str.length >= len) return str.slice(0, len);
  return str + ' '.repeat(len - str.length);
}

console.log('=== QUEUE SIM TEST SUITE (Self-Tests & UAT Gates) ===\n');

const stResults = runAllSelfTests(DEFAULT_CONFIG);
console.log('--- SELF-TESTS ---');
for (const t of stResults) {
  const status = t.passed ? 'PASS' : 'FAIL';
  console.log(`[${status}] #${pad(String(t.id), 2)} ${pad(t.name, 42)} | Exp: ${t.expected} | Obs: ${t.observed}`);
}
const stPassed = stResults.filter((t) => t.passed).length;
console.log(`Self-Tests Summary: ${stPassed}/${stResults.length} PASSED\n`);

const uat = runUatBenchmark(DEFAULT_CONFIG);
console.log('--- UAT GATES ---');
for (const r of uat.rows) {
  const status = r.passed ? 'PASS' : 'FAIL';
  console.log(`[${status}] ${pad(r.gate, 4)} ${pad(r.metric, 48)} | Exp: ${r.expected} | Obs: ${r.observed}`);
}
const uatPassed = uat.rows.filter((r) => r.passed).length;
console.log(`UAT Summary: ${uatPassed}/${uat.rows.length} PASSED (${(uat.runtimeMs / 1000).toFixed(1)}s)\n`);

const allOk = stResults.every((t) => t.passed) && uat.allPassed;
console.log(`OVERALL RESULT: ${allOk ? 'ALL PASS' : 'FAILED'}`);

if (!allOk) {
  process.exit(1);
}
