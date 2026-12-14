// Each server is one direct Node child. Playwright's `webServer` wraps commands in a
// shell and npm, and tearing down that process tree can hang on Windows.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const bin = (pkg, path) => join(dirname(require.resolve(`${pkg}/package.json`)), path);
const vite = bin('vite', 'bin/vite.js');
const next = bin('next', 'dist/bin/next');

const servers = [
  { dir: 'examples/vanilla-js', port: 4173, args: [vite, 'preview', '--port', '4173', '--strictPort'] },
  { dir: 'examples/react', port: 4174, args: [vite, 'preview', '--port', '4174', '--strictPort'] },
  { dir: 'examples/angular', port: 4175, args: [vite, 'preview', '--port', '4175', '--strictPort', '--outDir', 'dist/browser'] },
  { dir: 'examples/nextjs', port: 3100, args: [next, process.env.NEXT_DEV ? 'dev' : 'start', '--port', '3100'] },
];

const responds = (url) =>
  fetch(url, { signal: AbortSignal.timeout(5_000) }).then(
    () => true,
    () => false,
  );

async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

export default async function setup() {
  const children = [];
  const stopAll = () => Promise.all(children.map(stop));
  try {
    for (const { dir, port, args } of servers) {
      const url = `http://localhost:${port}`;
      if (await responds(url)) throw new Error(`Port ${port} is already in use`);
      const child = spawn(process.execPath, args, { cwd: resolve(dir), stdio: ['ignore', 'ignore', 'inherit'] });
      children.push(child);
      const deadline = Date.now() + 120_000;
      while (!(await responds(url))) {
        if (child.exitCode !== null) throw new Error(`Server in ${dir} exited with code ${child.exitCode}`);
        if (Date.now() > deadline) throw new Error(`Server in ${dir} did not start`);
        await new Promise((done) => setTimeout(done, 200));
      }
    }
  } catch (error) {
    await stopAll();
    throw error;
  }
  return stopAll;
}
