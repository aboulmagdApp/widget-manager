// Runs the React adapter's tests and typecheck against React 18, in an isolated install.
import { execSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const version = (name) => JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')).version;
const dir = mkdtempSync(join(tmpdir(), 'mwm-react18-'));
const run = (command) => execSync(command, { cwd: dir, stdio: 'inherit' });

try {
  for (const path of ['packages/core/src', 'packages/react/src', 'packages/react/tests', 'vitest.config.ts', 'tsconfig.json', 'tsconfig.base.json']) {
    cpSync(path, join(dir, path), { recursive: true });
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'react18', private: true, type: 'module' }));
  const tools = ['vitest', 'typescript', 'jsdom', '@testing-library/react', '@testing-library/dom', '@types/node'];
  const react = ['react@18.3.1', 'react-dom@18.3.1', '@types/react@18', '@types/react-dom@18'];
  run(`npm install --no-audit --no-fund ${react.join(' ')} ${tools.map((n) => `${n}@${version(n)}`).join(' ')}`);
  run(`node -e "console.log('react', require('react/package.json').version, 'react-dom', require('react-dom/package.json').version)"`);
  run('npx vitest run packages/react');
  run('npx tsc -p tsconfig.json');
  console.log('React 18: tests and types ok');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
