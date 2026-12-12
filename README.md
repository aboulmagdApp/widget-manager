# widget-manager

Framework-agnostic widget management for map viewers and similar applications: a headless core with plain JavaScript and React/Next.js UIs.

## Live Demo

Try the Next.js example (Arabic, right-to-left): <https://widget-manager-demo.vercel.app/viewer>

The styling is intentionally minimal. The demo is there to show the widget lifecycle, panel state and async cleanup: open Drawing or Measurement (الرسم, القياس) and watch the map handlers attach and release.

Ideas, feedback and pull requests for the library or the demo are welcome. If you build something with it, feel free to share it in an [issue](https://github.com/aboulmagdApp/widget-manager/issues).

```text
Vanilla JavaScript ── @m.magd/widget-manager-dom ────┐
React ─────────────── @m.magd/widget-manager-react ──┼── @m.magd/widget-manager-core
Next.js ───────────── @m.magd/widget-manager-react ──┘
```

| Package | Contents | Runtime dependencies |
| --- | --- | --- |
| `@m.magd/widget-manager-core` | Registry, state, policies, lifecycle, events | none |
| `@m.magd/widget-manager-dom` | Toolbar, panels, dock for plain JavaScript | core |
| `@m.magd/widget-manager-react` | Provider, hooks, components (React 18+, Next.js) | core; `react` is a peer |

ESM only, with TypeScript declarations.

## Develop

Working on this repository requires Node 24.15 or newer within the 24 line. The published packages are ES modules with no such requirement. See [CONTRIBUTING.md](CONTRIBUTING.md).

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

## Examples

Build the packages first (`npm run build`).

| Example | Command | URL |
| --- | --- | --- |
| Vanilla JavaScript | `npm run dev -w example-vanilla-js` | http://localhost:5173 |
| React | `npm run dev -w example-react` | http://localhost:5174 |
| Next.js | `npm run dev -w example-nextjs` | http://localhost:3100/viewer |

## Install

```sh
npm install @m.magd/widget-manager-core @m.magd/widget-manager-react   # React / Next.js
npm install @m.magd/widget-manager-core @m.magd/widget-manager-dom     # plain JavaScript
```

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

## License

[MIT](LICENSE)
