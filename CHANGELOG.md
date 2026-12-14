# Changelog

## 0.2.0: Angular Integration (2026-12-14)

All four packages now share one version. There are no breaking API changes. `dom`, `react` and `angular` pin the same `core` version, so upgrade the packages you use together.

### @m.magd/widget-manager-angular (new)
- `provideWidgetManager()`, `injectWidgetManager()` and `injectWidgetSnapshot()` for Angular 21, without UI components.
- Owned managers are destroyed with the declaring component or application, after any unfinished close; supplied managers are left alone.
- Server-side rendering is not tested, and Angular 22 is not supported.

### @m.magd/widget-manager-core, -dom, -react
- No source changes since 0.1.0.
- Package READMEs quote scoped names in install commands, so they work in PowerShell.

### Repository
- Angular example (an interactive workspace) and an Agent Skill for coding agents, now covering Angular.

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
