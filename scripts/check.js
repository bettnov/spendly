// Syntax check of all .js files (npm run lint).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git', 'data']);

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) yield* walk(path.join(dir, entry.name));
    } else if (entry.name.endsWith('.js')) {
      yield path.join(dir, entry.name);
    }
  }
}

let failed = 0;
let count = 0;
for (const file of walk(root)) {
  count++;
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (r.status !== 0) {
    failed++;
    console.error(`Syntax error in ${path.relative(root, file)}:\n${r.stderr}`);
  }
}
console.log(`Checked ${count} files, ${failed} with errors.`);
process.exit(failed ? 1 : 0);
