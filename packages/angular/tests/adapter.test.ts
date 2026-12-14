// @vitest-environment jsdom
import '@angular/compiler';
import {
  Component,
  Injector,
  InjectionToken,
  computed,
  createEnvironmentInjector,
  inject,
  runInInjectionContext,
  signal,
} from '@angular/core';
import type { EnvironmentInjector, Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BrowserTestingModule, platformBrowserTesting } from '@angular/platform-browser/testing';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { AnyWidgetManager } from '@m.magd/widget-manager-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { injectWidgetManager, injectWidgetSnapshot, provideWidgetManager } from '../src/index.js';

TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function scope(provider: Provider) {
  const injector = createEnvironmentInjector([provider], TestBed.inject(Injector) as EnvironmentInjector);
  const run = <T>(fn: () => T) => runInInjectionContext(injector, fn);
  return { injector, run, manager: run(() => injectWidgetManager()) };
}

function workspace(manager = createWidgetManager()): AnyWidgetManager {
  manager.register({ id: 'a', title: 'A' });
  manager.register({ id: 'b', title: 'B' });
  return manager;
}

describe('snapshot signal', () => {
  it('follows every operation and keeps untouched widgets identical', async () => {
    const { run, manager } = scope(provideWidgetManager({ createManager: () => workspace(createWidgetManager({ policy: 'multiple' })) }));
    const snapshot = run(() => injectWidgetSnapshot());
    const view = () => snapshot().widgets.map((w) => `${w.state}${w.active ? '*' : ''}`);
    let bChanges = 0;
    const b = computed(() => (bChanges++, snapshot().widgets[1]));

    await manager.open('a');
    expect(view()).toEqual(['open*', 'closed']);
    b();
    await manager.minimize('a');
    expect(view()).toEqual(['minimized', 'closed']);
    const before = b();
    await manager.restore('a');
    expect(view()).toEqual(['open*', 'closed']);
    expect(b()).toBe(before);
    await manager.open('b');
    await manager.activate('a');
    expect(view()).toEqual(['open*', 'open']);
    await manager.close('a');
    expect(view()).toEqual(['closed', 'open']);
    expect(bChanges).toBeGreaterThan(0);
  });

  it('unsubscribes with its scope', async () => {
    const external = workspace();
    const unsubscribe = vi.fn();
    const subscribe = external.subscribe.bind(external);
    vi.spyOn(external, 'subscribe').mockImplementation((listener) => {
      const stop = subscribe(listener);
      return () => (unsubscribe(), stop());
    });
    const { injector, run } = scope(provideWidgetManager({ manager: external }));
    const snapshot = run(() => injectWidgetSnapshot());

    injector.destroy();
    expect(unsubscribe).toHaveBeenCalledOnce();
    await external.open('a');
    expect(snapshot().widgets[0]!.state).toBe('closed');
  });

  it('reports a missing provider', () => {
    expect(() => TestBed.runInInjectionContext(() => injectWidgetManager())).toThrow(/widget-manager/);
  });
});

describe('ownership', () => {
  it('destroys owned managers with their scope and never external ones', async () => {
    const external = workspace();
    const scopes = [
      scope(provideWidgetManager()),
      scope(provideWidgetManager({ createManager: () => workspace() })),
      scope(provideWidgetManager({ manager: external })),
    ];
    for (const { injector } of scopes) injector.destroy();
    await settle();
    expect(scopes.map((s) => s.manager.getSnapshot().destroyed)).toEqual([true, true, false]);
  });

  it('lets createManager inject application services', () => {
    const SERVICE = new InjectionToken<string>('service');
    const injector = createEnvironmentInjector(
      [
        { provide: SERVICE, useValue: 'service' },
        provideWidgetManager({ createManager: () => createWidgetManager({ context: inject(SERVICE) }) }),
      ],
      TestBed.inject(Injector) as EnvironmentInjector,
    );
    expect(runInInjectionContext(injector, () => injectWidgetManager().context)).toBe('service');
  });

  it('gives each component scope its own manager, destroyed with the component', async () => {
    const managers: AnyWidgetManager[] = [];
    const external = workspace();
    const Child = Component({
      selector: 'app-child',
      template: `@for (w of snapshot().widgets; track w.id) {<b>{{ w.state }}</b>}`,
    })(
      class {
        snapshot = injectWidgetSnapshot();
        constructor() {
          managers.push(injectWidgetManager());
        }
      },
    );
    const Owned = Component({
      selector: 'app-owned',
      imports: [Child],
      providers: [provideWidgetManager({ createManager: () => workspace() })],
      template: '<app-child />',
    })(class {});
    const Borrowed = Component({
      selector: 'app-borrowed',
      imports: [Child],
      providers: [provideWidgetManager({ manager: external })],
      template: '<app-child />',
    })(class {});
    const show = signal(true);
    const Root = Component({
      selector: 'app-root',
      imports: [Owned, Borrowed],
      template: `<app-owned />@if (show()) {<app-owned /><app-borrowed />}`,
    })(
      class {
        show = show;
      },
    );

    const fixture = TestBed.createComponent(Root);
    fixture.detectChanges();
    expect(new Set(managers).size).toBe(3);
    const [first, second] = managers.filter((m) => m !== external);

    await second!.open('a');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('open');
    expect(first!.getState('a')).toBe('closed');

    show.set(false);
    fixture.detectChanges();
    await settle();
    expect([first, second, external].map((m) => m!.getSnapshot().destroyed)).toEqual([false, true, false]);
    fixture.destroy();
    await settle();
    expect(first!.getSnapshot().destroyed).toBe(true);
    expect(external.getSnapshot().destroyed).toBe(false);
  });
});

describe('asynchronous lifecycle', () => {
  it('destroys the owned manager after a pending close settles', async () => {
    const closing = deferred();
    const events: string[] = [];
    const { injector, manager } = scope(
      provideWidgetManager({
        createManager: () => {
          const m = createWidgetManager();
          m.register({ id: 'slow', title: 'Slow', onClose: () => closing.promise, onDestroy: () => void events.push('destroy') });
          m.register({ id: 'other', title: 'Other', onClose: () => void events.push('close other') });
          return m;
        },
      }),
    );
    await manager.open('slow');
    const close = manager.close('slow');
    await manager.open('other');

    injector.destroy();
    expect(manager.getSnapshot().destroyed).toBe(false);
    // As under React: disposal unregisters every widget at once, so `onDestroy` does not wait for a close.
    expect(events).toEqual(['destroy', 'close other']);

    closing.resolve();
    await close;
    await settle();
    expect(manager.getSnapshot().destroyed).toBe(true);
    expect(events).toEqual(['destroy', 'close other']);
  });

  it('cancels a pending open and releases its resources', async () => {
    const data = deferred<string>();
    const written: string[] = [];
    const released = vi.fn();
    const { injector, manager } = scope(
      provideWidgetManager({
        createManager: () => {
          const m = createWidgetManager();
          m.register({
            id: 'a',
            title: 'A',
            async onOpen({ signal: closed, addCleanup }) {
              addCleanup(released);
              const value = await data.promise;
              if (!closed.aborted) written.push(value);
            },
          });
          return m;
        },
      }),
    );
    const opening = manager.open('a');
    injector.destroy();
    data.resolve('late');
    await opening;
    await settle();
    expect(written).toEqual([]);
    expect(released).toHaveBeenCalledOnce();
    expect(manager.getSnapshot().destroyed).toBe(true);
  });

  it('keeps a stale result out of a newer payload', async () => {
    const requests = [deferred<string>(), deferred<string>()];
    const result = signal('');
    const { run, manager } = scope(
      provideWidgetManager({
        createManager: () => {
          const m = createWidgetManager();
          const load = async ({ payload, payloadSignal }: { payload: number | undefined; payloadSignal: AbortSignal }) => {
            if (payload === undefined) return;
            const value = await requests[payload]!.promise;
            if (!payloadSignal.aborted) result.set(value);
          };
          m.register({ id: 'a', title: 'A', onUpdate: load });
          return m;
        },
      }),
    );
    const snapshot = run(() => injectWidgetSnapshot());
    await manager.open('a');
    const first = manager.open('a', 0);
    const second = manager.open('a', 1);
    requests[1]!.resolve('new');
    await second;
    requests[0]!.resolve('old');
    await first;
    expect(result()).toBe('new');
    expect(snapshot().widgets[0]!.payload).toBe(1);
  });

  it('keeps hook errors visible to the caller and onError', async () => {
    const onError = vi.fn();
    const cause = new Error('boom');
    const { run, manager } = scope(
      provideWidgetManager({
        createManager: () => {
          const m = createWidgetManager({ onError });
          m.register({ id: 'a', title: 'A', onOpen: () => Promise.reject(cause) });
          return m;
        },
      }),
    );
    const snapshot = run(() => injectWidgetSnapshot());
    await expect(manager.open('a')).rejects.toMatchObject({ code: 'LIFECYCLE_FAILED', cause });
    expect(onError).toHaveBeenCalledWith({ widgetId: 'a', hook: 'onOpen', error: cause });
    expect(snapshot().widgets[0]!.state).toBe('closed');
  });

  it.each([false, true])('reports a cleanup failure during disposal (pending close: %s)', async (pendingClose) => {
    const onError = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const closing = deferred();
    const { injector, manager } = scope(
      provideWidgetManager({
        createManager: () => {
          const m = createWidgetManager({ onError, policy: 'multiple' });
          m.register({ id: 'slow', title: 'Slow', onClose: () => closing.promise });
          m.register({
            id: 'bad',
            title: 'Bad',
            onOpen: ({ addCleanup }) => addCleanup(() => Promise.reject(new TypeError('secret-token'))),
          });
          return m;
        },
      }),
    );
    await manager.open('slow');
    await manager.open('bad');
    const close = pendingClose ? manager.close('slow') : undefined;

    injector.destroy();
    closing.resolve();
    await close;
    await settle();

    expect(manager.getSnapshot().destroyed).toBe(true);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ widgetId: 'bad', hook: 'cleanup' }));
    expect(log).toHaveBeenCalledWith('[widget-angular] owned manager disposal failed (WidgetError)');
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret-token');
  });
});
