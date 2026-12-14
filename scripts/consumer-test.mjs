// Installs the tarballs into empty projects outside the workspace and uses them.
import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const tarballs = readdirSync('artifacts').filter((f) => f.endsWith('.tgz')).map((f) => resolve('artifacts', f));
// The Angular build tools are installed with the example, not at the root.
const version = (name) => {
  const roots = ['node_modules', 'examples/angular/node_modules'];
  const root = roots.find((r) => existsSync(`${r}/${name}/package.json`)) ?? roots[0];
  return JSON.parse(readFileSync(`${root}/${name}/package.json`, 'utf8')).version;
};
const dir = mkdtempSync(join(tmpdir(), 'mwm-consumer-'));
const run = (command) => execSync(command, { cwd: dir, stdio: 'inherit' });
const file = (name, text) => writeFileSync(join(dir, name), text);

try {
  file('package.json', JSON.stringify({ name: 'consumer', private: true, type: 'module' }));
  const extras = ['react', 'react-dom', 'typescript', '@types/react'].map((n) => `${n}@${version(n)}`);
  const others = tarballs.filter((t) => !t.includes('widget-manager-angular'));
  run(`npm install --no-audit --no-fund ${others.map((t) => `"${t}"`).join(' ')} ${extras.join(' ')}`);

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

// The Angular adapter gets its own project, which proves it needs neither UI package.
const app = mkdtempSync(join(tmpdir(), 'mwm-angular-'));
const runApp = (command) => execSync(command, { cwd: app, stdio: 'inherit', env: { ...process.env, NG_CLI_ANALYTICS: 'false' } });
const appFile = (name, value) => writeFileSync(join(app, name), typeof value === 'string' ? value : JSON.stringify(value));

try {
  appFile('package.json', { name: 'angular-consumer', private: true, type: 'module' });
  const needed = tarballs.filter((t) => /widget-manager-(core|angular)-/.test(t));
  const extras = [
    ...['core', 'common', 'compiler', 'platform-browser', 'compiler-cli', 'build'].map((n) => `@angular/${n}`),
    'rxjs',
    'typescript',
  ].map((n) => `${n}@${version(n)}`);
  // Consumers build with the CLI. This repository does not install it; it is released in step with the builder.
  extras.push(`@angular/cli@${version('@angular/build')}`);
  runApp(`npm install --no-audit --no-fund ${needed.map((t) => `"${t}"`).join(' ')} ${extras.join(' ')}`);

  appFile(
    'main.ts',
    `import { Component, computed } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import { injectWidgetManager, injectWidgetSnapshot, provideWidgetManager } from '@m.magd/widget-manager-angular';

type Payloads = { order: { orderId: string } };
const external = createWidgetManager<Payloads>();
external.register({ id: 'order', title: 'Order' });
export const providers = [
  provideWidgetManager(),
  provideWidgetManager({ manager: external }),
  provideWidgetManager({ createManager: () => createWidgetManager<Payloads, null>({ context: null }) }),
];
// @ts-expect-error a number is not a manager
provideWidgetManager({ manager: 42 });
// @ts-expect-error supplied and owned managers are exclusive
provideWidgetManager({ manager: external, createManager: () => external });

@Component({
  selector: 'app-root',
  providers: [provideWidgetManager({ manager: external })],
  template: '{{ order()?.state }}',
})
class App {
  private readonly manager = injectWidgetManager<Payloads, { log: () => void }>();
  private readonly snapshot = injectWidgetSnapshot();
  protected readonly order = computed(() => this.snapshot().widgets.find((w) => w.id === 'order'));

  constructor() {
    void this.manager.open('order', { orderId: '1' });
    this.manager.context.log satisfies () => void;
    // @ts-expect-error wrong payload type
    void this.manager.open('order', { orderId: 1 });
    // @ts-expect-error snapshots are read-only signals
    this.snapshot.set(this.snapshot());
  }
}

void bootstrapApplication(App);
`,
  );
  appFile('index.html', '<!doctype html><app-root></app-root>');
  appFile('tsconfig.json', {
    compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', lib: ['ES2022', 'DOM'], types: [], strict: true, experimentalDecorators: true },
    angularCompilerOptions: { strictTemplates: true },
    files: ['main.ts'],
  });
  appFile('angular.json', {
    version: 1,
    cli: { analytics: false },
    projects: {
      app: {
        projectType: 'application',
        root: '',
        architect: {
          build: {
            builder: '@angular/build:application',
            options: { browser: 'main.ts', index: 'index.html', tsConfig: 'tsconfig.json', outputPath: 'dist' },
          },
        },
      },
    },
  });
  runApp('npx ng build');
  console.log('angular: production build ok');

  // Declarations must also resolve for consumers on Node resolution, without skipLibCheck.
  runApp(`node -e "import('@m.magd/widget-manager-angular').then((m) => console.log('angular exports:', Object.keys(m).join(', ')))"`);
  appFile('types.ts', `export * from '@m.magd/widget-manager-angular';\n`);
  runApp('npx tsc --noEmit --strict --target es2022 --lib es2022,dom --module nodenext types.ts');
  console.log('angular types (nodenext): ok');
} finally {
  rmSync(app, { recursive: true, force: true });
}
