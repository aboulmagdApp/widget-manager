// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { OpenPolicy, WidgetDefinition } from '@m.magd/widget-manager-core';
import { createWidgetUI } from '@m.magd/widget-manager-dom';
import type { WidgetUIOptions } from '@m.magd/widget-manager-dom';

let panels: HTMLElement;
let menu: HTMLElement;
let dock: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = '<nav id="m"></nav><div id="p"></div><div id="d"></div>';
  [menu, panels, dock] = ['m', 'p', 'd'].map((id) => document.getElementById(id)!) as [HTMLElement, HTMLElement, HTMLElement];
});
afterEach(() => vi.restoreAllMocks());

function setup(
  extra: Partial<WidgetUIOptions<Record<string, unknown>, unknown>> = {},
  definitions: WidgetDefinition[] = [{ id: 'a', title: 'Alpha' }, { id: 'b', title: 'Beta' }],
  policy?: OpenPolicy,
) {
  const manager = createWidgetManager({ policy });
  definitions.forEach((d) => manager.register(d));
  const ui = createWidgetUI({ manager, panels, menu, dock, ...extra });
  return { manager, ui };
}

const panel = (id: string) => panels.querySelector<HTMLElement>(`[data-mwm-widget="${id}"]`);
const menuItem = (id: string) => menu.querySelector<HTMLButtonElement>(`[data-mwm-id="${id}"]`);
const dockItem = (id: string) => dock.querySelector<HTMLButtonElement>(`[data-mwm-id="${id}"]`);
const click = (el: Element | null | undefined) => (el as HTMLElement).click();
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

describe('mounting', () => {
  it('mounts on open and unmounts on close, destroying the view', async () => {
    const destroy = vi.fn();
    let signal!: AbortSignal;
    const { manager } = setup({
      renderers: {
        a: (api) => {
          signal = api.signal;
          api.body.textContent = 'hello';
          api.footer.textContent = 'foot';
          return { destroy };
        },
      },
    });
    expect(panel('a')).toBeNull();
    await manager.open('a');
    expect(panel('a')!.textContent).toContain('hello');
    expect(panel('a')!.querySelector('.mwm-title')!.textContent).toBe('Alpha');
    await manager.close('a');
    expect(panel('a')).toBeNull();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(signal.aborted).toBe(true);
  });

  it('close and minimize buttons drive the manager', async () => {
    const { manager } = setup();
    await manager.open('a');
    click(panel('a')!.querySelector('[data-mwm-action="minimize"]'));
    expect(manager.getState('a')).toBe('minimized');
    await manager.restore('a');
    click(panel('a')!.querySelector('[data-mwm-action="close"]'));
    expect(manager.getState('a')).toBe('closed');
  });

  it('omits buttons the behaviour forbids and applies layout', async () => {
    const { manager } = setup({}, [
      { id: 'a', title: 'A', behavior: { closable: false, minimizable: false }, layout: { width: 420, position: 'right' } },
    ]);
    await manager.open('a');
    expect(panel('a')!.querySelectorAll('[data-mwm-action]')).toHaveLength(0);
    expect(panel('a')!.style.width).toBe('420px');
    expect(panel('a')!.dataset.position).toBe('right');
  });

  it('mounts widgets that were already open when the UI is created', async () => {
    const manager = createWidgetManager();
    manager.register({ id: 'a', title: 'A' });
    await manager.open('a');
    createWidgetUI({ manager, panels });
    expect(panel('a')).not.toBeNull();
  });

  it('passes new payloads to view.update', async () => {
    const update = vi.fn();
    const { manager } = setup({ renderers: { a: () => ({ update }) } });
    await manager.open('a', 1);
    await manager.open('a', 2);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]![0].payload).toBe(2);
  });

  it('supports lazy renderers and discards one that resolves after close', async () => {
    let resolve!: (v: { destroy: () => void }) => void;
    const destroy = vi.fn();
    const { manager } = setup({ renderers: { a: () => new Promise((r) => (resolve = r)) } });
    await manager.open('a');
    expect(panel('a')!.querySelector('.mwm-content')!.getAttribute('aria-busy')).toBe('true');
    await manager.close('a');
    resolve({ destroy });
    await Promise.resolve();
    expect(destroy).toHaveBeenCalled();
  });

  it('shows a message when a renderer fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { manager } = setup({ renderers: { a: () => Promise.reject(new Error('x')) } });
    await manager.open('a');
    await vi.waitFor(() => expect(panel('a')!.querySelector('[role="alert"]')).not.toBeNull());
  });
});

describe('minimize and restore', () => {
  it('keeps DOM and input state when keepAlive', async () => {
    const render = vi.fn((api: { body: HTMLElement }) => void api.body.append(document.createElement('input')));
    const { manager } = setup({ renderers: { a: render } });
    await manager.open('a');
    panel('a')!.querySelector('input')!.value = 'typed';
    await manager.minimize('a');
    expect(panel('a')!.hidden).toBe(true);
    await manager.restore('a');
    expect(panel('a')!.hidden).toBe(false);
    expect(panel('a')!.querySelector('input')!.value).toBe('typed');
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('remounts when keepAlive is false', async () => {
    const destroy = vi.fn();
    const render = vi.fn(() => ({ destroy }));
    const { manager } = setup({ renderers: { a: render } }, [{ id: 'a', title: 'A', behavior: { keepAlive: false } }]);
    await manager.open('a');
    await manager.minimize('a');
    expect(panel('a')).toBeNull();
    expect(destroy).toHaveBeenCalledTimes(1);
    await manager.restore('a');
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe('menu and dock', () => {
  it('lists menu widgets and reflects state and active item', async () => {
    const { manager } = setup({}, [
      { id: 'b', title: 'Beta', order: 2 },
      { id: 'a', title: 'Alpha', order: 1 },
      { id: 'h', title: 'Hidden', showInMenu: false },
    ]);
    expect([...menu.querySelectorAll('button')].map((b) => b.dataset.mwmId)).toEqual(['a', 'b']);
    click(menuItem('a'));
    expect(manager.getState('a')).toBe('open');
    expect(menuItem('a')!.getAttribute('aria-current')).toBe('true');
    await manager.open('b');
    expect(menuItem('a')!.hasAttribute('aria-current')).toBe(false);
    expect(menuItem('a')!.dataset.state).toBe('minimized');
    expect(menuItem('b')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('tracks registration and unregistration', async () => {
    const { manager } = setup();
    manager.register({ id: 'c', title: 'Gamma' });
    expect(menuItem('c')).not.toBeNull();
    await manager.unregister('c');
    expect(menuItem('c')).toBeNull();
  });

  it('shows minimized widgets in the dock and restores them', async () => {
    const { manager } = setup({}, [{ id: 'a', title: 'A' }, { id: 'n', title: 'N', showInDock: false }], 'multiple');
    expect(dock.hidden).toBe(true);
    await manager.open('a');
    await manager.open('n');
    await manager.minimize('a');
    await manager.minimize('n');
    expect(dock.hidden).toBe(false);
    expect(dockItem('n')).toBeNull();
    click(dockItem('a'));
    expect(manager.getState('a')).toBe('open');
    expect(dockItem('a')).toBeNull();
    expect(dock.hidden).toBe(true);
  });
});

describe('keyboard and focus', () => {
  it('is a single tab stop with arrow-key navigation', () => {
    setup();
    expect([menuItem('a')!.tabIndex, menuItem('b')!.tabIndex]).toEqual([0, -1]);
    menuItem('a')!.focus();
    press(menuItem('a')!, 'ArrowDown');
    expect(document.activeElement).toBe(menuItem('b'));
    expect([menuItem('a')!.tabIndex, menuItem('b')!.tabIndex]).toEqual([-1, 0]);
    press(menuItem('b')!, 'ArrowDown');
    expect(document.activeElement).toBe(menuItem('a'));
    press(menuItem('a')!, 'End');
    expect(document.activeElement).toBe(menuItem('b'));
  });

  it('focuses the panel from the menu and returns focus on Escape', () => {
    const { manager } = setup();
    click(menuItem('a'));
    expect(document.activeElement).toBe(panel('a'));
    press(panel('a')!, 'Escape');
    expect(manager.getState('a')).toBe('minimized');
    expect(document.activeElement).toBe(menuItem('a'));
  });

  it('does not steal focus for programmatic opens', async () => {
    const input = document.body.appendChild(document.createElement('input'));
    const { manager } = setup();
    input.focus();
    await manager.open('a');
    expect(document.activeElement).toBe(input);
  });

  it('activates a panel on pointer interaction', async () => {
    const { manager } = setup({}, undefined, 'multiple');
    await manager.open('a');
    await manager.open('b');
    panel('a')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(manager.getSnapshot().activeWidgetId).toBe('a');
    expect(panel('a')!.dataset.active).toBe('true');
  });
});

describe('direction, safety and cleanup', () => {
  it.each(['rtl', 'ltr'] as const)('applies dir=%s to every container', (dir) => {
    setup({ dir, labels: { close: 'إغلاق' } });
    for (const el of [panels, menu, dock]) expect(el.getAttribute('dir')).toBe(dir);
  });

  it('renders titles as text, never as HTML', async () => {
    const title = '<img src=x onerror="window.pwned=1">';
    const { manager } = setup({}, [{ id: 'a', title }]);
    await manager.open('a');
    await manager.minimize('a');
    expect(document.querySelectorAll('img')).toHaveLength(0);
    expect(menuItem('a')!.textContent).toContain(title);
    expect(dockItem('a')!.textContent).toContain(title);
    expect(panel('a')!.querySelector('.mwm-title')!.textContent).toBe(title);
  });

  it('removes DOM, listeners, subscriptions and attributes on destroy', async () => {
    const destroy = vi.fn();
    const { manager, ui } = setup({ dir: 'rtl', renderers: { a: () => ({ destroy }) } });
    await manager.open('a');
    const openSpy = vi.spyOn(manager, 'open');
    const staleButton = menuItem('b')!;
    ui.destroy();
    ui.destroy();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(panels.children).toHaveLength(0);
    expect(menu.children).toHaveLength(0);
    expect(menu.hasAttribute('role')).toBe(false);
    expect(menu.hasAttribute('dir')).toBe(false);
    expect(panels.classList.contains('mwm-panels')).toBe(false);
    menu.append(staleButton);
    click(staleButton);
    expect(openSpy).not.toHaveBeenCalled();
    await manager.open('b');
    expect(panels.children).toHaveLength(0);
    expect(manager.getState('b')).toBe('open'); // manager is still alive
  });

  it('clears the UI when the manager is destroyed', async () => {
    const { manager } = setup();
    await manager.open('a');
    await manager.destroy();
    expect(panels.children).toHaveLength(0);
    expect(menu.children).toHaveLength(0);
  });

  it('allows a custom shell and icon', async () => {
    const { manager } = setup({
      renderIcon: () => document.createElement('svg-icon'),
      createShell: () => {
        const element = document.createElement('article');
        element.innerHTML = '<div></div><div></div><div></div><button data-mwm-action="close">x</button>';
        const [tabs, body, footer] = element.children as unknown as HTMLElement[];
        return { element, tabs: tabs!, body: body!, footer: footer! };
      },
    });
    await manager.open('a');
    expect(panels.querySelector('article')).not.toBeNull();
    expect(menu.querySelector('svg-icon')).not.toBeNull();
    click(panels.querySelector('[data-mwm-action="close"]'));
    expect(manager.getState('a')).toBe('closed');
  });
});
