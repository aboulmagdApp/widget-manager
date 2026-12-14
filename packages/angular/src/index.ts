import { DestroyRef, InjectionToken, inject, signal } from '@angular/core';
import type { Provider, Signal } from '@angular/core';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { AnyWidgetManager, ManagerSnapshot, WidgetManager } from '@m.magd/widget-manager-core';

const MANAGER = new InjectionToken<AnyWidgetManager>('@m.magd/widget-manager');

// Technical debt: a private core hook, shared with the React provider; change all sides together.
// destroy() rejects while a close is still releasing resources, and this waits for it.
const disposeOwnedManager = Symbol.for('@m.magd/widget-manager-core/dispose-owned-manager');

async function dispose(owned: AnyWidgetManager): Promise<void> {
  const manager = owned as AnyWidgetManager & { [disposeOwnedManager]?: () => Promise<void> };
  try {
    await (manager[disposeOwnedManager]?.() ?? manager.destroy());
  } catch (failure) {
    // Only the type: thrown values may carry URLs or tokens. `onError` receives the hook's own error.
    const type = failure instanceof Error ? failure.constructor.name : typeof failure;
    console.error(`[widget-angular] owned manager disposal failed (${type})`);
  }
}

type ProvideWidgetManagerOptions =
  | { manager: AnyWidgetManager; createManager?: never }
  | { manager?: never; createManager?: () => AnyWidgetManager };

/**
 * A `manager` you pass in stays yours. One made by `createManager` (which may call `inject()`) is
 * destroyed with its injector: a component or application. Angular keeps route injectors after navigation.
 */
export function provideWidgetManager(options: ProvideWidgetManagerOptions = {}): Provider {
  return {
    provide: MANAGER,
    useFactory: () => {
      if (options.manager) return options.manager;
      const destroyRef = inject(DestroyRef);
      const manager = options.createManager?.() ?? createWidgetManager();
      destroyRef.onDestroy(() => void dispose(manager));
      return manager;
    },
  };
}

/** The type arguments are your assertion about the provided manager. */
export function injectWidgetManager<
  Payloads extends object = Record<string, unknown>,
  Context = unknown,
>(): WidgetManager<Payloads, Context> {
  return inject(MANAGER) as WidgetManager<Payloads, Context>;
}

/** The manager's current snapshot; unsubscribes with the calling component or service. */
export function injectWidgetSnapshot(): Signal<ManagerSnapshot> {
  const manager = injectWidgetManager();
  const snapshot = signal(manager.getSnapshot());
  inject(DestroyRef).onDestroy(manager.subscribe((next) => snapshot.set(next)));
  return snapshot.asReadonly();
}
