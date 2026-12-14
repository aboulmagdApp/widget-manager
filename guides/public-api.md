# Public API

## `@m.magd/widget-manager-core`

### `createWidgetManager<Payloads, Context>(options?)`

| Option | Type | Default |
| --- | --- | --- |
| `policy` | `'exclusive' \| 'multiple' \| 'group-exclusive'` | `'exclusive'` |
| `context` | `Context` | `undefined`. Passed to hooks exactly as given, including `null`. Required when `Context` does not admit `undefined`. |
| `onError` | `({ widgetId, hook, error }) => void` | logs widget id, hook and error type ([why](lifecycle.md#error-reporting)) |

### Manager

| Member | Returns | Notes |
| --- | --- | --- |
| `register(definition)` | `void` | Throws `INVALID_DEFINITION`, `DUPLICATE_ID` or `DESTROYED`. |
| `unregister(id)` | `Promise<boolean>` | Closes (even if not closable), calls `onDestroy`. `false` if unknown. |
| `updateWidget(id, patch)` | `boolean` | Changes [presentation metadata](configuration.md#changing-metadata). `false` if nothing changed. Throws `NOT_FOUND`, `DESTROYED` or `INVALID_DEFINITION`. |
| `open(id, payload?)` | `Promise<boolean>` | Opens, restores or activates. `false` if disabled and not already open. |
| `close(id)` | `Promise<boolean>` | |
| `minimize(id)` | `Promise<boolean>` | |
| `restore(id)` | `Promise<boolean>` | Only from `minimized`, and not while disabled. |
| `activate(id)` | `Promise<boolean>` | Only an open, inactive widget. |
| `getWidget(id)` | `WidgetSnapshot \| undefined` | |
| `getWidgets()` | `readonly WidgetSnapshot[]` | By `order`, then registration. |
| `getState(id)` | `WidgetState \| undefined` | |
| `getSnapshot()` | `{ widgets, activeWidgetId, destroyed, sequence }` | Frozen; stable until a change. |
| `subscribe(listener)` | unsubscribe | Called after every change. |
| `on(event, handler)` | unsubscribe | `registered`, `unregistered`, `statechange`, `activechange`, `error`. |
| `destroy()` | `Promise<void>` | Rejects with `DESTROY_IN_PROGRESS` while running, and with `TEARDOWN_IN_PROGRESS` while a `close` or `unregister` is unfinished; resolves once done. |
| `context`, `policy` | | |

Operations resolve `true` if something changed, `false` for a no-op. They reject with `WidgetError` whose `code` is:

| Code | Meaning |
| --- | --- |
| `NOT_FOUND` | Unknown widget id. |
| `DESTROYED` | Manager is destroyed or being destroyed. |
| `DESTROY_IN_PROGRESS` | `destroy()` called while teardown is running. |
| `TEARDOWN_IN_PROGRESS` | `destroy()` called while a `close` or `unregister` is still releasing resources. Nothing changed; [retry](lifecycle.md#destroy-and-unfinished-closes) after it settles. |
| `LOAD_IN_PROGRESS` | A widget was closed during its `load` and opened again before that `load` settled. Nothing changed; retry after it settles. |
| `POLICY_CONFLICT` | The open policy needs a non-minimizable widget minimized. `blockingWidgetId` names it. Nothing changed. |
| `LIFECYCLE_FAILED` | A hook, cleanup or `load` threw; original error in `cause`. |

### Notification order

Each state change has a `sequence` number, carried by the snapshot and by every event. Subscribers are called first, then `statechange`, `activechange` and `registered`/`unregistered`. A change made *by* a subscriber or handler is delivered after everyone has received the current one, so all listeners see changes in the order they were committed. `getSnapshot()` always returns the latest state, which during delivery may be newer than the notification being handled; compare `sequence` if that matters.

### `WidgetSnapshot`

`id`, `title`, `icon`, `badge`, `tooltip`, `disabled`, `group`, `order`, `showInMenu`, `showInDock`, `behavior`, `layout`, `meta`, `state`, `active`, `pending`, `payload`, `sessionId`.

### Typed payloads

```ts
type Payloads = {
  search: undefined;
  'order-details': { orderId: string };
};
const manager = createWidgetManager<Payloads>();

await manager.open('order-details', { orderId: '1' }); // ok
await manager.open('order-details', { orderId: 1 });   // type error
await manager.open('typo');                               // type error
```

`register` is typed the same way: the `id` must be a key of the map, and the hooks receive that key's payload type.

```ts
manager.register({ id: 'order-details', title: 'Order', onOpen: ({ payload }) => payload?.orderId });
manager.register({ id: 'typo', title: 'Typo' }); // type error
```

A definition declared on its own needs a literal id: `{ id: 'order-details' as const, ... } satisfies WidgetDefinition<Payloads['order-details'], AppContext>`.

**Dynamic mode:** without a payload map, `createWidgetManager()` accepts any string id and any payload.

Use `AnyWidgetManager` for a parameter that takes a manager of any payload map.

## `@m.magd/widget-manager-dom`

### `createWidgetUI(options)` → `{ focus(id), destroy() }`

| Option | |
| --- | --- |
| `manager` | required |
| `panels` | required element for widget panels |
| `menu`, `dock` | optional elements |
| `renderers` | `{ [id]: (api) => void \| { update?, destroy? } \| Promise<...> }` |
| `dir` | `'rtl' \| 'ltr'` |
| `menuOrientation` | `'vertical'` (default) or `'horizontal'` |
| `labels` | `menu`, `dock`, `minimize`, `close`, `resize`, `loadError` |
| `renderIcon` | `(widget) => Node` |
| `createShell` | `(widget, options) => { element, tabs, body, footer, update? }`; buttons need `data-mwm-action="close"` or `"minimize"`. Implement `update` to show later title or icon changes. |
| `onPolicyConflict` | `({ widgetId, blockingWidgetId }) => void`, once per menu or dock click refused with `POLICY_CONFLICT` |
| `onError` | `({ widgetId, hook, error }) => void` for failures of your callbacks; `hook` is `render`, `update`, `destroy` or `policyConflict` |

Renderer `api`: `widget`, `manager`, `context`, `tabs`, `body`, `footer`, `signal` (aborted on unmount).

Also exported: `createDefaultShell`, `defaultIcon`, `defaultLabels`.

## `@m.magd/widget-manager-react`

| Export | Props / result |
| --- | --- |
| `WidgetProvider` | `manager` or `createManager` (side-effect free: React may call it for a discarded render); `dir`, `labels`, `renderIcon`, `onPolicyConflict` (as above) |
| `useWidgetManager<Payloads, Context>()` | the manager; type arguments are not checked against the provider |
| `useWidgetState(id)` | `WidgetSnapshot \| undefined`; re-renders only for that widget |
| `useWidgets()` | all widgets |
| `useActiveWidgetId()` | `string \| null` |
| `WidgetHost` | `components`, `renderShell`, `fallback`, `errorFallback`, `className` |
| `WidgetShell` | `widget`, `header`, plus section attributes |
| `WidgetHeader` | `children` = extra actions |
| `WidgetContent`, `WidgetFooter` | element attributes |
| `WidgetMenu` | `orientation`, `renderItem`, `className` |
| `WidgetDock` | `renderItem`, `className` |
| `WidgetIcon` | `widget` |

Widget components receive `{ widgetId, payload }`.

## `@m.magd/widget-manager-angular`

Angular 21 (`@angular/core >=21 <22`). No components or directives; server-side rendering is not tested.

| Export | Notes |
| --- | --- |
| `provideWidgetManager(options?)` | A provider for the application, a route or a component. `{ manager }` or `{ createManager }`; with neither, a default manager. `createManager` runs in an injection context. |
| `injectWidgetManager<Payloads, Context>()` | The provided manager; type arguments are not checked against the provider. |
| `injectWidgetSnapshot()` | `Signal<ManagerSnapshot>`; unsubscribes when the calling component or service is destroyed. Derive one widget with `computed`. |

A manager passed as `manager` is never destroyed. One the adapter created is destroyed with the declaring scope, once any unfinished `close` settles. Angular keeps a route's injector after you navigate away, so a manager provided in route `providers` lives on; provide it on the routed component for one manager per visit. As under React, disposal unregisters every widget at once, so `onDestroy` of a widget can run before its pending `close` finishes. A failed disposal is logged by error type, and the failing hook or cleanup reaches `onError`.

Call operations from event handlers, hooks or services. Inside a `computed` or template expression the signal update is rejected; inside an `effect`, use `untracked`.

To wait for a pending close, the adapter uses a private disposal hook in the core, as the React provider does. This is known technical debt, and the reason the core dependency is pinned to an exact version.
