import { spawnSync } from 'node:child_process';

const nodeBin = process.execPath;
const checks = [
  ['Workflow, readiness, security and recovery tests', [nodeBin, ['--test', 'tests/workflows.test.mjs', 'tests/readiness.test.mjs', 'tests/security.test.mjs', 'tests/recovery.test.mjs', 'tests/account-protection.test.mjs']]],
  ['TypeScript', [nodeBin, ['node_modules/typescript/bin/tsc', '--noEmit']]],
  ['Production build', [nodeBin, ['node_modules/vite/bin/vite.js', 'build']]],
];

for (const [label, [command, args]] of checks) {
  const result = spawnSync(command, args, { stdio: 'inherit', shell: false });
  if (result.status !== 0) {
    console.error(`${label} failed.`);
    process.exit(result.status || 1);
  }
}

console.log('Smoke build passed.');
