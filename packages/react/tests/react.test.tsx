// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { lazy, StrictMode, useState } from 'react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { OpenPolicy, WidgetManager } from '@m.magd/widget-manager-core';
import {
  WidgetContent, WidgetDock, WidgetFooter, WidgetHost, WidgetMenu, WidgetProvider,
  useWidgetManager, useWidgets, useWidgetState,
} from '@m.magd/widget-manager-react';
import type { WidgetComponentProps } from '@m.magd/widget-manager-react';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeManager(policy?: OpenPolicy) {
  const manager = createWidgetManager({ policy });
  manager.register({ id: 'a', title: 'Alpha' });
  manager.register({ id: 'b', title: 'Beta' });
  manager.register({ id: 'drop', title: 'Drop', behavior: { keepAlive: false } });
  return manager;
}

function Form({ widgetId, payload }: WidgetComponentProps) {
  const [text, setText] = useState('');
  return (
    <>
      <WidgetContent>
        <input aria-label={`input-${widgetId}`} value={text} onChange={(e) => setText(e.target.value)} />
        <output data-testid={`payload-${widgetId}`}>{JSON.stringify(payload)}</output>
      </WidgetContent>
      <WidgetFooter>footer-{widgetId}</WidgetFooter>
    </>
  );
}
const components = { a: Form, b: Form, drop: Form };

function App({ manager, children }: { manager: WidgetManager; children?: ReactNode }) {
  return (
    <WidgetProvider manager={manager}>
      <WidgetMenu />
      <WidgetHost components={components} />
      <WidgetDock />
      {children}
    </WidgetProvider>
  );
}

const input = (id: string) => screen.queryByLabelText<HTMLInputElement>(`input-${id}`);
const menuItem = (id: string) => document.querySelector<HTMLButtonElement>(`.mwm-menu-item[data-mwm-id="${id}"]`)!;
const click = (el: Element) => act(async () => void fireEvent.click(el));
const op = (fn: () => Promise<unknown>) => act(async () => void (await fn()));

describe('provider and hooks', () => {
  it('requires a provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    function Orphan() {
      useWidgetManager();
      return null;
    }
    expect(() => render(<Orphan />)).toThrow(/WidgetProvider/);
  });

  it('stays in sync with changes made outside React', async () => {
    const manager = makeManager();
    function Status() {
      return <p data-testid="status">{useWidgetState('a')?.state}:{useWidgets().length}</p>;
    }
    render(<App manager={manager}><Status /></App>);
    expect(screen.getByTestId('status').textContent).toBe('closed:3');
    await op(() => manager.open('a'));
    expect(screen.getByTestId('status').textContent).toBe('open:3');
    await act(async () => manager.register({ id: 'c', title: 'C' }));
    expect(screen.getByTestId('status').textContent).toBe('open:4');
  });

  it('does not re-render a consumer of an unchanged widget', async () => {
    const manager = makeManager('multiple');
    const renders = vi.fn();
    function WatchB() {
      useWidgetState('b');
      renders();
      return null;
    }
    render(<WidgetProvider manager={manager}><WatchB /></WidgetProvider>);
    const before = renders.mock.calls.length;
    await op(() => manager.open('a'));
    await op(() => manager.minimize('a'));
    expect(renders.mock.calls.length).toBe(before);
    await op(() => manager.open('b'));
    expect(renders.mock.calls.length).toBeGreaterThan(before);
  });

  it('keeps providers independent', async () => {
    const one = makeManager();
    const two = makeManager();
    render(
      <>
        <div data-testid="one"><App manager={one} /></div>
        <div data-testid="two"><App manager={two} /></div>
      </>,
    );
    await click(screen.getByTestId('one').querySelector('[data-mwm-id="a"]')!);
    expect(screen.getByTestId('one').querySelector('section')).not.toBeNull();
    expect(screen.getByTestId('two').querySelector('section')).toBeNull();
    expect(two.getState('a')).toBe('closed');
  });
});

describe('subscription cleanup and Strict Mode', () => {
  it('unsubscribes everything on unmount and leaves an external manager alive', async () => {
    const manager = makeManager();
    let live = 0;
    const subscribe = manager.subscribe.bind(manager);
    manager.subscribe = (listener) => {
      live++;
      const off = subscribe(listener);
      return () => {
        live--;
        off();
      };
    };
    const view = render(<StrictMode><App manager={manager} /></StrictMode>);
    expect(live).toBeGreaterThan(0);
    await op(() => manager.open('a'));
    view.unmount();
    await act(async () => {});
    expect(live).toBe(0);
    expect(manager.getSnapshot().destroyed).toBe(false);
  });

  it('survives Strict Mode with an owned manager and destroys it on real unmount', async () => {
    const onClose = vi.fn();
    const created: WidgetManager[] = [];
    const createManager = () => {
      const m = createWidgetManager();
      m.register({ id: 'a', title: 'Alpha', onClose });
      created.push(m);
      return m;
    };
    const view = render(
      <StrictMode>
        <WidgetProvider createManager={createManager}>
          <WidgetMenu />
          <WidgetHost components={components} />
        </WidgetProvider>
      </StrictMode>,
    );
    await act(async () => {});
    await click(menuItem('a'));
    expect(input('a')).not.toBeNull();
    expect(created.every((m) => !m.getSnapshot().destroyed)).toBe(true);
    view.unmount();
    await act(async () => {});
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(created.filter((m) => m.getSnapshot().destroyed)).toHaveLength(1);
  });
});

describe('components', () => {
  it('opens from the menu, shows header, content and footer, and manages focus', async () => {
    const manager = makeManager();
    render(<App manager={manager} />);
    await click(menuItem('a'));
    const panel = screen.getByRole('region', { name: 'Alpha' });
    expect(panel.textContent).toContain('footer-a');
    expect(menuItem('a').getAttribute('aria-current')).toBe('true');
    expect(document.activeElement).toBe(panel);
    await click(screen.getByRole('button', { name: 'Close' }));
    expect(manager.getState('a')).toBe('closed');
    expect(input('a')).toBeNull();
    expect(document.activeElement).toBe(menuItem('a'));
  });

  it('preserves component state while minimized and restores from the dock', async () => {
    const manager = makeManager();
    render(<App manager={manager} />);
    await op(() => manager.open('a'));
    fireEvent.change(input('a')!, { target: { value: 'kept' } });
    await click(screen.getByRole('button', { name: 'Minimize' }));
    expect(input('a')!.closest('[hidden]')).not.toBeNull();
    await click(document.querySelector('.mwm-dock-item')!);
    expect(input('a')!.value).toBe('kept');
    expect(input('a')!.closest('[hidden]')).toBeNull();
  });

  it('unmounts on minimize when keepAlive is false', async () => {
    const manager = makeManager();
    render(<App manager={manager} />);
    await op(() => manager.open('drop'));
    fireEvent.change(input('drop')!, { target: { value: 'lost' } });
    await op(() => manager.minimize('drop'));
    expect(input('drop')).toBeNull();
    await op(() => manager.restore('drop'));
    expect(input('drop')!.value).toBe('');
  });

  it('resets state in a new session', async () => {
    const manager = makeManager();
    render(<App manager={manager} />);
    await op(() => manager.open('a'));
    fireEvent.change(input('a')!, { target: { value: 'old' } });
    await op(() => manager.close('a'));
    await op(() => manager.open('a'));
    expect(input('a')!.value).toBe('');
  });

  it('passes payload updates', async () => {
    const manager = makeManager();
    render(<App manager={manager} />);
    await op(() => manager.open('a', { orderId: 1 }));
    await op(() => manager.open('a', { orderId: 2 }));
    expect(screen.getByTestId('payload-a').textContent).toBe('{"orderId":2}');
  });

  it('loads lazy components', async () => {
    const manager = makeManager();
    let resolve!: () => void;
    const Lazy = lazy(
      () =>
        new Promise<{ default: () => ReactNode }>((done) => {
          resolve = () => done({ default: () => <p>lazy ready</p> });
        }),
    );
    render(
      <WidgetProvider manager={manager}>
        <WidgetHost components={{ a: Lazy }} />
      </WidgetProvider>,
    );
    await op(() => manager.open('a'));
    expect(screen.getByText('Loading…')).toBeTruthy();
    await act(async () => resolve());
    expect(await screen.findByText('lazy ready')).toBeTruthy();
  });

  it('contains a crashing widget', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const manager = makeManager('multiple');
    function Crash(): ReactNode {
      throw new Error('crash');
    }
    render(
      <WidgetProvider manager={manager}>
        <WidgetHost components={{ a: Crash, b: Form }} />
      </WidgetProvider>,
    );
    await op(() => manager.open('b'));
    await op(() => manager.open('a'));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(input('b')).not.toBeNull();
  });

  it('supports custom shell, menu items, icons, labels and RTL', async () => {
    const manager = makeManager();
    render(
      <WidgetProvider manager={manager} dir="rtl" labels={{ menu: 'الأدوات' }} renderIcon={() => <i>★</i>}>
        <WidgetMenu renderItem={(w) => <b>{w.title}!</b>} />
        <WidgetHost
          components={{ a: () => <p>body</p> }}
          renderShell={(w, content) => <article aria-label={w.title}>{content}</article>}
        />
      </WidgetProvider>,
    );
    const toolbar = screen.getByRole('toolbar', { name: 'الأدوات' });
    expect(toolbar.getAttribute('dir')).toBe('rtl');
    await click(screen.getByText('Alpha!'));
    expect(screen.getByRole('article', { name: 'Alpha' }).textContent).toBe('body');
    await op(() => manager.minimize('a'));
    expect(document.querySelector('article')!.closest('[hidden]')).not.toBeNull();
  });

  it('supports arrow-key navigation in the menu', () => {
    render(<App manager={makeManager()} />);
    act(() => menuItem('a').focus());
    act(() => void fireEvent.keyDown(menuItem('a'), { key: 'ArrowDown' }));
    expect(document.activeElement).toBe(menuItem('b'));
    expect(menuItem('b').tabIndex).toBe(0);
    expect(menuItem('a').tabIndex).toBe(-1);
  });

  it('renders titles as text', async () => {
    const manager = createWidgetManager();
    manager.register({ id: 'x', title: '<img src=x onerror=alert(1)>' });
    render(<App manager={manager} />);
    await op(() => manager.open('x'));
    expect(document.querySelectorAll('img')).toHaveLength(0);
  });
});
