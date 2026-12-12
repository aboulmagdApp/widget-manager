// @vitest-environment jsdom
import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { WidgetDefinition } from '@m.magd/widget-manager-core';
import { WidgetDock, WidgetHost, WidgetMenu, WidgetProvider } from '@m.magd/widget-manager-react';
import type { WidgetProviderProps } from '@m.magd/widget-manager-react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useWidgetContext } from '../src/hooks/index.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const mounts = vi.fn();
function Field() {
  useState(mounts);
  return <input aria-label="field" />;
}
const components = { a: Field };

it('does not carry a resized width to a replacement manager with matching widget and session IDs', async () => {
  const first = createWidgetManager();
  const second = createWidgetManager();
  for (const manager of [first, second]) {
    manager.register({ id: 'a', title: 'Alpha', layout: { resizable: true, width: 420 } });
    await manager.open('a');
  }
  expect(first.getWidget('a')?.sessionId).toBe(second.getWidget('a')?.sessionId);
  const app = (manager: typeof first) => (
    <WidgetProvider manager={manager}><WidgetHost components={components} /></WidgetProvider>
  );
  const view = render(app(first));
  const width = () => view.container.querySelector<HTMLElement>('[data-mwm-widget="a"]')?.style.width;
  fireEvent.keyDown(view.getByRole('separator'), { key: 'ArrowRight' });
  expect(width()).toBe('436px');
  await pointer(view.getByRole('separator'), 'pointerdown', 500);
  view.rerender(app(second));
  expect(width()).toBe('420px');
  await pointer(view.getByRole('separator'), 'pointermove', 560);
  expect(width()).toBe('420px');
  await act(() => second.close('a'));
  await act(() => second.open('a'));
  expect(width()).toBe('420px');
});

it.each(['close', 'unregister'] as const)('drops the saved React width on %s', async (action) => {
  const manager = createWidgetManager();
  manager.register({ id: 'a', title: 'Alpha', layout: { resizable: true, width: 420 } });
  await manager.open('a');
  let widths!: ReturnType<typeof useWidgetContext>['widths'];
  function ObserveWidths() {
    widths = useWidgetContext().widths;
    return null;
  }
  const view = render(
    <WidgetProvider manager={manager}>
      <ObserveWidths />
      <WidgetHost components={components} />
    </WidgetProvider>,
  );
  fireEvent.keyDown(view.getByRole('separator'), { key: 'ArrowRight' });
  expect(widths.get('a')?.width).toBe(436);

  await act(() => manager[action]('a'));
  expect(widths.size).toBe(0);
});

function setup(definitions: WidgetDefinition[], props: Partial<WidgetProviderProps> = {}) {
  const manager = createWidgetManager();
  definitions.forEach((d) => manager.register(d));
  render(
    <StrictMode>
      <WidgetProvider manager={manager} {...props}>
        <WidgetMenu />
        <WidgetHost components={components} />
        <WidgetDock />
      </WidgetProvider>
    </StrictMode>,
  );
  return manager;
}

const find = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const panel = (id: string) => find(`[data-mwm-widget="${id}"]`);
const menuItem = (id: string) => find<HTMLButtonElement>(`.mwm-menu-item[data-mwm-id="${id}"]`);
const dockItem = (id: string) => find<HTMLButtonElement>(`.mwm-dock-item[data-mwm-id="${id}"]`);
const handle = (id: string) => panel(id).querySelector<HTMLElement>('[role="separator"]')!;
const run = (fn: () => unknown) => act(async () => void (await fn()));
const click = (el: Element) => run(() => fireEvent.click(el));
const press = (el: Element, key: string) => run(() => fireEvent.keyDown(el, { key }));
const pointer = (el: Element, type: string, clientX: number) =>
  run(() => fireEvent(el, new MouseEvent(type, { clientX, button: 0, bubbles: true })));

describe('dynamic metadata', () => {
  it('updates menu, dock and header in place, keeping content and focus', async () => {
    mounts.mockClear();
    const manager = setup([{ id: 'a', title: 'Alpha', badge: 2, tooltip: 'First' }]);
    expect(menuItem('a').querySelector('.mwm-badge')!.textContent).toBe('2');
    expect(menuItem('a').title).toBe('First');

    await run(() => manager.open('a'));
    const input = find<HTMLInputElement>('input');
    input.value = 'typed';
    await run(() => input.focus());
    const button = menuItem('a');
    const element = panel('a');
    const mounted = mounts.mock.calls.length;

    await run(() => manager.updateWidget('a', { title: 'Renamed', icon: '/x.png', badge: '9+', tooltip: undefined }));

    expect(menuItem('a')).toBe(button);
    expect(button.textContent).toBe('Renamed9+');
    expect(button.querySelector('img')!.getAttribute('src')).toBe('/x.png');
    expect(button.hasAttribute('title')).toBe(false);
    expect(panel('a')).toBe(element);
    expect(element.querySelector('.mwm-title')!.textContent).toBe('Renamed');
    expect(find('input')).toBe(input);
    expect(input.value).toBe('typed');
    expect(document.activeElement).toBe(input);
    expect(mounts.mock.calls.length).toBe(mounted);

    await run(() => manager.minimize('a'));
    await run(() => manager.updateWidget('a', { title: 'Docked', badge: 1 }));
    expect(dockItem('a').textContent).toBe('Docked1');
  });

  it('shows disabled controls that do nothing but stay focusable', async () => {
    const manager = setup([{ id: 'a', title: 'Alpha' }, { id: 'b', title: 'Beta', disabled: true }]);
    expect(menuItem('b').getAttribute('aria-disabled')).toBe('true');
    expect(menuItem('b').disabled).toBe(false);
    await click(menuItem('b'));
    expect(manager.getState('b')).toBe('closed');

    await run(() => manager.open('a'));
    await run(() => manager.updateWidget('a', { disabled: true }));
    expect(menuItem('a').hasAttribute('aria-disabled')).toBe(false);
    await run(() => manager.minimize('a'));
    expect(dockItem('a').getAttribute('aria-disabled')).toBe('true');
    await click(dockItem('a'));
    expect(manager.getState('a')).toBe('minimized');

    await run(() => manager.updateWidget('a', { disabled: false }));
    await click(dockItem('a'));
    expect(manager.getState('a')).toBe('open');
  });

  it('hides and shows menu items, keeping focus in the toolbar', async () => {
    const manager = setup([{ id: 'a', title: 'Alpha' }, { id: 'b', title: 'Beta' }]);
    await run(() => menuItem('a').focus());
    await run(() => manager.updateWidget('a', { showInMenu: false }));
    expect(menuItem('a')).toBeNull();
    expect(document.activeElement).toBe(menuItem('b'));

    await run(() => manager.updateWidget('a', { showInMenu: true }));
    expect(menuItem('a')).not.toBeNull();
    expect(document.activeElement).toBe(menuItem('b'));
  });
});

describe('resizable panels', () => {
  const resizable: WidgetDefinition = {
    id: 'a',
    title: 'Alpha',
    layout: { width: 420, minWidth: 320, maxWidth: 800, resizable: true },
  };

  it('is opt-in', async () => {
    const manager = setup([{ id: 'a', title: 'Alpha', layout: { width: 420 } }]);
    await run(() => manager.open('a'));
    expect(handle('a')).toBeNull();
    expect(panel('a').style.width).toBe('420px');
    expect(panel('a').style.boxSizing).toBe('');
    expect(panel('a').hasAttribute('data-resizable')).toBe(false);
  });

  it.each([
    ['ltr', 'ArrowRight', 'ArrowLeft'],
    ['rtl', 'ArrowLeft', 'ArrowRight'],
  ] as const)('resizes by keyboard in %s, within the limits', async (dir, grow, shrink) => {
    const manager = setup([resizable], { dir, labels: { resize: 'Width' } });
    await run(() => manager.open('a'));
    const separator = handle('a');
    expect(separator.getAttribute('aria-label')).toBe('Width');
    expect(separator.tabIndex).toBe(0);
    expect(separator.getAttribute('aria-valuenow')).toBe('420');
    expect(separator.getAttribute('aria-valuemin')).toBe('320');
    expect(separator.getAttribute('aria-valuemax')).toBe('800');

    await press(separator, grow);
    expect(panel('a').style.width).toBe('436px');
    await press(separator, shrink);
    await press(separator, shrink);
    expect(panel('a').style.width).toBe('404px');
    await press(separator, 'Home');
    await press(separator, shrink);
    expect(panel('a').style.width).toBe('320px');
    await press(separator, 'End');
    await press(separator, grow);
    expect(panel('a').style.width).toBe('800px');
    expect(separator.getAttribute('aria-valuenow')).toBe('800');
  });

  it.each([
    ['ltr', 1],
    ['rtl', -1],
  ] as const)('resizes by pointer in %s', async (dir, sign) => {
    const manager = setup([resizable], { dir });
    await run(() => manager.open('a'));
    const separator = handle('a');
    await pointer(separator, 'pointerdown', 500);
    await pointer(separator, 'pointermove', 500 + 60 * sign);
    expect(panel('a').style.width).toBe('480px');
    await pointer(separator, 'pointermove', 500 - 900 * sign);
    expect(panel('a').style.width).toBe('320px');
    await pointer(separator, 'pointerup', 0);
    await pointer(separator, 'pointermove', 500 + 60 * sign);
    expect(panel('a').style.width).toBe('320px');
  });

  it('never exceeds the available space', async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(500);
    const manager = setup([resizable]);
    await run(() => manager.open('a'));
    await press(handle('a'), 'End');
    expect(panel('a').style.width).toBe('500px');
    expect(handle('a').getAttribute('aria-valuemax')).toBe('500');
  });

  it.each([true, false])('keeps the width across minimize and restore (keepAlive %s), not across sessions', async (keepAlive) => {
    const manager = setup([{ ...resizable, behavior: { keepAlive } }]);
    await run(() => manager.open('a'));
    await press(handle('a'), 'ArrowRight');
    await run(() => manager.minimize('a'));
    await run(() => manager.restore('a'));
    expect(panel('a').style.width).toBe('436px');

    await run(() => manager.close('a'));
    await run(() => manager.open('a'));
    expect(panel('a').style.width).toBe('420px');
  });
});

describe('policy conflict feedback', () => {
  const definitions: WidgetDefinition[] = [
    { id: 'locked', title: 'Locked', behavior: { minimizable: false } },
    { id: 'other', title: 'Other' },
  ];

  it('reports each rejected menu and dock click once, changing nothing', async () => {
    const onPolicyConflict = vi.fn();
    const manager = setup(definitions, { onPolicyConflict });
    await run(() => manager.open('other'));
    await run(() => manager.minimize('other'));
    await run(() => manager.open('locked'));
    const before = manager.getSnapshot();

    await click(menuItem('other'));
    expect(onPolicyConflict.mock.calls).toEqual([[{ widgetId: 'other', blockingWidgetId: 'locked' }]]);
    await click(dockItem('other'));
    expect(onPolicyConflict).toHaveBeenCalledTimes(2);
    expect(manager.getSnapshot()).toBe(before);

    await expect(manager.open('other')).rejects.toMatchObject({ code: 'POLICY_CONFLICT' });
    expect(onPolicyConflict).toHaveBeenCalledTimes(2);
  });

  it('is silent without a callback, and survives a throwing one', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const manager = setup(definitions);
    await run(() => manager.open('locked'));
    await click(menuItem('other'));
    expect(error).not.toHaveBeenCalled();
    cleanup();

    const second = setup(definitions, {
      onPolicyConflict: () => {
        throw new Error('token=FAKE');
      },
    });
    await run(() => second.open('locked'));
    await click(menuItem('other'));
    expect(error).toHaveBeenCalledWith('[widget-react] onPolicyConflict failed (Error)');
  });
});

describe('unmounting while a close is still running', () => {
  it('still releases the other widgets of a provider-owned manager', async () => {
    const released = vi.fn();
    let finish!: () => void;
    const manager = createWidgetManager({ policy: 'multiple' });
    manager.register({ id: 'slow', title: 'S', onClose: () => new Promise<void>((resolve) => (finish = resolve)) });
    manager.register({ id: 'b', title: 'B', onOpen: (e) => e.addCleanup(released) });
    const view = render(<WidgetProvider createManager={() => manager} />);
    await run(() => manager.open('slow'));
    await run(() => manager.open('b'));
    const closing = manager.close('slow');

    await run(() => view.unmount());

    expect(released).toHaveBeenCalledTimes(1);
    expect(manager.getWidgets()).toEqual([]);
    finish();
    await closing;
  });
});
