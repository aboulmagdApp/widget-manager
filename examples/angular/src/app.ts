import { Component, computed, inject, signal } from '@angular/core';
import { injectWidgetManager, injectWidgetSnapshot, provideWidgetManager } from '@m.magd/widget-manager-angular';
import { AppServices, createWorkspaceManager } from './widgets';
import type { Payloads, SearchResult } from './widgets';

/** One workspace: its own application context and its own widget manager, destroyed with it. */
@Component({
  selector: 'app-workspace',
  providers: [
    AppServices,
    provideWidgetManager({ createManager: () => createWorkspaceManager(inject(AppServices)) }),
  ],
  template: `
    <nav class="mwm-menu" aria-label="Widgets">
      @for (widget of snapshot().widgets; track widget.id) {
        <button
          type="button"
          class="mwm-menu-item"
          [attr.data-mwm-id]="widget.id"
          [attr.aria-pressed]="widget.state === 'open'"
          [attr.aria-current]="widget.active ? 'true' : null"
          (click)="run(manager.open(widget.id))"
        >
          {{ widget.title }}
        </button>
      }
    </nav>

    <div class="stage">
      <div class="mwm-panels">
        @for (widget of mounted(); track widget.sessionId) {
          <section
            class="mwm-panel"
            [hidden]="widget.state !== 'open'"
            [attr.data-mwm-widget]="widget.id"
            [attr.data-active]="widget.active"
            [attr.aria-label]="widget.title"
          >
            <header class="mwm-header">
              <h2 class="mwm-title">{{ widget.title }}</h2>
              <button type="button" class="mwm-action" aria-label="Minimize" (click)="run(manager.minimize(widget.id))">−</button>
              <button type="button" class="mwm-action" aria-label="Close" (click)="run(manager.close(widget.id))">×</button>
            </header>
            <div class="mwm-content" [attr.aria-busy]="widget.pending">
              @switch (widget.id) {
                @case ('search') {
                  <form (submit)="search($event, keyword.value)">
                    <input #keyword aria-label="Keyword" required />
                    <button type="submit">Search</button>
                  </form>
                  <small>Enter a keyword to search.</small>
                  @if (services.searching()) {
                    <p>Searching…</p>
                  }
                  @if (services.result(); as result) {
                    <p>
                      <span data-testid="result">{{ result.title }}</span>
                      <button type="button" (click)="inspect(result)">Open in Inspector</button>
                    </p>
                  }
                }
                @case ('activity') {
                  <p>Updates received: {{ services.updates() }}</p>
                  <small>The subscription stays while minimized and ends on close.</small>
                }
                @case ('inspector') {
                  @if (selected(); as item) {
                    <p data-testid="selected">{{ item.title }} ({{ item.id }})</p>
                  } @else {
                    <p>Nothing selected yet.</p>
                  }
                  <p>Pointer presses observed: {{ services.presses() }}</p>
                  <small>Listens only while active.</small>
                }
              }
            </div>
          </section>
        }
      </div>
      <div class="mwm-dock" role="group" aria-label="Minimized widgets">
        @for (widget of minimized(); track widget.id) {
          <button type="button" class="mwm-dock-item" [attr.data-mwm-id]="widget.id" (click)="run(manager.restore(widget.id))">
            {{ widget.title }}
          </button>
        }
      </div>
      <p role="alert">{{ error() }}</p>
    </div>
  `,
})
export class Workspace {
  protected readonly manager = injectWidgetManager();
  // The same manager, typed so that payloads are checked.
  private readonly typed = injectWidgetManager<Payloads>();
  protected readonly snapshot = injectWidgetSnapshot();
  protected readonly services = inject(AppServices);
  protected readonly error = signal('');

  protected readonly minimized = computed(() => this.snapshot().widgets.filter((w) => w.state === 'minimized'));
  protected readonly mounted = computed(() =>
    this.snapshot().widgets.filter((w) => w.state === 'open' || (w.state === 'minimized' && w.behavior.keepAlive)),
  );

  protected readonly selected = computed(
    () => this.snapshot().widgets.find((w) => w.id === 'inspector')?.payload as SearchResult | undefined,
  );

  protected run(operation: Promise<unknown>) {
    operation.catch((failure: unknown) => this.error.set(failure instanceof Error ? failure.message : 'Failed'));
  }

  protected search(event: Event, keyword: string) {
    event.preventDefault();
    this.run(this.typed.open('search', { keyword }));
  }

  /** Cross-widget data: the result becomes the Inspector's payload. */
  protected inspect(result: SearchResult) {
    this.run(this.typed.open('inspector', result));
  }
}

@Component({
  selector: 'app-root',
  imports: [Workspace],
  template: `
    <h1>Interactive Workspace</h1>
    @for (workspace of workspaces; track workspace) {
      <app-workspace />
    }
  `,
})
export class App {
  // `?workspaces=2` shows that each workspace has its own manager; the browser tests use it.
  protected readonly workspaces = new URLSearchParams(location.search).get('workspaces') === '2' ? [1, 2] : [1];
}
