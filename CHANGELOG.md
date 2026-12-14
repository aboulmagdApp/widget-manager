# Changelog

## @m.magd/widget-manager-angular 0.1.0 (unreleased)

First release of the Angular 21 adapter. The core, DOM and React packages are unchanged at 0.1.0.

- `provideWidgetManager()`, `injectWidgetManager()` and `injectWidgetSnapshot()`.
- Owned managers are destroyed with the declaring scope, after any unfinished close; supplied managers are left alone.
- Requires `@angular/core` 21. Server-side rendering is not tested.

## 0.1.0

Initial public release.

### @m.magd/widget-manager-core
- Widget registry, `closed` / `open` / `minimized` states, single active widget.
- `exclusive`, `multiple` and `group-exclusive` opening policies.
- Sync and async lifecycle hooks with cancellation signals, session cleanups and lazy `load`.
- Typed payloads and application context; per-manager subscriptions and events.

### @m.magd/widget-manager-dom
- Toolbar, panels and dock with keyboard navigation, focus handling, RTL/LTR, resizable panels and a themeable stylesheet.

### @m.magd/widget-manager-react
- Provider, hooks, host, shell, menu and dock; Strict Mode and SSR safe; lazy components.
