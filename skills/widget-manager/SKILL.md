---
name: widget-manager
description: Build or review widgets, tool panels and map tools with Widget Manager (@m.magd/widget-manager-core, -dom, -react, -angular) in Vanilla JavaScript, React, Next.js or Angular apps, especially GIS viewers. Use when installing these packages, registering widgets, writing lifecycle hooks, cancelling async work, fixing stale results or duplicated map handlers and draw tools, or testing widget cleanup.
license: MIT
metadata:
  package-version: "0.1.0"
  author: "Claude (Anthropic)"
---

# Widget Manager

A headless manager for widgets that are `closed`, `open` or `minimized`, with one active widget. It aborts signals and runs cleanups. It cannot stop code that ignores a signal, or release what was never registered.

Written for version 0.1.0. If the installed version differs, trust the `.d.ts` files in `node_modules/@m.magd/*/dist` over this document.

## 1. Install

Check the app's `package.json`, then install only what matches. Keep the quotes: PowerShell rejects a bare `@m.magd/...`.

| App | Command |
| --- | --- |
| Own UI, or Node | `npm install "@m.magd/widget-manager-core"` |
| Vanilla JavaScript | `npm install "@m.magd/widget-manager-core" "@m.magd/widget-manager-dom"` |
| React 18+ / Next.js | `npm install "@m.magd/widget-manager-core" "@m.magd/widget-manager-react"` |
| Angular 21 | `npm install "@m.magd/widget-manager-core" "@m.magd/widget-manager-angular"` |

The packages are ES modules only.

## 2. Rules

1. **The manager owns widget state.** Never mirror open, minimized or active in `useState`, a store or CSS classes. Read it from the manager.
2. **Map and service resources belong to lifecycle hooks**, not to UI components. By default content stays mounted while minimized, so a `useEffect` or renderer that attaches a map handler keeps it attached.
3. **Pick the lifetime:**

   | Resource | Acquire in | Release with |
   | --- | --- | --- |
   | layer, subscription kept while minimized | `onOpen` | `addCleanup` |
   | request for the current payload | `onOpen` and `onUpdate` | `payloadSignal` |
   | draw tool, map click handler | `onActivate` | `activeSignal` abort listener |

4. **Register the release immediately after acquiring**, before any other `await`.
5. **After every `await`, check the covering signal** before writing anything. Services may ignore cancellation and finish late.
6. **An abort listener added to an already aborted signal never runs.** If acquiring is async, check `aborted` first and release right away.
7. **Keep handles per session**: in the hook's closure, or in a `WeakMap` keyed by `signal`. Never in one module-level variable.
8. **A rejected `onOpen` closes the widget.** Catch data errors there and show them inside the panel.
9. **Never create a manager at module scope** in code a server runs.
10. **The core never imports the GIS SDK.** Adapt the SDK to your own interfaces and pass them as `context`.

## 3. Widget definitions (all frameworks)

`Services` is the app's adapter over its GIS SDK and APIs. Implement it with the real SDK (`createServices()` below); keep the widget code against the interface.

```ts
// widgets.ts
import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { LifecycleEvent } from '@m.magd/widget-manager-core';

export interface Handle {
  remove(): void;
}
export interface Point {
  x: number;
  y: number;
}
export interface Layer extends Handle {
  addPoint(point: Point): void;
}
export interface Services {
  map: {
    addLayer(): Layer;
    onClick(handler: (point: Point) => void): Handle;
    startMeasure(): Promise<Handle>;
  };
  fetchOrder(orderId: string, signal: AbortSignal): Promise<{ id: string; status: string }>;
}

export type Payloads = {
  drawing: undefined;
  measurement: undefined;
  'order-details': { orderId: string };
};

/** Data that hooks produce and the UI renders. */
export type OrderView = { phase: 'idle' | 'loading' | 'error' } | { phase: 'ready'; text: string };

function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type AppContext = Services & { order: ReturnType<typeof createStore<OrderView>> };

async function loadOrder({
  context,
  payload,
  payloadSignal,
}: LifecycleEvent<Payloads['order-details'], AppContext>) {
  if (!payload) return;
  context.order.set({ phase: 'loading' });
  try {
    const order = await context.fetchOrder(payload.orderId, payloadSignal);
    if (payloadSignal.aborted) return; // a newer order, or closed
    context.order.set({ phase: 'ready', text: `${order.id}: ${order.status}` });
  } catch {
    if (!payloadSignal.aborted) context.order.set({ phase: 'error' });
  }
}

export function createViewerManager(services: Services) {
  const context: AppContext = { ...services, order: createStore<OrderView>({ phase: 'idle' }) };
  const manager = createWidgetManager<Payloads, AppContext>({
    context,
    // Error objects may carry URLs or tokens: log names only.
    onError: ({ widgetId, hook, error }) =>
      console.error(widgetId, hook, error instanceof Error ? error.name : typeof error),
  });

  // One layer per session: a late, stale session cannot touch its replacement.
  const layers = new WeakMap<AbortSignal, Layer>();

  manager.register({
    id: 'drawing',
    title: 'Drawing',
    onOpen: ({ context, signal, addCleanup }) => {
      const layer = context.map.addLayer();
      layers.set(signal, layer);
      addCleanup(() => layer.remove());
    },
    onActivate: ({ context, signal, activeSignal }) => {
      if (activeSignal.aborted) return;
      const click = context.map.onClick((point) => layers.get(signal)?.addPoint(point));
      activeSignal.addEventListener('abort', () => click.remove(), { once: true });
    },
  });

  manager.register({
    id: 'measurement',
    title: 'Measurement',
    onActivate: async ({ context, activeSignal }) => {
      if (activeSignal.aborted) return;
      const tool = await context.map.startMeasure();
      // The user may have switched away while the tool was being created.
      if (activeSignal.aborted) return tool.remove();
      activeSignal.addEventListener('abort', () => tool.remove(), { once: true });
    },
  });

  manager.register({
    id: 'order-details',
    title: 'Order details',
    onOpen: (event) => {
      event.addCleanup(() => event.context.order.set({ phase: 'idle' }));
      return loadOrder(event);
    },
    onUpdate: loadOrder,
  });

  return manager;
}
```

Open with data from anywhere (another widget, a map click). Errors already reach `onError`, so only prevent the unhandled rejection:

```ts
// show-order.ts
import type { createViewerManager } from './widgets';

export function showOrder(manager: ReturnType<typeof createViewerManager>, orderId: string) {
  manager.open('order-details', { orderId }).catch(() => {});
}
```

## 4. Vanilla JavaScript

The app lays out the three containers; the library does not position them.

```ts
// main.ts
import { createWidgetUI } from '@m.magd/widget-manager-dom';
import type { WidgetRenderer } from '@m.magd/widget-manager-dom';
import '@m.magd/widget-manager-dom/styles.css';
import { createViewerManager } from './widgets';
import type { AppContext, Services } from './widgets';

// A renderer only draws. Its `signal` means "content unmounted", not "widget closed".
const renderOrder: WidgetRenderer<unknown, AppContext> = ({ body, context, signal }) => {
  const draw = () => {
    const view = context.order.get();
    body.textContent = view.phase === 'ready' ? view.text : view.phase;
  };
  signal.addEventListener('abort', context.order.subscribe(draw), { once: true });
  draw();
};

export function mountViewer(
  services: Services,
  elements: { menu: HTMLElement; panels: HTMLElement; dock: HTMLElement },
) {
  const manager = createViewerManager(services);
  const ui = createWidgetUI({ manager, ...elements, renderers: { 'order-details': renderOrder } });
  return {
    manager,
    /** Manager first, so hooks release map resources; then the UI. */
    async unmount() {
      await manager.destroy();
      ui.destroy();
    },
  };
}
```

`ui.destroy()` does not destroy the manager. `manager.destroy()` rejects with `TEARDOWN_IN_PROGRESS` while an async `onClose` or cleanup is still running; keep teardown synchronous, or retry after it settles.

## 5. React

```tsx
// Viewer.tsx
'use client';

import { WidgetContent, WidgetDock, WidgetHost, WidgetMenu, WidgetProvider, useWidgetManager } from '@m.magd/widget-manager-react';
import { useState, useSyncExternalStore } from 'react';
import { createServices } from './services'; // your GIS adapter
import { createViewerManager } from './widgets';
import type { AppContext, Payloads } from './widgets';

function OrderDetails() {
  const { order } = useWidgetManager<Payloads, AppContext>().context;
  const view = useSyncExternalStore(order.subscribe, order.get, order.get);
  return <WidgetContent>{view.phase === 'ready' ? view.text : view.phase}</WidgetContent>;
}

// Outside the component, so widgets are not remounted on every render.
const components = { 'order-details': OrderDetails };

export default function Viewer() {
  const [services] = useState(createServices);
  return (
    <WidgetProvider createManager={() => createViewerManager(services)}>
      <WidgetMenu />
      <WidgetHost components={components} />
      <WidgetDock />
    </WidgetProvider>
  );
}
```

Import the stylesheet once: `import '@m.magd/widget-manager-react/styles.css';`

- With `createManager`, each mounted provider gets its own manager and destroys it on unmount. React may call the function more than once (Strict Mode, discarded renders), so it may only create and register: no map calls. With `manager={...}` you create and destroy the manager yourself.
- If the map view is created asynchronously, render the provider after the view exists, and give it a `key` that changes when the view is replaced.
- Hooks: `useWidgetManager()`, `useWidgets()`, `useWidgetState(id)`, `useActiveWidgetId()`.

## 6. Next.js (App Router)

Put `Viewer.tsx` (above, with `'use client'`), `widgets.ts` and `services.ts` in `app/viewer/`. Never create the manager in a server component. `createServices()` also runs during server rendering, so neither importing `services.ts` nor calling it may touch `window`; load browser-only map code with `next/dynamic` and `ssr: false` from a client component.

```tsx
// app/viewer/page.tsx
import Viewer from './Viewer';

export default function ViewerPage() {
  return <Viewer />;
}
```

```tsx
// app/layout.tsx
import '@m.magd/widget-manager-react/styles.css';
import type { ReactNode } from 'react';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
```

## 7. Angular 21

The adapter has no UI components: render from the snapshot signal in your own templates. `widgets.ts` is the file from section 3.

```ts
// viewer.ts
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { injectWidgetManager, injectWidgetSnapshot, provideWidgetManager } from '@m.magd/widget-manager-angular';
import { createServices } from './services'; // your GIS adapter
import { createViewerManager } from './widgets';
import type { AppContext } from './widgets';

@Component({
  selector: 'app-viewer',
  providers: [provideWidgetManager({ createManager: () => createViewerManager(createServices()) })],
  template: `
    @for (widget of snapshot().widgets; track widget.id) {
      <button type="button" [attr.aria-pressed]="widget.state === 'open'" (click)="run(manager.open(widget.id))">
        {{ widget.title }}
      </button>
    }
    @for (widget of mounted(); track widget.sessionId) {
      <section [hidden]="widget.state !== 'open'">
        <h2>{{ widget.title }}</h2>
        <button type="button" (click)="run(manager.minimize(widget.id))">Minimize</button>
        <button type="button" (click)="run(manager.close(widget.id))">Close</button>
        @if (widget.id === 'order-details') {
          <p>{{ orderText() }}</p>
        }
      </section>
    }
    @for (widget of snapshot().widgets; track widget.id) {
      @if (widget.state === 'minimized') {
        <button type="button" (click)="run(manager.restore(widget.id))">Restore {{ widget.title }}</button>
      }
    }
  `,
})
export class Viewer {
  // Snapshot ids are plain strings, so the id type is left open here.
  protected readonly manager = injectWidgetManager<Record<string, unknown>, AppContext>();
  protected readonly snapshot = injectWidgetSnapshot();
  protected readonly mounted = computed(() =>
    this.snapshot().widgets.filter((w) => w.state === 'open' || (w.state === 'minimized' && w.behavior.keepAlive)),
  );
  private readonly order = signal(this.manager.context.order.get());
  protected readonly orderText = computed(() => {
    const view = this.order();
    return view.phase === 'ready' ? view.text : view.phase;
  });

  constructor() {
    const { order } = this.manager.context;
    inject(DestroyRef).onDestroy(order.subscribe(() => this.order.set(order.get())));
  }

  protected run(operation: Promise<unknown>) {
    operation.catch(() => {}); // hook errors already reached onError
  }
}
```

- `createManager` destroys the manager with the component or application that declares the provider. Route `providers` are kept after navigation, so provide it on the routed component for one manager per visit. It runs in an injection context, so it can `inject()` services. With `{ manager }` you destroy it yourself.
- Do not copy widget state into your own signals: derive it with `computed` from `injectWidgetSnapshot()`.
- Do not call manager operations from a template expression or `computed`; inside an `effect`, wrap them in `untracked`.
- Where code opens a widget with a payload, inject `injectWidgetManager<Payloads, AppContext>()` to have it checked.
- Server-side rendering is not tested; Angular 22 is not supported yet.

## 8. API facts

Do not invent methods. This is the whole manager surface.

- **Manager:** `register`, `unregister`, `updateWidget`, `open(id, payload?)`, `close`, `minimize`, `restore`, `activate`, `getWidget`, `getWidgets`, `getState`, `getSnapshot`, `subscribe(listener)`, `on(event, handler)`, `destroy`, `context`, `policy`.
- **Events:** `registered`, `unregistered`, `statechange`, `activechange`, `error`.
- **Options:** `policy` (`'exclusive'` default, `'multiple'`, `'group-exclusive'`), `context`, `onError`.
- **Hooks:** `onOpen`, `onUpdate`, `onActivate`, `onDeactivate`, `onMinimize`, `onRestore`, `onClose`, `onDestroy`, plus `load` for lazy hooks. All but `onDestroy` receive `widgetId`, `context`, `payload`, `signal`, `payloadSignal`, `activeSignal`, `addCleanup`.
- **Behaviour:** operations resolve `false` for no-ops. `open(id)` without a payload keeps the current one. A second `open` while `onOpen` is pending resolves at once; use the snapshot's `pending`. The first call's promise then also covers the `onUpdate` for the newer payload. No hook is delivered before `onOpen` succeeds, except `onClose` and `onDestroy`.
- **`exclusive`:** opening one widget minimizes the other. If that one has `behavior.minimizable: false`, `open` rejects with `POLICY_CONFLICT`.
- There is no `toggle`, `closeAll`, persistence or panel dragging. Build these in the app if needed.

## 9. Anti-patterns

| Wrong | Right |
| --- | --- |
| `const [isOpen, setOpen] = useState()` | `useWidgetState(id)?.state` (Angular: `computed` from `injectWidgetSnapshot()`) |
| map handler in `useEffect` or a renderer | `onActivate` + `activeSignal` |
| `await fetch(url)` then write | pass `payloadSignal`, then check `aborted` |
| `signal` for the current request | `payloadSignal` |
| release only in `onClose` | `addCleanup` next to the acquisition |
| draw tool released only in `onClose` | tie it to `activeSignal` |
| `const manager = createWidgetManager()` at module scope with SSR | `createManager` on the provider |
| adding and removing DOM panels by hand | `WidgetHost` or `createWidgetUI` |

## 10. Validate

Run the app's build and type check, then test the lifecycle with fake services that count live resources. No DOM is needed. This uses Vitest (`npm install -D vitest`):

```ts
// lifecycle.test.ts
import { expect, it } from 'vitest';
import { createViewerManager } from './widgets';
import type { Services } from './widgets';

function fakeServices() {
  const live = new Set<string>();
  const pending: Array<() => void> = [];
  const handle = (kind: string) => {
    const name = `${kind}-${Math.random()}`;
    live.add(name);
    return { remove: () => void live.delete(name) };
  };
  const count = (kind: string) => [...live].filter((name) => name.startsWith(kind)).length;
  const services: Services = {
    map: {
      addLayer: () => ({ ...handle('layer'), addPoint() {} }),
      onClick: () => handle('click'),
      startMeasure: async () => handle('measure'),
    },
    // Ignores the signal and resolves only when told to, like a slow service.
    fetchOrder: (id) => new Promise((resolve) => pending.push(() => resolve({ id, status: 'ok' }))),
  };
  return { services, count, pending, live };
}

it('releases map resources and never duplicates handlers', async () => {
  const { services, count, live } = fakeServices();
  const manager = createViewerManager(services);
  await manager.open('drawing');
  for (let i = 0; i < 3; i++) {
    await manager.minimize('drawing');
    expect([count('layer'), count('click')]).toEqual([1, 0]);
    await manager.restore('drawing');
    expect([count('layer'), count('click')]).toEqual([1, 1]);
  }
  await manager.close('drawing');
  expect(live.size).toBe(0);
});

it('releases a tool that arrives after the user switched away', async () => {
  const { services, live } = fakeServices();
  const manager = createViewerManager(services);
  const opening = manager.open('measurement');
  await manager.minimize('measurement');
  await opening;
  expect(live.size).toBe(0);
});

it('ignores a stale response and leaves nothing after destroy', async () => {
  const { services, pending, live } = fakeServices();
  const manager = createViewerManager(services);
  await manager.open('order-details');
  const first = manager.open('order-details', { orderId: 'a' });
  const second = manager.open('order-details', { orderId: 'b' });
  pending[1]!(); // the new response arrives first
  await second;
  pending[0]!(); // the old one arrives last
  await first;
  expect(manager.context.order.get()).toEqual({ phase: 'ready', text: 'b: ok' });
  await manager.destroy();
  expect(live.size).toBe(0);
});
```

In the running app also confirm: switching tools leaves one map handler, closing removes the widget's layer, and reopening does not show old data.

## Official guides

- [Public API](https://github.com/aboulmagdApp/widget-manager/blob/v0.1.0/guides/public-api.md)
- [Lifecycle](https://github.com/aboulmagdApp/widget-manager/blob/v0.1.0/guides/lifecycle.md)
- [Resource ownership for GIS widgets](https://github.com/aboulmagdApp/widget-manager/blob/v0.1.0/guides/resource-ownership.md)
- [State machine and opening policies](https://github.com/aboulmagdApp/widget-manager/blob/v0.1.0/guides/state-machine.md)
- [Widget configuration](https://github.com/aboulmagdApp/widget-manager/blob/v0.1.0/guides/configuration.md)

## Credits

This skill was created by Claude, Anthropic's AI assistant. [Widget Manager](https://github.com/aboulmagdApp/widget-manager) is created and maintained by Mohamed Aboulmagd.
