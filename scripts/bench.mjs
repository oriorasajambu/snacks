// Builds the benchmark runner and runs it: npm run bench -- [options].
// Options are documented at the top of src/bench/cli.ts.
import { spawnSync } from 'node:child_process';
import { build } from 'vite';

await build({ configFile: new URL('../vite.bench.config.ts', import.meta.url).pathname });
const r = spawnSync(process.execPath, ['dist-bench/bench.mjs', ...process.argv.slice(2)], {
  stdio: 'inherit',
});
process.exit(r.status ?? 1);
