import { describe, expect, it, vi } from 'vitest';
import { createWidgetManager, WidgetError } from '@m.magd/widget-manager-core';
import type { WidgetManager } from '@m.magd/widget-manager-core';
import type { OpenPolicy, WidgetDefinition } from '@m.magd/widget-manager-core';

const HOOKS = [
  'onOpen', 'onUpdate', 'onActivate', 'onDeactivate',
  'onMinimize', 'onRestore', 'onClose', 'onDestroy',
] as const;

/** A widget that appends "id:hook" to `log` for every lifecycle call. */
function logged(id: string, log: string[], extra: Partial<WidgetDefinition> = {}): WidgetDefinition {
  const def: WidgetDefinition = { id, title: id, ...extra };
  for (const hook of HOOKS) def[hook] ??= () => void log.push(`${id}:${hook}`);
  return def;
}

function setup(policy?: OpenPolicy, ids = ['a', 'b']) {
  const log: string[] = [];
  const onError = vi.fn();
  const manager = createWidgetManager({ policy, onError });
  ids.forEach((id) => manager.register(logged(id, log)));
  return { manager, log, onError };
}

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const states = (m: WidgetManager) =>
  Object.fromEntries(m.getWidgets().map((w) => [w.id, w.state]));

describe('node compatibility', () => {
  it('runs without browser globals', () => {
    expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined');
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
    expect(createWidgetManager().getWidgets()).toEqual([]);
  });
});

describe('registry', () => {
  it('registers with defaults and sorts by order then registration', () => {
    const m = createWidgetManager();
    m.register({ id: 'c', title: 'C', order: 2 });
    m.register({ id: 'a', title: 'A' });
    m.register({ id: 'b', title: 'B' });
    expect(m.getWidgets().map((w) => w.id)).toEqual(['a', 'b', 'c']);
    expect(m.getWidget('a')).toMatchObject({
      state: 'closed', active: false, showInMenu: true, showInDock: true,
      behavior: { closable: true, minimizable: true, keepAlive: true },
    });
    expect(m.getState('missing')).toBeUndefined();
    expect(m.getWidget('missing')).toBeUndefined();
  });

  it('rejects duplicate ids', () => {
    const { manager } = setup();
    expect(() => manager.register({ id: 'a', title: 'again' })).toThrow(
      expect.objectContaining({ code: 'DUPLICATE_ID' }),
    );
  });

  it.each(['', ' ', 'has space', '-lead', '<img>', 5, undefined])('rejects invalid id %j', (id) => {
    const m = createWidgetManager();
    expect(() => m.register({ id: id as string, title: 't' })).toThrow(
      expect.objectContaining({ code: 'INVALID_DEFINITION' }),
    );
  });

  it('rejects a missing title and an unknown policy', () => {
    expect(() => createWidgetManager().register({ id: 'a' } as WidgetDefinition)).toThrow(WidgetError);
    expect(() => createWidgetManager({ policy: 'nope' as OpenPolicy })).toThrow(WidgetError);
  });

  it('unregisters, closing the session and destroying the widget once', async () => {
    const { manager, log } = setup();
    await manager.open('a');
    log.length = 0;
    expect(await manager.unregister('a')).toBe(true);
    expect(log).toEqual(['a:onDeactivate', 'a:onClose', 'a:onDestroy']);
    expect(manager.getWidget('a')).toBeUndefined();
    expect(manager.getSnapshot().activeWidgetId).toBeNull();
    expect(await manager.unregister('a')).toBe(false);
  });

  it('does not call onDestroy for a never-opened widget', async () => {
    const { manager, log } = setup();
    await manager.unregister('a');
    expect(log).toEqual([]);
  });

  it('rejects operations on unknown ids', async () => {
    const { manager } = setup();
    for (const op of ['open', 'close', 'minimize', 'restore', 'activate'] as const) {
      await expect(manager[op]('zzz')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
  });
});

describe('transitions', () => {
  it('walks every valid transition', async () => {
    const { manager } = setup();
    expect(await manager.open('a')).toBe(true);
    expect(manager.getState('a')).toBe('open');
    expect(await manager.minimize('a')).toBe(true);
    expect(manager.getState('a')).toBe('minimized');
    expect(await manager.restore('a')).toBe(true);
    expect(manager.getState('a')).toBe('open');
    expect(await manager.close('a')).toBe(true);
    expect(manager.getState('a')).toBe('closed');
    await manager.open('a');
    await manager.minimize('a');
    expect(await manager.open('a')).toBe(true); // minimized -> open via open()
    await manager.minimize('a');
    expect(await manager.close('a')).toBe(true); // minimized -> closed
  });

  it.each([
    ['closed', 'close'], ['closed', 'minimize'], ['closed', 'restore'], ['closed', 'activate'],
    ['open', 'restore'], ['open', 'open'], ['open', 'activate'],
    ['minimized', 'minimize'], ['minimized', 'activate'],
  ] as const)('%s + %s is a no-op with no callbacks', async (state, op) => {
    const { manager, log } = setup();
    if (state !== 'closed') await manager.open('a');
    if (state === 'minimized') await manager.minimize('a');
    const before = manager.getSnapshot();
    log.length = 0;
    expect(await manager[op]('a')).toBe(false);
    expect(manager.getSnapshot()).toBe(before);
    expect(log).toEqual([]);
  });

  it('honours closable and minimizable', async () => {
    const m = createWidgetManager();
    m.register({ id: 'fixed', title: 'f', behavior: { closable: false, minimizable: false } });
    await m.open('fixed');
    expect(await m.close('fixed')).toBe(false);
    expect(await m.minimize('fixed')).toBe(false);
    expect(m.getState('fixed')).toBe('open');
  });
});

describe('active widget invariants', () => {
  it('only an open widget can be active, and at most one', async () => {
    const { manager } = setup('multiple', ['a', 'b', 'c']);
    const check = () => {
      const active = manager.getWidgets().filter((w) => w.active);
      expect(active.length).toBeLessThanOrEqual(1);
      expect(active.every((w) => w.state === 'open')).toBe(true);
      expect(manager.getSnapshot().activeWidgetId).toBe(active[0]?.id ?? null);
    };
    // Deterministic pseudo-random walk over all operations.
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const ops = ['open', 'close', 'minimize', 'restore', 'activate'] as const;
    for (let i = 0; i < 300; i++) {
      await manager[ops[next(5)]!](['a', 'b', 'c'][next(3)]!);
      check();
    }
  });

  it('activates an open widget that is inactive while nothing else is active', async () => {
    const { manager } = setup('multiple');
    await manager.open('a');
    await manager.open('b');
    await manager.close('b');
    expect(manager.getSnapshot().activeWidgetId).toBeNull();
    expect(await manager.open('a')).toBe(true);
    expect(manager.getSnapshot().activeWidgetId).toBe('a');
  });
});

describe('policies', () => {
  it('exclusive is the default and minimizes others', async () => {
    const { manager } = setup(undefined, ['a', 'b']);
    expect(manager.policy).toBe('exclusive');
    await manager.open('a');
    await manager.open('b');
    expect(states(manager)).toEqual({ a: 'minimized', b: 'open' });
    await manager.restore('a');
    expect(states(manager)).toEqual({ a: 'open', b: 'minimized' });
  });

  it('multiple keeps widgets open', async () => {
    const { manager } = setup('multiple');
    await manager.open('a');
    await manager.open('b');
    expect(states(manager)).toEqual({ a: 'open', b: 'open' });
    expect(manager.getSnapshot().activeWidgetId).toBe('b');
    await manager.activate('a');
    expect(manager.getSnapshot().activeWidgetId).toBe('a');
  });

  it('group-exclusive only displaces the same group; ungrouped are independent', async () => {
    const m = createWidgetManager({ policy: 'group-exclusive' });
    m.register({ id: 'a', title: 'a', group: 'tools' });
    m.register({ id: 'b', title: 'b', group: 'tools' });
    m.register({ id: 'c', title: 'c', group: 'info' });
    m.register({ id: 'd', title: 'd' });
    m.register({ id: 'e', title: 'e' });
    for (const id of ['a', 'c', 'd', 'e', 'b']) await m.open(id);
    expect(states(m)).toEqual({ a: 'minimized', b: 'open', c: 'open', d: 'open', e: 'open' });
  });

  it('never closes or bypasses a non-minimizable widget to make room', async () => {
    const m = createWidgetManager();
    m.register({ id: 'nomin', title: 'n', behavior: { minimizable: false } });
    m.register({ id: 'persistent', title: 'p', behavior: { minimizable: false, closable: false } });
    m.register({ id: 'x', title: 'x' });
    await m.open('persistent');
    await expect(m.open('nomin')).rejects.toMatchObject({ code: 'POLICY_CONFLICT' });
    await expect(m.open('x')).rejects.toMatchObject({ code: 'POLICY_CONFLICT' });
    expect(states(m)).toEqual({ nomin: 'closed', persistent: 'open', x: 'closed' });
  });
});

describe('lifecycle', () => {
  it('runs hooks in the documented order', async () => {
    const { manager, log } = setup();
    await manager.open('a');
    expect(log.splice(0)).toEqual(['a:onOpen', 'a:onActivate']);
    await manager.open('b');
    expect(log.splice(0)).toEqual(['a:onDeactivate', 'a:onMinimize', 'b:onOpen', 'b:onActivate']);
    await manager.restore('a');
    expect(log.splice(0)).toEqual(['b:onDeactivate', 'b:onMinimize', 'a:onRestore', 'a:onActivate']);
    await manager.minimize('a');
    expect(log.splice(0)).toEqual(['a:onDeactivate', 'a:onMinimize']);
    await manager.close('a');
    expect(log.splice(0)).toEqual(['a:onClose']);
    await manager.destroy();
    expect(log.splice(0)).toEqual(['b:onClose', 'a:onDestroy', 'b:onDestroy']);
  });

  it('does not duplicate lifecycle calls on repeated operations', async () => {
    const { manager, log } = setup();
    await Promise.all([manager.open('a'), manager.open('a'), manager.open('a')]);
    await Promise.all([manager.close('a'), manager.close('a')]);
    expect(log).toEqual(['a:onOpen', 'a:onActivate', 'a:onDeactivate', 'a:onClose']);
  });

  it('awaits async onOpen before onActivate and reports pending', async () => {
    const gate = deferred();
    const log: string[] = [];
    const m = createWidgetManager();
    m.register(logged('a', log, { onOpen: () => gate.promise.then(() => void log.push('opened')) }));
    const first = m.open('a');
    expect(m.getWidget('a')).toMatchObject({ state: 'open', pending: true });
    // A redundant open has no hooks of its own, so it does not wait for the first call.
    await expect(m.open('a')).resolves.toBe(false);
    expect(m.getWidget('a')?.pending).toBe(true);
    expect(log).toEqual([]);
    gate.resolve();
    await first;
    expect(m.getWidget('a')?.pending).toBe(false);
    expect(log).toEqual(['opened', 'a:onActivate']);
  });

  it('loads lazily once, and retries a failed load', async () => {
    const onOpen = vi.fn();
    const load = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ onOpen });
    const m = createWidgetManager({ onError: () => {} });
    m.register({ id: 'a', title: 'a', load });
    expect(load).not.toHaveBeenCalled();
    await expect(m.open('a')).rejects.toMatchObject({ code: 'LIFECYCLE_FAILED' });
    expect(m.getState('a')).toBe('closed');
    await m.open('a');
    await m.close('a');
    await m.open('a');
    expect(load).toHaveBeenCalledTimes(2);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it.each(['sync', 'async'])('rolls back and releases resources when %s onOpen fails', async (kind) => {
    const cleanup = vi.fn();
    const onClose = vi.fn();
    const onError = vi.fn();
    const boom = new Error('boom');
    const m = createWidgetManager({ onError });
    m.register({
      id: 'a', title: 'a', onClose,
      onOpen: (e) => {
        e.addCleanup(cleanup);
        if (kind === 'sync') throw boom;
        return Promise.reject(boom);
      },
    });
    await expect(m.open('a')).rejects.toMatchObject({ code: 'LIFECYCLE_FAILED', cause: boom });
    expect(m.getState('a')).toBe('closed');
    expect(m.getSnapshot().activeWidgetId).toBeNull();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith({ widgetId: 'a', hook: 'onOpen', error: boom });
  });

  it('keeps the state change when a close or minimize hook fails, and still cleans up', async () => {
    const cleanup = vi.fn();
    const errors: string[] = [];
    const m = createWidgetManager({ onError: () => {} });
    m.on('error', (e) => errors.push(e.hook));
    m.register({
      id: 'a', title: 'a',
      onOpen: (e) => e.addCleanup(cleanup),
      onMinimize: async () => { throw new Error('min'); },
      onClose: () => { throw new Error('close'); },
    });
    await m.open('a');
    await expect(m.minimize('a')).rejects.toBeInstanceOf(WidgetError);
    expect(m.getState('a')).toBe('minimized');
    await expect(m.close('a')).rejects.toBeInstanceOf(WidgetError);
    expect(m.getState('a')).toBe('closed');
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(errors).toEqual(['onMinimize', 'onClose']);
  });

  it('runs session cleanups LIFO on close, and immediately if added late', async () => {
    const order: number[] = [];
    let late!: () => void;
    const m = createWidgetManager();
    m.register({
      id: 'a', title: 'a',
      onOpen: (e) => {
        e.addCleanup(() => void order.push(1));
        e.addCleanup(() => void order.push(2));
        late = () => e.addCleanup(() => void order.push(3));
      },
    });
    await m.open('a');
    await m.minimize('a');
    expect(order).toEqual([]); // minimize keeps the session
    await m.close('a');
    expect(order).toEqual([2, 1]);
    late();
    expect(order).toEqual([2, 1, 3]);
  });

  it('suspends and resumes application interaction handlers', async () => {
    const mapService = { handlers: 0 };
    const m = createWidgetManager({ context: { mapService } });
    m.register({
      id: 'measure', title: 'm',
      onActivate: (e) => void (e.context as { mapService: typeof mapService }).mapService.handlers++,
      onDeactivate: (e) => void (e.context as { mapService: typeof mapService }).mapService.handlers--,
    });
    await m.open('measure');
    expect(mapService.handlers).toBe(1);
    await m.minimize('measure');
    expect(mapService.handlers).toBe(0);
    await m.restore('measure');
    expect(mapService.handlers).toBe(1);
    await m.close('measure');
    expect(mapService.handlers).toBe(0);
  });
});

describe('concurrency and cancellation', () => {
  it('close during async onOpen cancels it; the stale open cannot reopen or activate', async () => {
    const gate = deferred();
    const log: string[] = [];
    let signal!: AbortSignal;
    const m = createWidgetManager();
    m.register(logged('a', log, { onOpen: (e) => { signal = e.signal; return gate.promise; } }));
    const opening = m.open('a');
    await m.close('a');
    expect(signal.aborted).toBe(true);
    gate.resolve();
    await opening;
    expect(m.getState('a')).toBe('closed');
    expect(log).toEqual(['a:onClose']); // never activated
  });

  it('treats AbortError from cancelled work as a normal outcome', async () => {
    const onError = vi.fn();
    const m = createWidgetManager({ onError });
    m.register({
      id: 'a', title: 'a',
      onOpen: ({ signal }) => new Promise<void>((_, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')));
      }),
    });
    const opening = m.open('a');
    await m.close('a');
    await expect(opening).resolves.toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('a stale session failure does not affect the new session', async () => {
    const gates = [deferred(), deferred()];
    let call = 0;
    const m = createWidgetManager({ onError: () => {} });
    m.register({ id: 'a', title: 'a', onOpen: () => gates[call++]!.promise });
    const first = m.open('a');
    await m.close('a');
    const second = m.open('a');
    gates[0]!.reject(new Error('old'));
    await expect(first).rejects.toBeInstanceOf(WidgetError);
    expect(m.getState('a')).toBe('open');
    gates[1]!.resolve();
    await second;
    expect(m.getState('a')).toBe('open');
  });

  it('delivers onMinimize after a slow load if minimized meanwhile', async () => {
    const gate = deferred();
    const log: string[] = [];
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a', load: () => gate.promise.then(() => logged('a', log)) });
    const opening = m.open('a');
    await m.minimize('a');
    expect(log).toEqual([]);
    gate.resolve();
    await opening;
    expect(log).toEqual(['a:onOpen', 'a:onMinimize']);
  });

  it('allows a hook to open another widget without deadlock', async () => {
    const m = createWidgetManager();
    m.register({ id: 'b', title: 'b' });
    m.register({ id: 'a', title: 'a', onOpen: async () => void (await m.open('b')) });
    await m.open('a');
    expect(states(m)).toEqual({ b: 'open', a: 'minimized' });
    expect(m.getSnapshot().activeWidgetId).toBe('b');
  });

  it('keeps invariants under interleaved un-awaited operations', async () => {
    const m = createWidgetManager();
    for (const id of ['a', 'b']) m.register({ id, title: id, onOpen: async () => {} });
    await Promise.all([m.open('a'), m.open('b'), m.minimize('b'), m.open('a'), m.close('b')]);
    expect(states(m)).toEqual({ a: 'open', b: 'closed' });
    expect(m.getSnapshot().activeWidgetId).toBe('a');
  });
});

describe('payload communication', () => {
  it('delivers payload to onOpen and later payloads to onUpdate', async () => {
    type Payloads = { order: { orderId: number } };
    const seen: unknown[] = [];
    const m = createWidgetManager<Payloads>();
    m.register({
      id: 'order', title: 'i',
      onOpen: (e) => void seen.push(['open', e.payload]),
      onUpdate: (e) => void seen.push(['update', e.payload]),
    });
    await m.open('order', { orderId: 1 });
    await m.open('order', { orderId: 2 });
    await m.minimize('order');
    await m.open('order'); // no payload: previous one is preserved
    expect(m.getWidget('order')?.payload).toEqual({ orderId: 2 });
    expect(seen).toEqual([['open', { orderId: 1 }], ['update', { orderId: 2 }]]);
    await m.close('order');
    expect(m.getWidget('order')?.payload).toBeUndefined();
  });

  it('aborts payloadSignal when superseded, keeping the session signal', async () => {
    const signals: Array<[AbortSignal, AbortSignal]> = [];
    const m = createWidgetManager();
    const capture = (e: { signal: AbortSignal; payloadSignal: AbortSignal }) =>
      void signals.push([e.signal, e.payloadSignal]);
    m.register({ id: 'a', title: 'a', onOpen: capture, onUpdate: capture });
    await m.open('a', 1);
    await m.open('a', 2);
    expect(signals[0]![1].aborted).toBe(true);
    expect(signals[1]![1].aborted).toBe(false);
    expect(signals[0]![0].aborted).toBe(false);
  });
});

describe('subscriptions and snapshots', () => {
  it('returns a stable, frozen snapshot and reuses unchanged widget objects', async () => {
    const { manager } = setup('multiple', ['a', 'b']);
    const first = manager.getSnapshot();
    expect(manager.getSnapshot()).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.widgets)).toBe(true);
    expect(Object.isFrozen(first.widgets[0])).toBe(true);
    expect(Object.isFrozen(first.widgets[0]!.behavior)).toBe(true);
    await manager.open('a');
    expect(manager.getSnapshot()).not.toBe(first);
    expect(manager.getWidget('b')).toBe(first.widgets[1]);
  });

  it('notifies until unsubscribed and emits typed events', async () => {
    const { manager } = setup();
    const listener = vi.fn();
    const stateEvents: string[] = [];
    const active: Array<string | null> = [];
    const unsubscribe = manager.subscribe(listener);
    const off = manager.on('statechange', (e) => stateEvents.push(`${e.widgetId}:${e.previousState}>${e.state}`));
    manager.on('activechange', (e) => active.push(e.activeWidgetId));
    await manager.open('a');
    await manager.open('b');
    expect(listener).toHaveBeenCalled();
    expect(stateEvents).toEqual(['a:closed>open', 'a:open>minimized', 'b:closed>open']);
    expect(active).toEqual(['a', 'b']);
    unsubscribe();
    off();
    listener.mockClear();
    await manager.close('b');
    expect(listener).not.toHaveBeenCalled();
    expect(stateEvents).toHaveLength(3);
  });

  it('isolates a throwing listener', async () => {
    const { manager, onError } = setup();
    const good = vi.fn();
    manager.subscribe(() => { throw new Error('bad'); });
    manager.subscribe(good);
    await expect(manager.open('a')).resolves.toBe(true);
    expect(good).toHaveBeenCalled();
    expect(onError).toHaveBeenCalled();
  });
});

describe('isolation and destroy', () => {
  it('keeps managers independent', async () => {
    const one = setup();
    const two = setup();
    const listener = vi.fn();
    two.manager.subscribe(listener);
    await one.manager.open('a');
    expect(two.manager.getState('a')).toBe('closed');
    expect(listener).not.toHaveBeenCalled();
    await one.manager.destroy();
    await expect(two.manager.open('a')).resolves.toBe(true);
  });

  it('destroys once, releasing everything and rejecting further use', async () => {
    const { manager, log } = setup('multiple');
    await manager.open('a');
    await manager.open('b');
    log.length = 0;
    const listener = vi.fn();
    const events: string[] = [];
    manager.subscribe(listener);
    manager.on('statechange', (e) => events.push(`${e.widgetId}:${e.state}`));
    const first = manager.destroy();
    await expect(manager.destroy()).rejects.toMatchObject({ code: 'DESTROY_IN_PROGRESS' });
    await first;
    await expect(manager.destroy()).resolves.toBeUndefined();
    expect(log).toEqual(['b:onDeactivate', 'b:onClose', 'a:onClose', 'b:onDestroy', 'a:onDestroy']);
    expect(events.sort()).toEqual(['a:closed', 'b:closed']);
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({ destroyed: true, widgets: [], activeWidgetId: null }),
    );
    expect(() => manager.register({ id: 'z', title: 'z' })).toThrow(expect.objectContaining({ code: 'DESTROYED' }));
    await expect(manager.open('a')).rejects.toMatchObject({ code: 'DESTROYED' });
    await expect(manager.unregister('a')).rejects.toMatchObject({ code: 'DESTROYED' });
  });
});

describe('re-entrancy', () => {
  it('a widget closing itself synchronously inside onOpen ends closed and cleaned up', async () => {
    const cleanup = vi.fn();
    const onActivate = vi.fn();
    const m = createWidgetManager();
    m.register({
      id: 'a', title: 'a', onActivate,
      onOpen: (e) => {
        e.addCleanup(cleanup);
        void m.close('a');
      },
    });
    await m.open('a');
    expect(m.getState('a')).toBe('closed');
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('unregister during a pending load never runs onOpen', async () => {
    const gate = deferred();
    const onOpen = vi.fn();
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a', load: () => gate.promise.then(() => ({ onOpen })) });
    const opening = m.open('a');
    await m.unregister('a');
    gate.resolve();
    await opening;
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('destroy during a pending onOpen releases its resources', async () => {
    const gate = deferred();
    const cleanup = vi.fn();
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a', onOpen: (e) => { e.addCleanup(cleanup); return gate.promise; } });
    const opening = m.open('a');
    await m.destroy();
    expect(cleanup).toHaveBeenCalledTimes(1);
    gate.resolve();
    await opening;
    expect(m.getWidgets()).toEqual([]);
  });
});
