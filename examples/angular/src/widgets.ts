import { Injectable, signal } from '@angular/core';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { LifecycleEvent } from '@m.magd/widget-manager-core';
/** What one widget passes to another: Search sends it, Inspector receives it. */
export interface SearchResult {
  id: string;
  title: string;
}

export type Payloads = {
  search: { keyword: string };
  activity: undefined;
  inspector: SearchResult;
};

type SearchEvent = LifecycleEvent<Payloads['search'], AppServices>;

/** Application-owned services, handed to widgets as the application context. */
@Injectable()
export class AppServices {
  readonly result = signal<SearchResult | null>(null);
  readonly searching = signal(false);
  readonly updates = signal(0);
  readonly presses = signal(0);

  /** A mock live feed: it keeps running until removed. */
  subscribeToFeed() {
    this.updates.set(0);
    const timer = setInterval(() => this.updates.update((count) => count + 1), 250);
    return { remove: () => clearInterval(timer) };
  }

  /** Keywords starting with "slow" take longer, to show that a newer search wins. */
  search(keyword: string, signal: AbortSignal): Promise<SearchResult> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        reject(new DOMException('Search cancelled', 'AbortError'));
      };
      const timer = setTimeout(
        () => {
          signal.removeEventListener('abort', abort);
          resolve({ id: `item-${keyword}`, title: `Result for ${keyword}` });
        },
        keyword.startsWith('slow') ? 1500 : 100,
      );
      signal.addEventListener('abort', abort, { once: true });
    });
  }
}

async function runSearch({ context, payload, payloadSignal }: SearchEvent) {
  if (!payload) return;
  context.result.set(null);
  context.searching.set(true);
  const result = await context.search(payload.keyword, payloadSignal);
  // A service may ignore the signal, so check again after the await.
  if (payloadSignal.aborted) return;
  context.result.set(result);
  context.searching.set(false);
}

export function createWorkspaceManager(services: AppServices) {
  const manager = createWidgetManager<Payloads, AppServices>({ policy: 'exclusive', context: services });

  manager.register({
    id: 'search',
    title: 'Search',
    order: 1,
    onOpen(event) {
      event.addCleanup(() => {
        event.context.result.set(null);
        event.context.searching.set(false);
      });
      return runSearch(event);
    },
    onUpdate: runSearch,
  });
  manager.register({
    id: 'activity',
    title: 'Activity',
    order: 2,
    // Session-owned: the subscription runs while minimized and is removed on close.
    onOpen({ context, addCleanup }) {
      const feed = context.subscribeToFeed();
      addCleanup(() => feed.remove());
    },
  });
  manager.register({
    id: 'inspector',
    title: 'Inspector',
    order: 3,
    onOpen: ({ context }) => context.presses.set(0),
    // Active-only: the signal removes the listener on minimize and close.
    onActivate: ({ context, activeSignal }) =>
      document.addEventListener('pointerdown', () => context.presses.update((count) => count + 1), {
        signal: activeSignal,
      }),
  });
  return manager;
}
