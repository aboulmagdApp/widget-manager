# Changelog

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
