import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// One stylesheet shared by both UI adapters. Runs with the package directory as cwd.
copyFileSync(fileURLToPath(new URL('../packages/dom/src/styles.css', import.meta.url)), 'dist/styles.css');
