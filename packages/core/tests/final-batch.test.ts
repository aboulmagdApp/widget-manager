import { describe, expect, it, vi } from 'vitest';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { LifecycleEvent } from '@m.magd/widget-manager-core';
import { deferred, outcome, tick } from './helpers.js';

const quiet = () => createWidgetManager({ onError: () => {} });
const abortError = () => new DOMException('aborted', 'AbortError');

describe('B1 reopening while load() is pending', () => {
  it('load() awaiting close() then open() of its own widget fails fast instead of deadlocking', async () => {
    let inner: unknown;
    let loads = 0;
    const onOpen = vi.fn();
    const m = quiet();
    m.register({
      id: 'a',
      title: 'a',
      load: async () => {
        loads++;
        await tick();
        await m.close('a');
        await m.open('a').catch((error: unknown) => (inner = error));
        return { onOpen };
      },
    });

    expect(await outcome(m.open('a'))).toMatchObject({ status: 'fulfilled' });
    expect(inner).toMatchObject({ code: 'LOAD_IN_PROGRESS', widgetId: 'a' });
    expect(m.getState('a')).toBe('closed');
    expect(onOpen).not.toHaveBeenCalled();

    await expect(m.open('a')).resolves.toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(loads).toBe(1);
  });

  it('rejects without changing anything, and a duplicate open of the current session still resolves', async () => {
    const gate = deferred();
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a', load: () => gate.promise.then(() => ({})) });
    const first = m.open('a');

    expect(await outcome(m.open('a'))).toEqual({ status: 'fulfilled', value: false });
    await m.close('a');
    const before = m.getSnapshot();
    await expect(m.open('a')).rejects.toMatchObject({ code: 'LOAD_IN_PROGRESS' });
    expect(m.getSnapshot()).toBe(before);

    gate.resolve();
    await first;
    await expect(m.open('a')).resolves.toBe(true);
  });

  it('allows a retry after a failed load', async () => {
    let attempts = 0;
    const m = quiet();
    m.register({
      id: 'a',
      title: 'a',
      load: async () => {
        if (++attempts === 1) throw new Error('offline');
        return {};
      },
    });
    await expect(m.open('a')).rejects.toMatchObject({ code: 'LIFECYCLE_FAILED' });
    await expect(m.open('a')).resolves.toBe(true);
  });
});

describe('B2 onDeactivate receives the retiring period', () => {
  it('when an activeSignal abort listener re-activates the widget', async () => {
    const activated: AbortSignal[] = [];
    const deactivated: Array<{ signal: AbortSignal; aborted: boolean }> = [];
    const m = createWidgetManager({ policy: 'multiple' });
    m.register({
      id: 'a',
      title: 'a',
      onActivate: (e) => {
        activated.push(e.activeSignal);
        if (activated.length === 1) {
          e.activeSignal.addEventListener('abort', () => void m.activate('a'));
        }
      },
      onDeactivate: (e) => void deactivated.push({ signal: e.activeSignal, aborted: e.activeSignal.aborted }),
    });
    m.register({ id: 'b', title: 'b' });
    await m.open('a');
    await m.open('b');

    expect(activated).toHaveLength(2);
    expect(deactivated).toEqual([{ signal: activated[0], aborted: true }]);
    expect(activated[1]!.aborted).toBe(false);
  });
});

describe('B3 notifications wait for the whole abort batch', () => {
  it('a commit from an abort listener does not deliver before the remaining signals abort', async () => {
    let event!: LifecycleEvent;
    const seen: Array<{ state: string; aborted: boolean[] }> = [];
    const order: number[] = [];
    const m = createWidgetManager({ policy: 'multiple' });
    const observe = () =>
      seen.push({
        state: m.getState('a')!,
        aborted: [event.signal.aborted, event.payloadSignal.aborted, event.activeSignal.aborted],
      });
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) => {
        // The session signal aborts first; the payload and active signals are still queued.
        e.signal.addEventListener('abort', () => void m.open('b'));
      },
      onActivate: (e) => void (event = e),
    });
    m.register({ id: 'b', title: 'b' });
    await m.open('a', 1);
    m.subscribe((s) => {
      order.push(s.sequence);
      observe();
    });
    m.on('statechange', (e) => {
      if (e.widgetId === 'a') observe();
    });
    await m.close('a');

    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(seen.every((s) => s.state === 'closed' && s.aborted.every(Boolean))).toBe(true);
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(m.getState('b')).toBe('open');
  });

  it('nested abort batches are all complete before the first listener runs', async () => {
    const signals: AbortSignal[] = [];
    const events: string[] = [];
    const m = createWidgetManager({ policy: 'multiple' });
    for (const [id, next] of [['a', 'b'], ['b', 'c'], ['c', undefined]] as const) {
      m.register({
        id,
        title: id,
        onOpen: (e) => {
          signals.push(e.signal, e.payloadSignal);
          if (next) e.signal.addEventListener('abort', () => void m.close(next));
        },
      });
      await m.open(id);
    }
    m.on('statechange', (e) => events.push(`${e.widgetId}:${signals.every((s) => s.aborted)}`));
    await m.close('a');

    expect(events).toEqual(['a:true', 'b:true', 'c:true']);
  });
});

describe('B4 destroy() while a close or unregister is releasing resources', () => {
  const refused = { status: 'rejected', reason: { code: 'TEARDOWN_IN_PROGRESS' } };

  it.each(['onClose', 'cleanup', 'onDeactivate'] as const)(
    'is refused without partial destruction while an async %s is pending',
    async (slow) => {
      const gate = deferred();
      const otherClosed = vi.fn();
      const m = createWidgetManager({ policy: 'multiple' });
      m.register({ id: 'other', title: 'o', onClose: otherClosed });
      m.register({
        id: 'a',
        title: 'a',
        onOpen: (e) => {
          if (slow === 'cleanup') e.addCleanup(() => gate.promise);
        },
        ...(slow !== 'cleanup' && { [slow]: () => gate.promise }),
      });
      await m.open('other');
      await m.open('a');
      const closing = m.close('a');
      const before = m.getSnapshot();

      expect(await outcome(m.destroy())).toMatchObject(refused);
      expect(m.getSnapshot()).toBe(before);
      expect(otherClosed).not.toHaveBeenCalled();

      gate.resolve();
      await closing;
      await expect(m.destroy()).resolves.toBeUndefined();
      expect(otherClosed).toHaveBeenCalledTimes(1);
    },
  );

  it('is refused while unregister() is still running onDestroy', async () => {
    const gate = deferred();
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a', onDestroy: () => gate.promise });
    await m.open('a');
    const removing = m.unregister('a');
    await tick();

    expect(await outcome(m.destroy())).toMatchObject(refused);
    gate.resolve();
    await removing;
    await expect(m.destroy()).resolves.toBeUndefined();
  });

  it('is refused while a failed open or a late cleanup is releasing resources', async () => {
    const rollback = deferred();
    const late = deferred();
    let register!: LifecycleEvent['addCleanup'];
    const m = quiet();
    m.register({
      id: 'failing',
      title: 'f',
      onOpen: (e) => {
        e.addCleanup(() => rollback.promise);
        throw new Error('no');
      },
    });
    m.register({ id: 'a', title: 'a', onOpen: (e) => void (register = e.addCleanup) });
    const opening = m.open('failing').catch(() => {});
    expect(await outcome(m.destroy())).toMatchObject(refused);
    rollback.resolve();
    await opening;

    await m.open('a');
    await m.close('a');
    register(() => late.promise);
    expect(await outcome(m.destroy())).toMatchObject(refused);
    late.resolve();
    await tick();
    expect(await outcome(m.destroy())).toMatchObject({ status: 'fulfilled' });
  });

  it.each(['onClose', 'cleanup', 'onDestroy', 'abort listener'] as const)(
    'is refused when called synchronously from %s',
    async (from) => {
      let inner!: Promise<unknown>;
      const call = () => void (inner = m.destroy());
      const m = quiet();
      m.register({
        id: 'a',
        title: 'a',
        onOpen: (e) => {
          if (from === 'cleanup') e.addCleanup(call);
          if (from === 'abort listener') e.signal.addEventListener('abort', call);
        },
        ...((from === 'onClose' || from === 'onDestroy') && { [from]: call }),
      });
      await m.open('a');
      await m.unregister('a');

      expect(await outcome(inner)).toMatchObject(refused);
      expect(m.getSnapshot().destroyed).toBe(false);
      await expect(m.destroy()).resolves.toBeUndefined();
    },
  );

  it('succeeds immediately after a close whose hooks are all synchronous', async () => {
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'a', onClose: () => {}, onOpen: (e) => e.addCleanup(() => {}) });
    await m.open('a');
    const closing = m.close('a');

    expect(await outcome(m.destroy())).toMatchObject({ status: 'fulfilled' });
    await closing;
  });

  it('is not blocked after teardown work fails', async () => {
    const m = quiet();
    m.register({
      id: 'a',
      title: 'a',
      onClose: async () => {
        throw new Error('no');
      },
      onOpen: (e) =>
        e.addCleanup(() => {
          throw new Error('no');
        }),
    });
    await m.open('a');
    await expect(m.close('a')).rejects.toMatchObject({ code: 'LIFECYCLE_FAILED' });
    await expect(m.destroy()).resolves.toBeUndefined();
  });
});

describe('B5 AbortError suppression', () => {
  it.each(['onClose', 'onDeactivate'] as const)('reports an AbortError thrown by %s and still cleans up', async (hook) => {
    const onError = vi.fn();
    const cleanup = vi.fn();
    const m = createWidgetManager({ onError });
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) => e.addCleanup(cleanup),
      [hook]: async () => {
        throw abortError();
      },
    });
    await m.open('a');

    await expect(m.close('a')).rejects.toMatchObject({ code: 'LIFECYCLE_FAILED' });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ hook }));
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('reports an AbortError thrown by a cleanup or onDestroy and runs the other cleanups', async () => {
    const onError = vi.fn();
    const earlier = vi.fn();
    const m = createWidgetManager({ onError });
    m.register({
      id: 'a',
      title: 'a',
      onOpen: (e) => {
        e.addCleanup(earlier);
        e.addCleanup(() => {
          throw abortError();
        });
      },
      onDestroy: () => {
        throw abortError();
      },
    });
    await m.open('a');

    await expect(m.destroy()).rejects.toMatchObject({ code: 'LIFECYCLE_FAILED' });
    expect(onError.mock.calls.map(([d]) => d.hook)).toEqual(['cleanup', 'onDestroy']);
    expect(earlier).toHaveBeenCalledTimes(1);
  });

  it.each(['close', 'new payload'] as const)('stays quiet when %s cancels onOpen or onUpdate work', async (cause) => {
    const onError = vi.fn();
    const abortable = (signal: AbortSignal) =>
      new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(abortError())));
    const m = createWidgetManager({ onError });
    m.register({ id: 'init', title: 'i', onOpen: (e) => abortable(e.signal) });
    m.register({ id: 'data', title: 'd', onUpdate: (e) => (e.payload === 1 ? abortable(e.payloadSignal) : undefined) });

    if (cause === 'close') {
      const opening = m.open('init');
      await m.close('init');
      await expect(opening).resolves.toBe(true);
    } else {
      await m.open('data', 0);
      const stale = m.open('data', 1);
      await m.open('data', 2);
      await expect(stale).resolves.toBe(true);
    }
    expect(onError).not.toHaveBeenCalled();
  });

  it('stays quiet when switching away cancels onActivate work', async () => {
    const onError = vi.fn();
    const m = createWidgetManager({ onError });
    m.register({
      id: 'a',
      title: 'a',
      onActivate: (e) =>
        new Promise<void>((_, reject) => e.activeSignal.addEventListener('abort', () => reject(abortError()))),
    });
    m.register({ id: 'b', title: 'b' });
    const opening = m.open('a');
    await m.open('b');

    await expect(opening).resolves.toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('B6 context is passed through exactly', () => {
  it.each([null, undefined, 0, ''])('keeps an explicit %j', async (context) => {
    const onOpen = vi.fn();
    const onDestroy = vi.fn();
    const m = createWidgetManager({ context });
    m.register({ id: 'a', title: 'a', onOpen, onDestroy });
    await m.open('a');
    await m.destroy();

    expect(m.context).toBe(context);
    expect(onOpen.mock.calls[0]![0].context).toBe(context);
    expect(onDestroy.mock.calls[0]![0].context).toBe(context);
  });

  it('is undefined when omitted', () => {
    expect(createWidgetManager().context).toBeUndefined();
    expect(createWidgetManager({ policy: 'multiple' }).context).toBeUndefined();
  });
});

describe('updateWidget', () => {
  it('publishes a new frozen snapshot without touching the session or running hooks', async () => {
    const hook = vi.fn();
    const m = createWidgetManager({ policy: 'multiple' });
    m.register({
      id: 'a',
      title: 'A',
      icon: 'one',
      badge: 1,
      tooltip: 'tip',
      onOpen: hook,
      onUpdate: hook,
      onActivate: hook,
      onDeactivate: hook,
      onMinimize: hook,
      onRestore: hook,
      onClose: hook,
    });
    m.register({ id: 'b', title: 'B' });
    expect(m.getWidget('a')).toMatchObject({ badge: 1, tooltip: 'tip', disabled: false, showInMenu: true });
    await m.open('a', { n: 1 });
    await m.open('b');
    hook.mockClear();
    const before = m.getWidget('a')!;
    const other = m.getWidget('b');
    const listener = vi.fn();
    m.subscribe(listener);

    expect(
      m.updateWidget('a', { title: 'A2', icon: 'two', badge: 'new', tooltip: undefined, showInMenu: false }),
    ).toBe(true);

    const after = m.getWidget('a')!;
    expect(after).toMatchObject({ title: 'A2', icon: 'two', badge: 'new', tooltip: undefined, showInMenu: false });
    expect(after).toMatchObject({ state: before.state, sessionId: before.sessionId, active: before.active });
    expect(after.payload).toBe(before.payload);
    expect(Object.isFrozen(after)).toBe(true);
    expect(before.title).toBe('A');
    expect(m.getWidget('b')).toBe(other);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(hook).not.toHaveBeenCalled();
  });

  it('is a no-op when nothing changes, and ignores keys that cannot be updated', () => {
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'A', group: 'g' });
    const snapshot = m.getSnapshot();

    expect(m.updateWidget('a', { title: 'A', title_: 'x' } as object)).toBe(false);
    expect(m.updateWidget('a', { title: undefined, disabled: undefined })).toBe(false);
    expect(m.updateWidget('a', { id: 'z', group: 'h' } as object)).toBe(false);
    expect(m.getSnapshot()).toBe(snapshot);
  });

  it('rejects unknown ids, a non-string title and a destroyed manager', async () => {
    const m = createWidgetManager();
    m.register({ id: 'a', title: 'A' });
    expect(() => m.updateWidget('x', {})).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
    expect(() => m.updateWidget('a', { title: 1 } as object)).toThrow(
      expect.objectContaining({ code: 'INVALID_DEFINITION' }),
    );
    await m.destroy();
    expect(() => m.updateWidget('a', {})).toThrow(expect.objectContaining({ code: 'DESTROYED' }));
  });

  it('disabled blocks opening and restoring, and leaves an existing session as it is', async () => {
    const onClose = vi.fn();
    const m = createWidgetManager({ policy: 'multiple' });
    m.register({ id: 'a', title: 'A', onClose });
    m.register({ id: 'closed', title: 'C', disabled: true });
    m.register({ id: 'b', title: 'B' });

    await expect(m.open('closed')).resolves.toBe(false);
    expect(m.getState('closed')).toBe('closed');

    await m.open('a', 1);
    await m.open('b');
    m.updateWidget('a', { disabled: true });
    expect(m.getState('a')).toBe('open');
    await expect(m.activate('a')).resolves.toBe(true);
    await expect(m.minimize('a')).resolves.toBe(true);
    await expect(m.restore('a')).resolves.toBe(false);
    await expect(m.open('a', 2)).resolves.toBe(false);
    expect(m.getWidget('a')).toMatchObject({ state: 'minimized', payload: 1 });

    m.updateWidget('a', { disabled: false });
    await expect(m.restore('a')).resolves.toBe(true);
    await expect(m.close('a')).resolves.toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('policy conflict details', () => {
  it('names the requested and the blocking widget', async () => {
    const m = createWidgetManager();
    m.register({ id: 'locked', title: 'l', behavior: { minimizable: false } });
    m.register({ id: 'other', title: 'o' });
    await m.open('locked');

    await expect(m.open('other')).rejects.toMatchObject({
      code: 'POLICY_CONFLICT',
      widgetId: 'other',
      blockingWidgetId: 'locked',
    });
  });
});
