import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Per-run Miniflare state and bundles under .wrangler. Each run's D1 copy is
// hundreds of MB and its reports are written elsewhere, so a successful run
// removes it; a failed run keeps it and prints where to inspect it.
export function runScratch(prefix) {
  const root = resolve('.wrangler');
  mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, `${prefix}-`));
  process.on('exit', (code) => {
    if (code !== 0) return console.error(`Kept ${directory} for inspection`);
    try { rmSync(directory, { recursive: true, force: true }); }
    catch (error) { console.error(`Could not remove ${directory}: ${error.message}`); }
  });
  return directory;
}
