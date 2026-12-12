# Widget configuration

Widgets are plain objects; no base class.

```ts
manager.register({
  id: 'spatial-search',      // required: letters, digits, _ . : -
  title: 'البحث المكاني',     // required
  icon: 'search',            // name or image URL; the UI layer interprets it
  badge: 3,                  // short text on the menu and dock buttons
  tooltip: 'Find orders',   // tooltip of those buttons
  disabled: false,           // blocks open and restore (default false)
  group: 'main-tools',       // used by the group-exclusive policy
  order: 1,                  // menu order (default 0)
  showInMenu: true,          // default true
  showInDock: true,          // default true
  behavior: {
    closable: true,          // default true
    minimizable: true,       // default true
    keepAlive: true,         // default true: keep content mounted while minimized
  },
  layout: { position: 'right', width: 420 },
  meta: { permission: 'search' }, // anything your app needs

  onOpen: ({ payload, context }) => {},
  // ...other lifecycle hooks
});
```

Rendering is configured separately, per adapter: `renderers` (DOM) or `components` (React), keyed by the same id. The core never holds components, elements or GIS objects.

### Layout

| Property | Effect |
| --- | --- |
| `width`, `height` | applied as inline style. On screens narrower than 600px the default theme forces full width. |
| `resizable: true` | adds a [resize handle](#resizable-panels) |
| `minWidth`, `maxWidth` | pixel limits for resizing; `minWidth` defaults to 240 |
| `position: 'left'` | default theme places the panel first in the panel row |
| `position: 'bottom'` | default theme aligns the panel to the bottom of the row |
| `position: 'floating'` | default theme fixes the panel over the page (static on narrow screens) |
| `position: 'right'` or other values | only sets `data-position`; no default styling |

Nothing else in `layout` is interpreted. Panels are not draggable.

### Resizable panels

```js
layout: { width: 420, minWidth: 320, maxWidth: 800, resizable: true }
```

The handle is a focusable separator on the panel's inline-end edge (right in LTR, left in RTL). Drag it, or focus it and use the arrow keys (16px steps), Home and End. The width stays within the limits and the space around the panel area; when that space is smaller than `minWidth`, the space wins. A chosen width lasts for the session, including minimize and restore, and is forgotten on close. Translate its name with the `resize` label.

The handle is styled by `styles.css`; without it, style `.mwm-resize` yourself. It is hidden on screens narrower than 600px. In React it is part of `WidgetShell`.

The default stylesheet also applies font, colour and cursor to buttons inside panels, including your widgets' own buttons; override with a more specific selector or skip the stylesheet.

## Changing metadata

Definitions are copied at registration. These six properties can change afterwards, for example on a language switch:

```ts
manager.updateWidget('spatial-search', {
  title: 'Spatial search',
  icon: 'search',
  badge: 5,          // `undefined` removes the badge
  tooltip: 'Find orders',
  showInMenu: true,
  disabled: true,
});
```

Only the keys you pass change. No lifecycle hook runs; the session, payload, mounted content and focus are untouched. Anything else (id, group, order, behaviour, layout, hooks) needs `unregister` and `register`.

A disabled widget cannot be opened or restored: `open` and `restore` resolve `false`, and its menu and dock buttons get `aria-disabled`. A widget that is already open stays open and can be used, minimized and closed.

## Rejected clicks

When a menu or dock click is refused because another widget cannot be minimized, the UI does nothing by default. To tell the user, pass `onPolicyConflict` to `createWidgetUI` or `WidgetProvider`:

```ts
onPolicyConflict: ({ widgetId, blockingWidgetId }) => {
  toast(`Close ${manager.getWidget(blockingWidgetId)?.title} first`);
},
```

## Lazy initialization

```ts
manager.register({
  id: 'report',
  title: 'Report',
  load: () => import('./report-lifecycle').then((m) => m.hooks),
});
```

`load` runs once, before the first `onOpen`. A failed load closes the widget and is retried on the next open. If the widget is closed while `load` is running, opening it again rejects with `LOAD_IN_PROGRESS` until `load` settles.

## Application context

Pass services once; every hook receives them. The value is passed through unchanged; if omitted it is `undefined`.

```ts
interface AppContext {
  mapService: { enable(tool: string): void; disable(tool: string): void };
}

const manager = createWidgetManager<Record<string, unknown>, AppContext>({
  context: { mapService },
});

manager.register({
  id: 'measure',
  title: 'Measure',
  onActivate: ({ context }) => context.mapService.enable('measure'),
  onDeactivate: ({ context }) => context.mapService.disable('measure'),
});
```

See [resource-ownership.md](resource-ownership.md) for releasing what services hand out.

This is the GIS boundary: your application imports its GIS SDK and adapts it to an interface you define.
