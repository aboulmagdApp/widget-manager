# Widget Manager

A headless TypeScript widget manager for map viewers and similar apps, with plain JavaScript and React/Next.js UIs and an Angular adapter.

[![CI](https://img.shields.io/github/actions/workflow/status/aboulmagdApp/widget-manager/ci.yml?branch=main&label=CI)](https://github.com/aboulmagdApp/widget-manager/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40m.magd%2Fwidget-manager-core?label=npm)](https://www.npmjs.com/package/@m.magd/widget-manager-core)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Live demo](https://img.shields.io/badge/demo-live-brightgreen)](https://widget-manager-demo.vercel.app/viewer)

## Live Demo

Try the Next.js example (Arabic, right-to-left): <https://widget-manager-demo.vercel.app/viewer>

The styling is intentionally minimal: the demo is there to show the headless lifecycle and cleanup, not a design. Open Drawing or Measurement (الرسم, القياس) and watch the map handlers attach and release.

## Why Widget Manager?

A viewer with several tools and panels tends to hit the same bugs:

- **Stale async results.** A slow request finishes after the user has picked something else, or closed the panel, and overwrites what is on screen.
- **Tangled panel state.** Open, minimized and active flags spread across components drift apart, and two tools end up active at once.
- **Lingering listeners and tools.** A map click handler or draw tool stays attached after its panel is gone.

The core keeps the state of every widget in one place (`closed`, `open`, `minimized`, plus a single active widget), applies an [opening policy](guides/state-machine.md#opening-policies) and runs [lifecycle hooks](guides/lifecycle.md) that receive `AbortSignal`s. Cancellation is cooperative: the manager aborts the signals and runs registered cleanups, and your hooks have to honor them.

## Architecture

```mermaid
graph TD
  dom["@m.magd/widget-manager-dom<br/>plain JavaScript UI"] --> core["@m.magd/widget-manager-core<br/>headless, zero runtime dependencies"]
  react["@m.magd/widget-manager-react<br/>React 18+ and Next.js UI"] --> core
  angular["@m.magd/widget-manager-angular<br/>Angular 21 DI and signals"] --> core
```

The `dom`, `react` and `angular` packages depend on the core and not on each other. The core has no runtime dependencies and no DOM access.

## Packages

| Package | Purpose | Install |
| --- | --- | --- |
| [`core`](https://www.npmjs.com/package/@m.magd/widget-manager-core) | Registry, state, policies, lifecycle, events. Use it alone to build your own UI. | `npm install "@m.magd/widget-manager-core"` |
| [`dom`](https://www.npmjs.com/package/@m.magd/widget-manager-dom) | Toolbar, panels and dock for plain JavaScript | `npm install "@m.magd/widget-manager-core" "@m.magd/widget-manager-dom"` |
| [`react`](https://www.npmjs.com/package/@m.magd/widget-manager-react) | Provider, hooks and components for React 18+ and Next.js. `react` is a peer dependency. | `npm install "@m.magd/widget-manager-core" "@m.magd/widget-manager-react"` |
| [`angular`](https://www.npmjs.com/package/@m.magd/widget-manager-angular) | Provider and signals for Angular 21, without UI components. `@angular/core` is a peer dependency. | `npm install "@m.magd/widget-manager-core" "@m.magd/widget-manager-angular"` |

Install only what matches your stack. All packages are ES modules with TypeScript declarations.

Package names are quoted to ensure installation commands work across PowerShell, Windows CMD, Bash, and Zsh.

## Quick start

### Core (any environment)

```ts
import { createWidgetManager } from '@m.magd/widget-manager-core';

const manager = createWidgetManager();
manager.register({ id: 'search', title: 'Search' });

await manager.open('search');
await manager.minimize('search');
await manager.restore('search');
await manager.close('search');
await manager.destroy();
```

### Plain JavaScript

```js
import { createWidgetManager } from '@m.magd/widget-manager-core';
import { createWidgetUI } from '@m.magd/widget-manager-dom';
import '@m.magd/widget-manager-dom/styles.css'; // optional theme

const manager = createWidgetManager();
manager.register({ id: 'search', title: 'البحث' });

const ui = createWidgetUI({
  manager,
  menu: document.querySelector('#widget-menu'),
  panels: document.querySelector('#widget-area'),
  dock: document.querySelector('#widget-dockbar'),
  dir: 'rtl',
  renderers: {
    search: ({ body, signal }) => {
      const button = document.createElement('button');
      button.textContent = 'Go';
      button.addEventListener('click', () => console.log('search'), { signal });
      body.append(button);
    },
  },
});

// later
ui.destroy();
await manager.destroy();
```

A renderer may return `{ update(widget), destroy() }`, and may be `async` (a loading state is shown):

```js
renderers: {
  order: async (api) => (await import('./order.js')).render(api),
}
```

### React

```tsx
import { createWidgetManager } from '@m.magd/widget-manager-core';
import { WidgetProvider, WidgetMenu, WidgetHost, WidgetDock, WidgetContent } from '@m.magd/widget-manager-react';
import '@m.magd/widget-manager-react/styles.css';
import { lazy } from 'react';

function createManager() {
  const manager = createWidgetManager();
  manager.register({ id: 'search', title: 'Search' });
  manager.register({ id: 'order', title: 'Order' });
  return manager;
}

const components = {
  search: () => <WidgetContent>Search form</WidgetContent>,
  order: lazy(() => import('./Order')),
};

export function Viewer() {
  return (
    <WidgetProvider createManager={createManager}>
      <WidgetMenu />
      <WidgetHost components={components} />
      <WidgetDock />
    </WidgetProvider>
  );
}
```

Define `components` outside the component (or memoize it) so widgets are not remounted.

Hooks: `useWidgetManager()`, `useWidgetState(id)`, `useWidgets()`, `useActiveWidgetId()`.

Ownership: with `createManager` the provider destroys the manager on unmount. With `manager={...}` you own it.

### Next.js (App Router)

Create the provider in a client component and render it from a server page:

```tsx
// app/viewer/Viewer.tsx
'use client';
import dynamic from 'next/dynamic';
import { WidgetProvider, WidgetMenu, WidgetHost } from '@m.magd/widget-manager-react';

const Map = dynamic(() => import('./Map'), { ssr: false }); // browser-only (ArcGIS)

export default function Viewer() {
  return (
    <WidgetProvider createManager={createManager} dir="rtl">
      <WidgetMenu />
      <WidgetHost components={components} />
      <Map />
    </WidgetProvider>
  );
}
```

```tsx
// app/viewer/page.tsx (server component)
import Viewer from './Viewer';
export default function Page() {
  return <Viewer />;
}
```

Rules:

- Never create a manager at module scope in code the server runs; it would be shared between requests. `createManager` gives each provider its own.
- Import `@m.magd/widget-manager-react/styles.css` in `app/layout.tsx`.
- ArcGIS stays in your application: load map components with `next/dynamic` and `ssr: false`, and hand services to widgets through `context` (see [configuration](guides/configuration.md#application-context)).

See [examples/nextjs](examples/nextjs) for a complete RTL viewer.

### Angular 21

The adapter provides the manager and exposes its snapshot as a signal; the templates are yours.

```ts
@Component({
  selector: 'app-workspace',
  providers: [provideWidgetManager({ createManager })],
  template: `
    @for (widget of snapshot().widgets; track widget.id) {
      <button type="button" (click)="open(widget.id)">{{ widget.title }}</button>
    }
  `,
})
export class Workspace {
  private readonly manager = injectWidgetManager();
  protected readonly snapshot = injectWidgetSnapshot();

  protected open(id: string) {
    this.manager.open(id).catch((error: unknown) => console.error(error));
  }
}
```

See the [package README](packages/angular/README.md) for ownership and rules, and [examples/angular](examples/angular), an interactive workspace with a toolbar, panels and dock.

## Cancellation by Design

Every lifecycle hook except `onDestroy` receives three signals:

| Signal | Aborted when | Use it for |
| --- | --- | --- |
| `signal` | the session closes | layers, subscriptions, anything kept while minimized |
| `payloadSignal` | a newer payload arrives, or the session closes | requests for that payload |
| `activeSignal` | the widget stops being active (switched away, minimized or closed) | draw tools, map click handlers |

Pass the signal to work that accepts it, and check it again after the last `await` before changing anything:

```ts
import { createWidgetManager } from '@m.magd/widget-manager-core';

type Payloads = { 'order-details': { orderId: string } };

declare function render(order: unknown): void; // your UI code

async function load(payload: Payloads['order-details'] | undefined, payloadSignal: AbortSignal) {
  if (!payload) return;
  const response = await fetch(`/api/orders/${encodeURIComponent(payload.orderId)}`, { signal: payloadSignal });
  const order: unknown = await response.json();
  if (payloadSignal.aborted) return; // superseded or closed while we were waiting
  render(order);
}

const manager = createWidgetManager<Payloads>();
manager.register({
  id: 'order-details',
  title: 'Order details',
  onOpen: ({ payload, payloadSignal }) => load(payload, payloadSignal),
  onUpdate: ({ payload, payloadSignal }) => load(payload, payloadSignal),
});

await manager.open('order-details', { orderId: '1' });
```

For resources that live as long as the session, register a release with `addCleanup`. See [resource ownership](guides/resource-ownership.md) for the full pattern.

## UI customization

| Need | Plain JavaScript | React |
| --- | --- | --- |
| Colors, size, font | CSS variables `--mwm-*` | same |
| No default theme | don't import `styles.css` | same |
| Icons | `renderIcon` | `renderIcon` on the provider |
| Panel markup | `createShell` | `renderShell` on `WidgetHost`, or compose `WidgetShell` / `WidgetHeader` |
| Menu / dock items | `renderIcon`, CSS | `renderItem` |
| Fully custom UI | use the core and `manager.subscribe` | use the hooks |

```css
:where(.mwm-menu, .mwm-panels, .mwm-dock) {
  --mwm-accent: #0f766e;
  --mwm-panel-width: 420px;
}
```

Variables: `--mwm-surface`, `--mwm-surface-alt`, `--mwm-text`, `--mwm-border`, `--mwm-accent`, `--mwm-accent-text`, `--mwm-radius`, `--mwm-shadow`, `--mwm-panel-width`, `--mwm-font`.

The library does not position the toolbar, panel area or dock on the page; your layout does. Tabs are ordinary widget content (an element with class `mwm-tabs` picks up the default styling).

## Metadata, resizing and rejected clicks

```js
manager.register({ id: 'search', title: 'Search', layout: { width: 420, minWidth: 320, maxWidth: 800, resizable: true } });
manager.updateWidget('search', { badge: 3, disabled: false });

createWidgetUI({ manager, panels, menu, onPolicyConflict: ({ widgetId, blockingWidgetId }) => {} });
// React: <WidgetProvider onPolicyConflict={...}>
```

See [configuration](guides/configuration.md#changing-metadata).

## RTL and accessibility

- Pass `dir="rtl"` / `dir: 'rtl'`, or set it on `<html>`. Styles use logical properties.
- Default labels are English; pass `labels` for Arabic.
- The menu is a toolbar with one tab stop; arrow keys, Home and End move between items.
- Opening from the menu or dock focuses the panel; Escape minimizes it; closing returns focus to the menu item. Programmatic `open()` does not move focus.
- Panels are non-modal, so focus is not trapped.
- Disabled menu and dock buttons use `aria-disabled`, so they stay focusable.
- The resize handle is a keyboard-operable separator; its direction follows RTL/LTR.

## Documentation

- [Public API](guides/public-api.md)
- [Widget configuration](guides/configuration.md)
- [State machine and opening policies](guides/state-machine.md)
- [Lifecycle](guides/lifecycle.md)
- [Resource ownership for GIS widgets](guides/resource-ownership.md)

## Agent Skill

[`skills/widget-manager`](skills/widget-manager/SKILL.md) is an instruction file for coding agents. It helps an agent add Widget Manager to your app or review existing widgets: installation, lifecycle hooks, cancellation, resource cleanup and lifecycle tests, for plain JavaScript, React, Next.js and Angular. It is written for version 0.1.0.

The skill was created by Claude, Anthropic's AI assistant. Widget Manager is created and maintained by Mohamed Aboulmagd.

To use it with Claude Code, copy that folder into your application's `.claude/skills/` directory (or `~/.claude/skills/` for all your projects). From your application's root, with this repository cloned next to it:

```powershell
# PowerShell
New-Item -ItemType Directory -Force .claude\skills
Copy-Item -Recurse ..\widget-manager\skills\widget-manager .claude\skills\
```

```bash
# Bash
mkdir -p .claude/skills
cp -r ../widget-manager/skills/widget-manager .claude/skills/
```

Then ask for what you need, for example "add a measurement tool with Widget Manager", or invoke it with `/widget-manager`.

## Examples

Build the packages first (`npm run build`).

| Example | Command | URL |
| --- | --- | --- |
| Vanilla JavaScript | `npm run dev -w example-vanilla-js` | http://localhost:5173 |
| React | `npm run dev -w example-react` | http://localhost:5174 |
| Next.js | `npm run dev -w example-nextjs` | http://localhost:3100/viewer |
| Angular | `npm run dev -w example-angular` | http://localhost:5175 |

## Develop

Working on this repository requires Node 24.15 or newer within the 24 line. The published packages are ES modules with no such requirement.

```sh
npm ci
npm run build          # packages
npm test               # unit and component tests
npm run typecheck
npm run lint

npm run build:examples
npm run test:e2e       # uses the installed Google Chrome
npm run test:react18   # React adapter tests against React 18 (needs the network)

npm run pack:packages  # tarballs in artifacts/
npm run test:consumer  # installs the tarballs into an empty project
npm run bench
```

## Contributing, feedback and showcase

Bug reports, ideas and pull requests for the library or the demo are welcome: open an [issue](https://github.com/aboulmagdApp/widget-manager/issues), and see [CONTRIBUTING.md](CONTRIBUTING.md) before starting a large change. If you build something with it, feel free to share it in an issue too.

Report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
