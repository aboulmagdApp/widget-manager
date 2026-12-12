// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import { createWidgetUI } from '@m.magd/widget-manager-dom';
import type { WidgetRenderer, WidgetUIOptions, WidgetView } from '@m.magd/widget-manager-dom';

let panels: HTMLElement;
let dock: HTMLElement;
const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => void unhandled.push(reason);

beforeEach(() => {
  document.body.innerHTML = '<div id="p"></div><div id="d"></div>';
  panels = document.getElementById('p')!;
  dock = document.getElementById('d')!;
  unhandled.length = 0;
  process.on('unhandledRejection', onUnhandled);
});
afterEach(() => {
  process.off('unhandledRejection', onUnhandled);
  vi.restoreAllMocks();
});

/** Long enough for Node to flag a rejection as unhandled. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

function setup(renderer: WidgetRenderer, extra: Partial<WidgetUIOptions<Record<string, unknown>, unknown>> = {}) {
  const onError = vi.fn();
  const manager = createWidgetManager({ policy: 'multiple' });
  manager.register({ id: 'a', title: 'A' });
  manager.register({ id: 'b', title: 'B' });
  const ui = createWidgetUI({ manager, panels, dock, renderers: { a: renderer }, onError, ...extra });
  return { manager, ui, onError };
}

function lateRenderer() {
  let resolve!: (view: WidgetView) => void;
  let reject!: (error: unknown) => void;
  const renderer: WidgetRenderer = () =>
    new Promise<WidgetView>((res, rej) => {
      resolve = res;
      reject = rej;
    });
  return { renderer, resolve: (v: WidgetView) => resolve(v), reject: (e: unknown) => reject(e) };
}

const boom = new Error('boom');
const thrower = () => {
  throw boom;
};

describe('P0-06 DOM asynchronous failures', () => {
  it('reports a throwing destroy() of a view that resolved after close', async () => {
    const late = lateRenderer();
    const { manager, onError } = setup(late.renderer);
    await manager.open('a');
    await manager.close('a');
    late.resolve({ destroy: thrower });
    await flush();

    expect(unhandled).toEqual([]);
    expect(onError).toHaveBeenCalledWith({ widgetId: 'a', hook: 'destroy', error: boom });
  });

  it('reports a throwing update() applied while an async view attaches', async () => {
    const late = lateRenderer();
    const { manager, onError } = setup(late.renderer);
    await manager.open('a', 1);
    await manager.open('a', 2);
    late.resolve({ update: thrower });
    await flush();

    expect(unhandled).toEqual([]);
    expect(onError).toHaveBeenCalledWith({ widgetId: 'a', hook: 'update', error: boom });
  });

  it('reports a rejected async renderer and shows a message', async () => {
    const late = lateRenderer();
    const { manager, onError } = setup(late.renderer);
    await manager.open('a');
    late.reject(boom);
    await flush();

    expect(unhandled).toEqual([]);
    expect(onError).toHaveBeenCalledWith({ widgetId: 'a', hook: 'render', error: boom });
    expect(panels.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('reports a throwing synchronous update() and keeps the rest of the UI in sync', async () => {
    const { manager, onError } = setup(() => ({ update: thrower }));
    await manager.open('a', 1);
    await manager.open('b');
    await manager.open('a', 2);
    await manager.minimize('b');

    expect(onError).toHaveBeenCalledWith({ widgetId: 'a', hook: 'update', error: boom });
    expect(dock.querySelector('[data-mwm-id="b"]')).not.toBeNull();
  });

  it('reports a rejected promise returned by update() or destroy()', async () => {
    const { manager, onError } = setup(() => ({
      update: () => Promise.reject(boom) as unknown as void,
      destroy: () => Promise.reject(boom) as unknown as void,
    }));
    await manager.open('a', 1);
    await manager.open('a', 2);
    await manager.close('a');
    await flush();

    expect(unhandled).toEqual([]);
    expect(onError.mock.calls.map((c) => c[0].hook)).toEqual(['update', 'destroy']);
  });

  it('reports a throwing destroy() and still removes the panel', async () => {
    const { manager, onError } = setup(() => ({ destroy: thrower }));
    await manager.open('a');
    await manager.close('a');

    expect(onError).toHaveBeenCalledWith({ widgetId: 'a', hook: 'destroy', error: boom });
    expect(panels.children).toHaveLength(0);
  });

  it('disposes a view that resolves after the adapter was destroyed', async () => {
    const late = lateRenderer();
    const destroy = vi.fn(thrower);
    const { manager, ui, onError } = setup(late.renderer);
    await manager.open('a');
    ui.destroy();
    late.resolve({ destroy });
    await flush();

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(unhandled).toEqual([]);
    expect(panels.children).toHaveLength(0);
  });

  it('survives an onError handler that throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const late = lateRenderer();
    const { manager } = setup(late.renderer, { onError: thrower });
    await manager.open('a');
    late.reject(boom);
    await flush();

    expect(unhandled).toEqual([]);
  });

  it('default reporting does not print the thrown object or its message', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { manager } = setup(
      () => {
        throw new Error('token=FAKE-TOKEN');
      },
      { onError: undefined },
    );
    await manager.open('a');

    expect(spy).toHaveBeenCalled();
    expect(spy.mock.calls.flat().every((arg) => typeof arg === 'string' && !arg.includes('FAKE-TOKEN'))).toBe(true);
  });
});

describe('DOM teardown', () => {
  it.each([
    ['visible', false],
    ['hidden', true],
  ])('restores a dock that was originally %s', async (_, hidden) => {
    dock.hidden = hidden;
    const { manager, ui } = setup(() => {});
    await manager.open('a');
    await manager.minimize('a');
    expect(dock.hidden).toBe(false);
    await manager.close('a');
    expect(dock.hidden).toBe(true);
    ui.destroy();

    expect(dock.hidden).toBe(hidden);
    expect(dock.hasAttribute('hidden')).toBe(hidden);
  });

  it('leaves caller-owned containers exactly as they were', async () => {
    dock.setAttribute('class', 'mine');
    dock.setAttribute('aria-label', 'original');
    const before = [panels.outerHTML, dock.outerHTML];
    const { manager, ui } = setup(() => {}, { dir: 'rtl' });
    await manager.open('a');
    await manager.minimize('a');
    ui.destroy();

    expect([panels.outerHTML.replace(' class=""', ''), dock.outerHTML]).toEqual(before);
  });
});
