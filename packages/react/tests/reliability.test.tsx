// @vitest-environment jsdom
import { createWidgetManager } from '@m.magd/widget-manager-core';
import { WidgetDock, WidgetHost, WidgetMenu, WidgetProvider } from '@m.magd/widget-manager-react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const components = {
  a: () => <p>content a</p>,
  b: () => <p>content b</p>,
};

function create(lockA = false) {
  const manager = createWidgetManager();
  manager.register({ id: 'a', title: 'Alpha', behavior: { minimizable: !lockA } });
  manager.register({ id: 'b', title: 'Beta' });
  return manager;
}

const ui = (
  <>
    <WidgetMenu />
    <WidgetHost components={components} />
    <WidgetDock />
  </>
);

const click = (name: string) =>
  act(async () => void fireEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name })));
const panel = (id: string) => document.querySelector<HTMLElement>(`[data-mwm-widget="${id}"]`);

describe('policy conflicts from the UI', () => {
  it.each(['throw', 'reject'])('reports a callback that fails by %s once per attempt', async (mode) => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new TypeError('feedback failed');
    const onPolicyConflict = vi.fn(() => {
      if (mode === 'throw') throw failure;
      return Promise.reject(failure);
    });
    const manager = create(true);
    await manager.open('b');
    await manager.minimize('b');
    await manager.open('a');
    const snapshot = manager.getSnapshot();
    render(<WidgetProvider manager={manager} onPolicyConflict={onPolicyConflict}>{ui}</WidgetProvider>);

    await click('Beta');
    expect(onPolicyConflict).toHaveBeenCalledTimes(1);
    const dock = screen.getByRole('group', { name: 'Minimized widgets' });
    await act(async () => void fireEvent.click(within(dock).getByRole('button', { name: 'Beta' })));
    expect(onPolicyConflict.mock.calls).toEqual([
      [{ widgetId: 'b', blockingWidgetId: 'a' }],
      [{ widgetId: 'b', blockingWidgetId: 'a' }],
    ]);
    expect(report.mock.calls).toEqual(Array.from({ length: 2 }, () => ['[widget-react] onPolicyConflict failed (TypeError)']));
    await expect(manager.open('b')).rejects.toMatchObject({ code: 'POLICY_CONFLICT' });
    expect(onPolicyConflict).toHaveBeenCalledTimes(2);
    expect(manager.getSnapshot()).toBe(snapshot);
  });

  it('a rejected menu click changes nothing and does not steal focus later', async () => {
    const manager = create(true);
    render(<WidgetProvider manager={manager}>{ui}</WidgetProvider>);
    await click('Alpha');
    await click('Beta');
    expect(manager.getState('a')).toBe('open');
    expect(manager.getState('b')).toBe('closed');

    await act(() => manager.close('a'));
    const outside = document.body.appendChild(document.createElement('input'));
    outside.focus();
    await act(() => manager.open('b'));
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});

describe('external manager lifetime', () => {
  it('leaves an external manager alive after unmount', async () => {
    const manager = create();
    const view = render(<WidgetProvider manager={manager}>{ui}</WidgetProvider>);
    await click('Alpha');
    await act(async () => view.unmount());
    expect(manager.getState('a')).toBe('open');
    expect(manager.getSnapshot().destroyed).toBe(false);
  });

  it('empties the UI when the application destroys the manager', async () => {
    const error = vi.spyOn(console, 'error');
    const manager = create();
    render(<WidgetProvider manager={manager}>{ui}</WidgetProvider>);
    await click('Alpha');
    await act(() => manager.destroy());

    expect(panel('a')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Alpha' })).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });
});

describe('owned manager disposal', () => {
  it.each(['close', 'unregister'] as const)('destroys after pending %s settles', async (operation) => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const manager = createWidgetManager();
    const onDestroy = vi.fn();
    const onClose = vi.fn(async () => {
      await gate;
      await expect(manager.destroy()).rejects.toMatchObject({ code: 'TEARDOWN_IN_PROGRESS' });
    });
    manager.register({
      id: 'a',
      title: 'Alpha',
      onClose,
      onDestroy,
    });
    manager.register({ id: 'b', title: 'Beta' });
    await manager.open('a');
    const view = render(<StrictMode><WidgetProvider createManager={() => manager}>{ui}</WidgetProvider></StrictMode>);
    let releasing!: Promise<boolean>;
    await act(async () => {
      releasing = manager[operation]('a');
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    await expect(manager.destroy()).rejects.toMatchObject({ code: 'TEARDOWN_IN_PROGRESS' });
    await act(async () => view.unmount());
    expect(manager.getSnapshot().destroyed).toBe(false);

    finish();
    await releasing;
    expect(manager.getSnapshot().destroyed).toBe(true);
    expect(onDestroy).toHaveBeenCalledTimes(1);
    expect(manager.getWidgets()).toEqual([]);
    await expect(manager.open('b')).rejects.toMatchObject({ code: 'DESTROYED' });
  });

  it('reports a rejected teardown hook and still reaches terminal disposal', async () => {
    const onError = vi.fn();
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    const manager = createWidgetManager({ onError });
    const failure = new Error('cleanup failed');
    manager.register({ id: 'a', title: 'Alpha', onDestroy: () => Promise.reject(failure) });
    await manager.open('a');
    const view = render(<WidgetProvider createManager={() => manager} />);
    await act(async () => view.unmount());

    expect(onError).toHaveBeenCalledWith({ widgetId: 'a', hook: 'onDestroy', error: failure });
    expect(report).toHaveBeenCalledWith('[widget-react] owned manager disposal failed (WidgetError)');
    await expect(manager.destroy()).resolves.toBeUndefined();
    expect(() => manager.register({ id: 'b', title: 'Beta' })).toThrowError(expect.objectContaining({ code: 'DESTROYED' }));
  });
});

describe('Strict Mode', () => {
  it('keeps activation hooks paired across clicks and releases them on unmount', async () => {
    let attached = 0;
    let sessions = 0;
    const view = render(
      <StrictMode>
        <WidgetProvider
          createManager={() => {
            const manager = createWidgetManager();
            manager.register({
              id: 'a',
              title: 'Alpha',
              onOpen: ({ signal }) => {
                sessions++;
                signal.addEventListener('abort', () => sessions--);
              },
              onActivate: ({ activeSignal }) => {
                attached++;
                activeSignal.addEventListener('abort', () => attached--);
              },
            });
            manager.register({ id: 'b', title: 'Beta' });
            return manager;
          }}
        >
          {ui}
        </WidgetProvider>
      </StrictMode>,
    );
    await click('Alpha');
    expect([sessions, attached]).toEqual([1, 1]);
    await click('Beta');
    expect([sessions, attached]).toEqual([1, 0]);
    await click('Alpha');
    expect([sessions, attached]).toEqual([1, 1]);

    await act(async () => view.unmount());
    expect([sessions, attached]).toEqual([0, 0]);
  });
});

describe('hydration', () => {
  it('hydrates server markup without recoverable errors and stays interactive', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const app = () => (
      <WidgetProvider createManager={() => create()}>{ui}</WidgetProvider>
    );
    const container = document.body.appendChild(document.createElement('div'));
    container.innerHTML = renderToString(app());
    const onRecoverableError = vi.fn();
    const error = vi.spyOn(console, 'error');
    const root = await act(async () => hydrateRoot(container, app(), { onRecoverableError }));
    await click('Alpha');

    expect(panel('a')?.textContent).toContain('content a');
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
});
