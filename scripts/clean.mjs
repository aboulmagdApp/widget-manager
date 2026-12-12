import { rmSync } from 'node:fs';
// Runs with the package directory as cwd.
rmSync('dist', { recursive: true, force: true });
