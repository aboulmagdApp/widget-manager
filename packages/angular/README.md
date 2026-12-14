# @m.magd/widget-manager-angular

Angular 21 dependency injection and signals for [Widget Manager](https://github.com/aboulmagdApp/widget-manager#readme). No UI components: you write the toolbar, panels and dock in your own templates.

```sh
npm install "@m.magd/widget-manager-core" "@m.magd/widget-manager-angular"
```

```ts
import { Component, computed } from '@angular/core';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import { injectWidgetManager, injectWidgetSnapshot, provideWidgetManager } from '@m.magd/widget-manager-angular';

function createManager() {
  const manager = createWidgetManager();
  manager.register({ id: 'search', title: 'Search' });
  return manager;
}

@Component({
  selector: 'app-workspace',
  providers: [provideWidgetManager({ createManager })],
  template: `
    @for (widget of snapshot().widgets; track widget.id) {
      <button type="button" (click)="open(widget.id)">{{ widget.title }}</button>
    }
    @if (search()?.state === 'open') {
      <section>Search form</section>
    }
  `,
})
export class Workspace {
  private readonly manager = injectWidgetManager();
  protected readonly snapshot = injectWidgetSnapshot();
  protected readonly search = computed(() => this.snapshot().widgets.find((w) => w.id === 'search'));

  protected open(id: string) {
    // Hook errors also reach the manager's `onError`.
    this.manager.open(id).catch((error: unknown) => console.error(error));
  }
}
```

## API

| Export | |
| --- | --- |
| `provideWidgetManager(options?)` | Provider for the application, a route or a component. `{ manager }` or `{ createManager }`. |
| `injectWidgetManager<Payloads, Context>()` | The manager. The type arguments are not checked against the provider. |
| `injectWidgetSnapshot()` | `Signal<ManagerSnapshot>`, unsubscribed with the calling component or service. |

## Ownership

- With `createManager`, or no options, the injector that declares the provider owns the manager and destroys it with itself, after any `close` still running. Declared on a component, that is when the component is destroyed; declared on the application, when the application is. Angular does not destroy a route's injector when you navigate away, so declare the provider on the routed component if each visit needs a fresh manager. `createManager` runs in an injection context, so it can `inject()` services and pass them as `context`.
- With `{ manager }`, you own it. The adapter never destroys it.
- A failed disposal is logged by error type; the failing hook or cleanup is reported to the manager's `onError`.

## Rules

- Call manager operations from event handlers, hooks or services, not from a template expression or `computed`: they update signals. Inside an `effect`, wrap them in `untracked`.
- Render a minimized widget hidden while `behavior.keepAlive` is true, and track panels by `sessionId` so that a reopened widget starts fresh.
- Focus management, keyboard navigation and resizing are up to your templates.
- Server-side rendering has not been tested.

ES modules only, with TypeScript declarations. There are no Angular components or directives in the package, so it is compiled with `tsc` and needs no Angular linker. See the [example](https://github.com/aboulmagdApp/widget-manager/tree/main/examples/angular).

## License

MIT
