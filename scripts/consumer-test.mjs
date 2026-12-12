// Installs the tarballs into an empty project outside the workspace and uses them.
import { execSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const tarballs = readdirSync('artifacts').filter((f) => f.endsWith('.tgz')).map((f) => resolve('artifacts', f));
const version = (name) => JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')).version;
const dir = mkdtempSync(join(tmpdir(), 'mwm-consumer-'));
const run = (command) => execSync(command, { cwd: dir, stdio: 'inherit' });
const file = (name, text) => writeFileSync(join(dir, name), text);

try {
  file('package.json', JSON.stringify({ name: 'consumer', private: true, type: 'module' }));
  const extras = ['react', 'react-dom', 'typescript', '@types/react'].map((n) => `${n}@${version(n)}`);
  run(`npm install --no-audit --no-fund ${tarballs.map((t) => `"${t}"`).join(' ')} ${extras.join(' ')}`);

  file(
    'run.mjs',
    `import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import { createWidgetUI } from '@m.magd/widget-manager-dom';
import { WidgetMenu, WidgetProvider } from '@m.magd/widget-manager-react';

const manager = createWidgetManager();
manager.register({ id: 'a', title: 'Alpha' });
await manager.open('a');
assert.equal(manager.getState('a'), 'open');
assert.equal(manager.context, undefined);
assert.equal(manager.updateWidget('a', { badge: 1 }), true);
assert.equal(typeof createWidgetUI, 'function');
const html = renderToString(createElement(WidgetProvider, { manager }, createElement(WidgetMenu)));
assert.match(html, /Alpha/);
const entry = new URL(import.meta.resolve('@m.magd/widget-manager-react'));
for (const path of ['providers/WidgetProvider.js', 'components/WidgetHost.js', 'hooks/index.js']) {
  assert.match(readFileSync(new URL(path, entry), 'utf8'), /^'use client';/, path);
}
for (const css of ['@m.magd/widget-manager-dom/styles.css', '@m.magd/widget-manager-react/styles.css']) import.meta.resolve(css);
await manager.destroy();
console.log('runtime: ok');
`,
  );
  run('node run.mjs');

  file(
    'types.ts',
    `import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { WidgetRenderer } from '@m.magd/widget-manager-dom';
import { useWidgetState, WidgetProvider } from '@m.magd/widget-manager-react';
import { createElement } from 'react';

const manager = createWidgetManager<{ order: { orderId: string } }, { log: (m: string) => void }>({
  context: { log: () => {} },
});
manager.register({
  id: 'order',
  title: 'Order',
  onOpen: ({ context, payload }) => context.log(payload?.orderId ?? 'open'),
});
// @ts-expect-error unmapped id cannot be registered
manager.register({ id: 'nope', title: 'Nope' });
// @ts-expect-error hook payload type must match the id
manager.register({ id: 'order', title: 'x', onOpen: (e: { payload: number | undefined }) => void e.payload });
// @ts-expect-error a declared context type must be provided
createWidgetManager<{ order: string }, { log: () => void }>();
createWidgetManager().register({ id: 'dynamic', title: 'Dynamic' });
export const provider = createElement(WidgetProvider, { manager });
// @ts-expect-error a number is not a manager
export const badProvider = createElement(WidgetProvider, { manager: 42 });
void manager.open('order', { orderId: '1' });
// @ts-expect-error wrong payload type
void manager.open('order', { orderId: 1 });
// @ts-expect-error unknown widget id
void manager.open('nope');
export const renderer: WidgetRenderer = ({ body }) => void body;
manager.updateWidget('order', { title: 't', badge: 1, tooltip: 'x', showInMenu: false, disabled: true });
// @ts-expect-error grouping cannot be updated
manager.updateWidget('order', { group: 'g' });
manager.register({ id: 'order', title: 't', layout: { width: 420, minWidth: 320, maxWidth: 800, resizable: true } });
createWidgetManager<{ order: string }, null>({ context: null });
export const conflict = createElement(WidgetProvider, {
  manager,
  onPolicyConflict: ({ widgetId, blockingWidgetId }) => void [widgetId, blockingWidgetId],
});
export const useIt = () => useWidgetState('order')?.state;
`,
  );
  for (const mode of ['--module nodenext', '--module esnext --moduleResolution bundler']) {
    run(`npx tsc --noEmit --strict --target es2022 --lib es2022,dom ${mode} types.ts`);
    console.log(`types (${mode}): ok`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
