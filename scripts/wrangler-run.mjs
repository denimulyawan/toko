import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tempDir = join(root, '.tmp');
mkdirSync(tempDir, { recursive: true });
const wranglerCli = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const result = spawnSync(process.execPath, [wranglerCli, ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, TEMP: tempDir, TMP: tempDir, WRANGLER_SEND_METRICS: 'false' },
});
process.exit(result.status ?? 1);
