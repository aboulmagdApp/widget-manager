import { describe, expect, it, vi } from 'vitest';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { LifecycleEvent, WidgetManager } from '@m.magd/widget-manager-core';
import { deferred, outcome, tick } from './helpers.js';

const quiet = () => createWidgetManager({ onError: () => {} });

/** Records every signal handed to a hook, to prove none outlives teardown. */
function signalLog() {
  const signals: AbortSignal[] = [];
  return {
    record: (e: LifecycleEvent) => void signals.push(e.signal, e.payloadSignal),
    live: () => signals.filter((s) => !s.aborted).length,
  };
}

const states = (m: WidgetManager) => Object.fromEntries(m.getWidgets().map((w) => [w.id, w.state]));

describe('P0-01 sessions escaping destruction', () => {
  it('a synchronous abort listener cannot reopen a widget during destroy', async () => {
    const log = signalLog();
    const cleanup = vi.fn();
    const reentrant: Promise<unknown>[] = [];
    let opens = 0;
    const m = quiet();
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) => {
        opens++;
        log.record(e);
        e.addCleanup(cleanup);
        e.signal.addEventListener('abort', () => reentrant.push(m.open('a')), { once: true });
      },
    });
    await m.open('a');
    await m.destroy();

    expect(await outcome(reentrant[0]!)).toMatchObject({ status: 'rejected', reason: { code: 'DESTROYED' } });
    expect(opens).toBe(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(log.live()).toBe(0);
  });

  it('a synchronous abort listener cannot open or register another widget during destroy', async () => {
    const onOpenB = vi.fn();
    const errors: unknown[] = [];
    let reentrant!: Promise<unknown>;
    const m = createWidgetManager({ policy: 'multiple' });
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) =>
        e.signal.addEventListener('abort', () => {
          reentrant = m.open('b');
          try {
            m.register({ id: 'c', title: 'c' });
          } catch (error) {
            errors.push(error);
          }
        }),
    });
    m.register({ id: 'b', title: 'b', onOpen: onOpenB });
    await m.open('a');
    await m.destroy();

    expect(await outcome(reentrant)).toMatchObject({ status: 'rejected', reason: { code: 'DESTROYED' } });
    expect(errors).toMatchObject([{ code: 'DESTROYED' }]);
    expect(onOpenB).not.toHaveBeenCalled();
    expect(m.getWidgets()).toEqual([]);
  });

  it('a payload abort listener cannot create a new payload controller during destroy', async () => {
    const log = signalLog();
    const m = quiet();
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) => {
        log.record(e);
        e.payloadSignal.addEventListener('abort', () => void m.open('a', 'late').catch(() => {}));
      },
      onUpdate: log.record,
    });
    await m.open('a', 'first');
    await m.destroy();
    await tick();

    expect(log.live()).toBe(0);
  });

  it('an abort listener cannot revive a widget that is being unregistered', async () => {
    const log = signalLog();
    const m = quiet();
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) => {
        log.record(e);
        e.signal.addEventListener('abort', () => void m.open('a').catch(() => {}), { once: true });
      },
    });
    await m.open('a');
    await m.unregister('a');
    await tick();

    expect(m.getWidget('a')).toBeUndefined();
    expect(log.live()).toBe(0);
  });
});

describe('P0-02 reentrant lifecycle deadlocks', () => {
  it('onClose awaiting destroy() during teardown fails fast instead of deadlocking', async () => {
    const cleanup = vi.fn();
    let inner: unknown;
    const m = quiet();
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) => e.addCleanup(cleanup),
      onClose: async () => {
        await m.destroy().catch((error: unknown) => (inner = error));
      },
    });
    await m.open('a');

    expect(await outcome(m.destroy())).toMatchObject({ status: 'fulfilled' });
    expect(inner).toMatchObject({ code: 'DESTROY_IN_PROGRESS' });
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('onClose returning destroy() during teardown does not deadlock and still runs cleanup', async () => {
    const cleanup = vi.fn();
    const m = quiet();
    m.register({ id: 'a', title: 'a', onOpen: (e) => e.addCleanup(cleanup), onClose: () => m.destroy() });
    await m.open('a');

    expect(await outcome(m.destroy())).toMatchObject({
      status: 'rejected',
      reason: { code: 'LIFECYCLE_FAILED', cause: { code: 'DESTROY_IN_PROGRESS' } },
    });
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it.each(['onDeactivate', 'onDestroy'] as const)('%s awaiting destroy() during teardown settles', async (hook) => {
    const m = quiet();
    m.register({ id: 'a', title: 'a', [hook]: async () => m.destroy() });
    await m.open('a');

    expect((await outcome(m.destroy())).status).not.toBe('hung');
  });

  it('a cleanup awaiting destroy() during teardown settles and later cleanups run', async () => {
    const earlier = vi.fn();
    const m = quiet();
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) => {
        e.addCleanup(earlier);
        e.addCleanup(() => m.destroy());
      },
    });
    await m.open('a');

    expect((await outcome(m.destroy())).status).not.toBe('hung');
    expect(earlier).toHaveBeenCalledTimes(1);
  });

  it('async onOpen awaiting open() of its own widget after yielding does not deadlock', async () => {
    let inner: unknown;
    const m = quiet();
    m.register({
      id: 'a',
      title: 'a',
      onOpen: async () => {
        await tick();
        inner = await m.open('a');
      },
    });

    expect(await outcome(m.open('a'))).toMatchObject({ status: 'fulfilled' });
    expect(inner).toBe(false);
    expect(m.getWidget('a')).toMatchObject({ state: 'open', pending: false });
  });

  it.each([undefined, 'payload'])('load() awaiting open() of its own widget (payload %s) does not deadlock', async (payload) => {
    const m = quiet();
    m.register({
      id: 'a',
      title: 'a',
      load: async () => {
        await tick();
        await m.open('a', payload);
        return {};
      },
    });

    expect(await outcome(m.open('a'))).toMatchObject({ status: 'fulfilled' });
  });

  it('onClose awaiting destroy() during an ordinary close is refused without deadlock', async () => {
    let inner: unknown;
    const m = quiet();
    m.register({ id: 'a', title: 'a', onClose: async () => void (await m.destroy().catch((e: unknown) => (inner = e))) });
    await m.open('a');

    expect(await outcome(m.close('a'))).toMatchObject({ status: 'fulfilled' });
    expect(inner).toMatchObject({ code: 'TEARDOWN_IN_PROGRESS' });
    expect(m.getSnapshot().destroyed).toBe(false);
    expect(await outcome(m.destroy())).toMatchObject({ status: 'fulfilled' });
  });

  it('a cleanup returning destroy() during an ordinary close is refused without deadlock', async () => {
    const m = quiet();
    m.register({ id: 'a', title: 'a', onOpen: (e) => e.addCleanup(() => m.destroy()) });
    await m.open('a');

    expect(await outcome(m.close('a'))).toMatchObject({
      status: 'rejected',
      reason: { code: 'LIFECYCLE_FAILED', cause: { code: 'TEARDOWN_IN_PROGRESS' } },
    });
    expect(m.getSnapshot().destroyed).toBe(false);
    expect(await outcome(m.destroy())).toMatchObject({ status: 'fulfilled' });
  });

  it('supports hooks awaiting operations on their own and other widgets', async () => {
    const m = createWidgetManager({ policy: 'multiple' });
    m.register({ id: 'b', title: 'b', onOpen: async () => void (await m.activate('a')) });
    m.register({
      id: 'a',
      title: 'a',
      onOpen: async () => {
        await tick();
        await m.open('b');
        await m.minimize('a');
        await m.restore('a');
      },
      onClose: async () => void (await m.close('b')),
    });

    expect(await outcome(m.open('a'))).toMatchObject({ status: 'fulfilled' });
    expect(await outcome(m.close('a'))).toMatchObject({ status: 'fulfilled' });
    expect(states(m)).toEqual({ a: 'closed', b: 'closed' });
  });

  it('repeated destroy() rejects while teardown is in progress and resolves once it is done', async () => {
    const gate = deferred();
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a', onClose: () => gate.promise });
    await m.open('a');
    const first = m.destroy();

    expect(await outcome(m.destroy())).toMatchObject({ status: 'rejected', reason: { code: 'DESTROY_IN_PROGRESS' } });
    gate.resolve();
    await first;
    expect(await outcome(m.destroy())).toMatchObject({ status: 'fulfilled' });
  });
});

describe('P0-03 reentrant payload updates', () => {
  function payloadWidget(onSuperseded: (m: WidgetManager, oldPayload: unknown) => void) {
    const log = signalLog();
    const updates: unknown[] = [];
    const m = quiet();
    const hook = (e: LifecycleEvent) => {
      log.record(e);
      e.payloadSignal.addEventListener('abort', () => {
        if (!e.signal.aborted) onSuperseded(m, e.payload);
      });
    };
    m.register({
      id: 'a',
      title: 'a',
      onOpen: hook,
      onUpdate: (e) => {
        updates.push(e.payload);
        hook(e);
      },
    });
    return { m, log, updates };
  }

  it('a payload submitted from an abort listener is not overwritten by the outer call', async () => {
    const { m, log, updates } = payloadWidget((manager, old) => {
      if (old === 'first') void manager.open('a', 'newest');
    });
    await m.open('a', 'first');
    await m.open('a', 'second');

    expect(m.getWidget('a')?.payload).toBe('newest');
    expect(updates).toEqual(['newest']);
    await m.destroy();
    expect(log.live()).toBe(0);
  });

  it('nested abort listeners keep submission order', async () => {
    const { m, log } = payloadWidget((manager, old) => {
      if (typeof old === 'number' && old < 4) void manager.open('a', old + 2);
    });
    await m.open('a', 1);
    await m.open('a', 2);

    expect(m.getWidget('a')?.payload).toBe(3);
    await m.destroy();
    expect(log.live()).toBe(0);
  });

  it('destroy() called from a payload abort listener leaves no live signal', async () => {
    const { m, log } = payloadWidget((manager) => void manager.destroy());
    await m.open('a', 1);
    await m.open('a', 2).catch(() => {});

    expect(m.getSnapshot().destroyed).toBe(true);
    expect(log.live()).toBe(0);
  });

  it('overlapping async onUpdate calls: only the latest signal stays live', async () => {
    const gates = [deferred(), deferred()];
    const signals: AbortSignal[] = [];
    const committed: unknown[] = [];
    const m = createWidgetManager();
    m.register({
      id: 'a',
      title: 'a',
      onUpdate: async (e) => {
        signals.push(e.payloadSignal);
        await gates[signals.length - 1]!.promise;
        if (!e.payloadSignal.aborted) committed.push(e.payload);
      },
    });
    await m.open('a', 0);
    const first = m.open('a', 1);
    const second = m.open('a', 2);
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
    gates[1]!.resolve();
    gates[0]!.resolve();
    await Promise.all([first, second]);

    expect(committed).toEqual([2]);
    expect(m.getWidget('a')?.payload).toBe(2);
    await m.destroy();
    expect(signals.every((s) => s.aborted)).toBe(true);
  });
});

describe('P0-04 activation before initialization', () => {
  function slowWidget() {
    const gate = deferred();
    const log: string[] = [];
    const m = createWidgetManager({ onError: () => {} });
    const note = (name: string) => () => void log.push(name);
    m.register({
      id: 'a',
      title: 'a',
      onOpen: async () => {
        log.push('open:start');
        await gate.promise;
        log.push('open:done');
      },
      onUpdate: (e) => void log.push(`update:${String(e.payload)}`),
      onActivate: note('activate'),
      onDeactivate: note('deactivate'),
      onMinimize: note('minimize'),
      onRestore: note('restore'),
      onClose: note('close'),
    });
    m.register({ id: 'b', title: 'b' });
    return { m, gate, log };
  }

  it('minimize and restore during a pending onOpen do not activate early', async () => {
    const { m, gate, log } = slowWidget();
    const opening = m.open('a');
    await m.minimize('a');
    await m.restore('a');
    expect(log).toEqual(['open:start']);
    gate.resolve();
    await opening;

    expect(log).toEqual(['open:start', 'open:done', 'activate']);
  });

  it('minimize during a pending onOpen delivers onMinimize only after initialization', async () => {
    const { m, gate, log } = slowWidget();
    const opening = m.open('a');
    await m.minimize('a');
    expect(log).toEqual(['open:start']);
    gate.resolve();
    await opening;

    expect(log).toEqual(['open:start', 'open:done', 'minimize']);
  });

  it('a payload sent during a pending onOpen arrives as onUpdate after initialization', async () => {
    const { m, gate, log } = slowWidget();
    const opening = m.open('a', 1);
    await m.open('a', 2);
    gate.resolve();
    await opening;

    expect(log).toEqual(['open:start', 'open:done', 'update:2', 'activate']);
  });

  it('close during a pending onOpen never activates', async () => {
    const { m, gate, log } = slowWidget();
    const opening = m.open('a');
    await m.close('a');
    gate.resolve();
    await opening;

    expect(log).toEqual(['open:start', 'close', 'open:done']);
  });

  it('rapid switching between widgets activates only the final one, after it is ready', async () => {
    const { m, gate, log } = slowWidget();
    const first = m.open('a');
    await m.open('b');
    await m.open('a');
    await m.open('b');
    await m.open('a');
    expect(log).toEqual(['open:start']);
    gate.resolve();
    await first;

    expect(log).toEqual(['open:start', 'open:done', 'activate']);
    expect(m.getSnapshot().activeWidgetId).toBe('a');
  });

  it('a widget that is switched away before it is ready is never activated', async () => {
    const { m, gate, log } = slowWidget();
    const first = m.open('a');
    await m.open('b');
    gate.resolve();
    await first;

    expect(log).toEqual(['open:start', 'open:done', 'minimize']);
  });

  it('close then reopen while the old cleanup is still pending keeps the sessions separate', async () => {
    const oldCleanup = deferred();
    const released: number[] = [];
    let sessions = 0;
    const m = createWidgetManager();
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) => {
        const session = ++sessions;
        e.addCleanup(async () => {
          if (session === 1) await oldCleanup.promise;
          released.push(session);
        });
      },
    });
    await m.open('a');
    const closing = m.close('a');
    await m.open('a');
    oldCleanup.resolve();
    await closing;

    expect(released).toEqual([1]);
    expect(m.getState('a')).toBe('open');
    await m.close('a');
    expect(released).toEqual([1, 2]);
  });

  it.each(['unregister', 'destroy'] as const)('%s during initialization never activates', async (op) => {
    const { m, gate, log } = slowWidget();
    const opening = m.open('a');
    await (op === 'destroy' ? m.destroy() : m.unregister('a'));
    gate.resolve();
    await opening;

    expect(log).toEqual(['open:start', 'close', 'open:done']);
  });

  it('failed initialization never activates', async () => {
    const { m, gate, log } = slowWidget();
    const opening = m.open('a');
    gate.reject(new Error('init failed'));
    await expect(opening).rejects.toMatchObject({ code: 'LIFECYCLE_FAILED' });

    expect(log).toEqual(['open:start']);
    expect(m.getState('a')).toBe('closed');
  });

  it('failed activation keeps the widget open and still pairs onDeactivate', async () => {
    const onDeactivate = vi.fn();
    const m = quiet();
    m.register({
      id: 'a',
      title: 'a',
      onActivate: () => {
        throw new Error('no map');
      },
      onDeactivate,
    });
    await expect(m.open('a')).rejects.toMatchObject({ code: 'LIFECYCLE_FAILED' });
    expect(m.getState('a')).toBe('open');
    await m.minimize('a');
    expect(onDeactivate).toHaveBeenCalledTimes(1);
  });

  it('activeSignal covers one active period; the session signal survives minimize', async () => {
    const periods: AbortSignal[] = [];
    let session!: AbortSignal;
    const m = createWidgetManager();
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) => void (session = e.signal),
      onActivate: (e) => void periods.push(e.activeSignal),
    });
    await m.open('a');
    await m.minimize('a');
    expect(periods[0]!.aborted).toBe(true);
    expect(session.aborted).toBe(false);
    await m.restore('a');
    expect(periods[1]!.aborted).toBe(false);
    await m.close('a');
    expect(periods[1]!.aborted).toBe(true);
  });

  it('an obsolete async activation is cancelled and replaced by a new one', async () => {
    const gate = deferred();
    const attached: number[] = [];
    let activations = 0;
    const m = createWidgetManager({ policy: 'multiple' });
    m.register({
      id: 'a',
      title: 'a',
      onActivate: async (e) => {
        const n = ++activations;
        if (n === 1) await gate.promise;
        if (!e.activeSignal.aborted) attached.push(n);
      },
    });
    m.register({ id: 'b', title: 'b' });
    const first = m.open('a');
    await m.open('b');
    await m.activate('a');
    gate.resolve();
    await first;

    expect(attached).toEqual([2]);
  });

  it('re-activation while a slow deactivation chain is pending still gives a fresh onActivate', async () => {
    const gate = deferred();
    const log: string[] = [];
    const m = createWidgetManager({ policy: 'multiple' });
    m.register({ id: 'slow', title: 's', onDeactivate: () => gate.promise });
    m.register({
      id: 'a',
      title: 'a',
      onActivate: () => void log.push('activate'),
      onDeactivate: () => void log.push('deactivate'),
    });
    await m.open('a');
    await m.open('slow');
    const toA = m.activate('a');
    const toSlow = m.activate('slow');
    const backToA = m.activate('a');
    gate.resolve();
    await Promise.all([toA, toSlow, backToA]);

    expect(log.at(-1)).toBe('activate');
    expect(log.filter((l) => l === 'activate').length).toBe(log.filter((l) => l === 'deactivate').length + 1);
  });
});

describe('P0-05 reentrant event ordering', () => {
  it('a subscriber closing a widget on open sees open before closed, in events too', async () => {
    const events: string[] = [];
    const sequences: number[] = [];
    const snapshots: string[] = [];
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a' });
    m.subscribe(() => {
      if (m.getState('a') === 'open') void m.close('a');
    });
    m.subscribe((s) => snapshots.push(s.widgets[0]!.state));
    m.on('statechange', (e) => {
      events.push(e.state);
      sequences.push(e.sequence);
    });
    await m.open('a');

    expect(events).toEqual(['open', 'closed']);
    expect(snapshots).toEqual(['open', 'closed']);
    expect(sequences[1]).toBeGreaterThan(sequences[0]!);
    expect(m.getState('a')).toBe('closed');
  });

  it('an event handler that triggers another transition does not reorder later handlers', async () => {
    const seen: string[] = [];
    const active: Array<string | null> = [];
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a' });
    m.register({ id: 'b', title: 'b' });
    m.on('statechange', (e) => {
      if (e.widgetId === 'a' && e.state === 'open') void m.open('b');
    });
    m.on('statechange', (e) => seen.push(`${e.widgetId}:${e.state}`));
    m.on('activechange', (e) => active.push(e.activeWidgetId));
    await m.open('a');

    expect(seen).toEqual(['a:open', 'a:minimized', 'b:open']);
    expect(active).toEqual(['a', 'b']);
  });

  it('a subscriber destroying the manager still delivers every transition in order', async () => {
    const events: string[] = [];
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a' });
    m.subscribe(() => {
      if (m.getState('a') === 'open') void m.destroy();
    });
    m.on('statechange', (e) => events.push(e.state));
    await m.open('a');

    expect(events).toEqual(['open', 'closed']);
  });
});

describe('strict exclusivity', () => {
  function locked(policy: 'exclusive' | 'group-exclusive' | 'multiple', closable = true) {
    const hooks = vi.fn();
    const m = createWidgetManager({ policy });
    m.register({ id: 'locked', title: 'l', group: 'g', behavior: { minimizable: false, closable }, onClose: hooks });
    m.register({ id: 'same', title: 's', group: 'g', onOpen: hooks });
    m.register({ id: 'other', title: 'o', group: 'h' });
    return { m, hooks };
  }

  it.each([
    ['exclusive', true],
    ['exclusive', false],
    ['group-exclusive', true],
    ['group-exclusive', false],
  ] as const)('%s rejects a conflicting open (locked widget closable=%s) without changing anything', async (policy, closable) => {
    const { m, hooks } = locked(policy, closable);
    await m.open('locked');
    const before = m.getSnapshot();

    await expect(m.open('same')).rejects.toMatchObject({ code: 'POLICY_CONFLICT', widgetId: 'same' });
    expect(m.getSnapshot()).toBe(before);
    expect(hooks).not.toHaveBeenCalled();
  });

  it('exclusive rejects restoring a minimized widget over a locked one', async () => {
    const { m } = locked('exclusive');
    await m.open('same');
    await m.minimize('same');
    await m.open('locked');

    await expect(m.restore('same')).rejects.toMatchObject({ code: 'POLICY_CONFLICT' });
    await expect(m.open('same', 'payload')).rejects.toMatchObject({ code: 'POLICY_CONFLICT' });
    expect(states(m)).toEqual({ locked: 'open', same: 'minimized', other: 'closed' });
    expect(m.getWidget('same')?.payload).toBeUndefined();
  });

  it('group-exclusive allows other groups beside a locked widget, and activation between them', async () => {
    const { m } = locked('group-exclusive');
    await m.open('locked');
    await m.open('other');
    expect(await m.activate('locked')).toBe(true);
    expect(states(m)).toEqual({ locked: 'open', same: 'closed', other: 'open' });
  });

  it('multiple ignores locks', async () => {
    const { m } = locked('multiple');
    await m.open('locked');
    await m.open('same');
    expect(states(m)).toEqual({ locked: 'open', same: 'open', other: 'closed' });
  });

  it('allows the open once the locked widget is closed', async () => {
    const { m } = locked('exclusive');
    await m.open('locked');
    await m.close('locked');
    await expect(m.open('same')).resolves.toBe(true);
  });

  it('holds the invariant under concurrent opens', async () => {
    const { m } = locked('exclusive');
    const results = await Promise.allSettled([m.open('same'), m.open('locked'), m.open('other'), m.open('same')]);

    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'rejected']);
    expect(m.getWidgets().filter((w) => w.state === 'open').map((w) => w.id)).toEqual(['locked']);
  });
});

describe('snapshot identity', () => {
  it.each([NaN, -0, 0])('keeps one widget object for payload %s across reads and unrelated commits', async (payload) => {
    const m = createWidgetManager({ policy: 'multiple' });
    m.register({ id: 'a', title: 'a' });
    m.register({ id: 'b', title: 'b' });
    await m.open('a', payload);
    await m.open('b');
    const widget = m.getWidget('a');

    expect(m.getWidget('a')).toBe(widget);
    await m.close('b');
    expect(m.getWidget('a')).toBe(widget);
  });

  it('distinguishes +0 from -0', async () => {
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a' });
    await m.open('a', 0);
    const widget = m.getWidget('a');
    await m.open('a', -0);

    expect(m.getWidget('a')).not.toBe(widget);
    expect(Object.is(m.getWidget('a')?.payload, -0)).toBe(true);
  });

  it('keeps the widget object when the same payload reference is sent again', async () => {
    const payload = { id: 1 };
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a' });
    await m.open('a', payload);
    const widget = m.getWidget('a');
    await m.open('a', payload);

    expect(m.getWidget('a')).toBe(widget);
  });
});

describe('default error reporting', () => {
  it('does not print the thrown object or its message', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const m = createWidgetManager();
    m.register({
      id: 'a',
      title: 'a',
      onOpen: () => {
        throw Object.assign(new Error('request to https://svc/?token=FAKE-TOKEN failed'), { token: 'FAKE-TOKEN' });
      },
    });
    await m.open('a').catch(() => {});

    expect(spy).toHaveBeenCalled();
    expect(JSON.stringify(spy.mock.calls.map((c) => c.map(String)))).not.toContain('FAKE-TOKEN');
    expect(spy.mock.calls.flat().every((arg) => typeof arg === 'string')).toBe(true);
    spy.mockRestore();
  });
});

describe('callbacks outside the manager’s control', () => {
  it('a never-settling onOpen does not block close, and the session is terminated', async () => {
    const cleanup = vi.fn();
    let signal!: AbortSignal;
    const m = createWidgetManager();
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) => {
        signal = e.signal;
        e.addCleanup(cleanup);
        return new Promise<void>(() => {});
      },
    });
    void m.open('a');

    expect(await outcome(m.close('a'))).toMatchObject({ status: 'fulfilled' });
    expect(signal.aborted).toBe(true);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('a never-settling onClose delays destroy(), but sessions and signals are already terminated', async () => {
    const signals: AbortSignal[] = [];
    const m = createWidgetManager({ policy: 'multiple' });
    for (const id of ['a', 'b']) {
      m.register({
        id,
        title: id,
        onOpen: (e) => void signals.push(e.signal),
        onClose: () => new Promise<void>(() => {}),
      });
      await m.open(id);
    }

    expect(await outcome(m.destroy(), 50)).toEqual({ status: 'hung' });
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(m.getSnapshot()).toMatchObject({ destroyed: true, widgets: [], activeWidgetId: null });
  });

  it('work that ignores cancellation cannot change manager state', async () => {
    const gate = deferred();
    let ranAnyway = false;
    const m = createWidgetManager();
    m.register({
      id: 'a',
      title: 'a',
      onOpen: async () => {
        await gate.promise;
        ranAnyway = true;
      },
    });
    const opening = m.open('a');
    await m.destroy();
    gate.resolve();
    await opening;

    expect(ranAnyway).toBe(true); // application code is not forcibly stopped
    expect(m.getWidgets()).toEqual([]);
  });

  it('lazy loading that finishes after teardown never runs onOpen', async () => {
    const gate = deferred();
    const onOpen = vi.fn();
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a', load: () => gate.promise.then(() => ({ onOpen })) });
    const opening = m.open('a');
    await m.destroy();
    gate.resolve();
    await opening;

    expect(onOpen).not.toHaveBeenCalled();
  });
});
