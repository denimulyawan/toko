import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2] === 'remote' ? 'remote' : 'local';
const config = JSON.parse(readFileSync(join(root, 'wrangler.jsonc'), 'utf8'));
const wranglerCli = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const tempDir = join(root, '.tmp');
mkdirSync(tempDir, { recursive: true });

const bindings = config.d1_databases.map((db) => db.binding);
for (const binding of bindings) {
  console.log(`\n=== Migrasi ${binding} (${mode}) ===`);
  const result = spawnSync(
    process.execPath,
    [wranglerCli, 'd1', 'migrations', 'apply', binding, `--${mode}`],
    {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, TEMP: tempDir, TMP: tempDir, WRANGLER_SEND_METRICS: 'false' },
    },
  );
  if (result.status !== 0) {
    console.error(`Migrasi ${binding} gagal (exit ${result.status}).`);
    process.exit(result.status ?? 1);
  }
}
console.log('\nSemua migrasi selesai.');
