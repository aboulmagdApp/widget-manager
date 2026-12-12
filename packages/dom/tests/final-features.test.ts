// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { WidgetDefinition } from '@m.magd/widget-manager-core';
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
  definitions: WidgetDefinition[],
  extra: Partial<WidgetUIOptions<Record<string, unknown>, unknown>> = {},
) {
  const manager = createWidgetManager();
  definitions.forEach((d) => manager.register(d));
  const ui = createWidgetUI({ manager, panels, menu, dock, ...extra });
  return { manager, ui };
}

const panel = (id: string) => panels.querySelector<HTMLElement>(`[data-mwm-widget="${id}"]`)!;
const menuItem = (id: string) => menu.querySelector<HTMLButtonElement>(`[data-mwm-id="${id}"]`)!;
const dockItem = (id: string) => dock.querySelector<HTMLButtonElement>(`[data-mwm-id="${id}"]`)!;
const handle = (id: string) => panel(id).querySelector<HTMLElement>('[role="separator"]')!;
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
const pointer = (el: Element, type: string, clientX: number) =>
  el.dispatchEvent(new MouseEvent(type, { clientX, button: 0, bubbles: true }));

describe('dynamic metadata', () => {
  it('updates menu, dock and header in place, keeping content and focus', async () => {
    const renderer = vi.fn(({ body }: { body: HTMLElement }) => void body.append(document.createElement('input')));
    const { manager } = setup([{ id: 'a', title: 'Alpha', badge: 2, tooltip: 'First' }, { id: 'b', title: 'Beta' }], {
      renderers: { a: renderer },
    });
    expect(menuItem('a').querySelector('.mwm-badge')!.textContent).toBe('2');
    expect(menuItem('a').title).toBe('First');

    await manager.open('a');
    const input = panel('a').querySelector('input')!;
    input.value = 'typed';
    input.focus();
    const button = menuItem('a');
    const element = panel('a');

    manager.updateWidget('a', { title: 'Renamed', icon: '/x.png', badge: '9+', tooltip: undefined });

    expect(menuItem('a')).toBe(button);
    expect(button.textContent).toBe('Renamed9+');
    expect(button.querySelector('img')!.getAttribute('src')).toBe('/x.png');
    expect(button.hasAttribute('title')).toBe(false);
    expect(panel('a')).toBe(element);
    expect(element.querySelector('.mwm-title')!.textContent).toBe('Renamed');
    expect(element.querySelector('.mwm-header img')).not.toBeNull();
    expect(input.value).toBe('typed');
    expect(document.activeElement).toBe(input);
    expect(renderer).toHaveBeenCalledTimes(1);

    button.focus();
    manager.updateWidget('a', { badge: undefined });
    expect(button.querySelector('.mwm-badge')).toBeNull();
    expect(document.activeElement).toBe(button);

    await manager.minimize('a');
    manager.updateWidget('a', { title: 'Docked', badge: 1 });
    expect(dockItem('a').textContent).toBe('Docked1');
  });

  it('shows disabled controls that do nothing but stay focusable', async () => {
    const { manager } = setup([{ id: 'a', title: 'Alpha' }, { id: 'b', title: 'Beta', disabled: true }]);
    expect(menuItem('b').getAttribute('aria-disabled')).toBe('true');
    expect(menuItem('b').disabled).toBe(false);
    menuItem('b').click();
    expect(manager.getState('b')).toBe('closed');

    await manager.open('a');
    manager.updateWidget('a', { disabled: true });
    expect(menuItem('a').hasAttribute('aria-disabled')).toBe(false);
    await manager.minimize('a');
    expect(dockItem('a').getAttribute('aria-disabled')).toBe('true');
    dockItem('a').click();
    expect(manager.getState('a')).toBe('minimized');

    manager.updateWidget('a', { disabled: false });
    expect(dockItem('a').hasAttribute('aria-disabled')).toBe(false);
    dockItem('a').click();
    expect(manager.getState('a')).toBe('open');
  });

  it('hides and shows menu items, keeping focus in the toolbar', () => {
    const { manager } = setup([{ id: 'a', title: 'Alpha' }, { id: 'b', title: 'Beta' }]);
    menuItem('a').focus();
    manager.updateWidget('a', { showInMenu: false });
    expect(menuItem('a')).toBeNull();
    expect(document.activeElement).toBe(menuItem('b'));
    expect(menuItem('b').tabIndex).toBe(0);

    manager.updateWidget('a', { showInMenu: true });
    expect([...menu.children].map((c) => (c as HTMLElement).dataset.mwmId)).toEqual(['a', 'b']);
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
    const { manager } = setup([{ id: 'a', title: 'Alpha', layout: { width: 420 } }]);
    await manager.open('a');
    expect(handle('a')).toBeNull();
    expect(panel('a').style.width).toBe('420px');
    expect(panel('a').style.boxSizing).toBe('');
  });

  it.each([
    ['ltr', 'ArrowRight', 'ArrowLeft'],
    ['rtl', 'ArrowLeft', 'ArrowRight'],
  ] as const)('resizes by keyboard in %s, within the limits', async (dir, grow, shrink) => {
    const { manager } = setup([resizable], { dir, labels: { resize: 'Width' } });
    await manager.open('a');
    const separator = handle('a');
    expect(separator.getAttribute('aria-label')).toBe('Width');
    expect(separator.tabIndex).toBe(0);
    expect(separator.getAttribute('aria-valuenow')).toBe('420');
    expect(separator.getAttribute('aria-valuemin')).toBe('320');
    expect(separator.getAttribute('aria-valuemax')).toBe('800');

    press(separator, grow);
    expect(panel('a').style.width).toBe('436px');
    press(separator, shrink);
    press(separator, shrink);
    expect(panel('a').style.width).toBe('404px');
    press(separator, 'Home');
    press(separator, shrink);
    expect(panel('a').style.width).toBe('320px');
    press(separator, 'End');
    press(separator, grow);
    expect(panel('a').style.width).toBe('800px');
    expect(separator.getAttribute('aria-valuenow')).toBe('800');
    expect(manager.getState('a')).toBe('open');
  });

  it.each([
    ['ltr', 1],
    ['rtl', -1],
  ] as const)('resizes by pointer in %s', async (dir, sign) => {
    const { manager } = setup([resizable], { dir });
    await manager.open('a');
    const separator = handle('a');
    pointer(separator, 'pointerdown', 500);
    pointer(separator, 'pointermove', 500 + 60 * sign);
    expect(panel('a').style.width).toBe('480px');
    pointer(separator, 'pointermove', 500 - 900 * sign);
    expect(panel('a').style.width).toBe('320px');
    pointer(separator, 'pointerup', 0);
    pointer(separator, 'pointermove', 500 + 60 * sign);
    expect(panel('a').style.width).toBe('320px');
  });

  it('never exceeds the available space', async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(500);
    const { manager } = setup([resizable]);
    await manager.open('a');
    press(handle('a'), 'End');
    expect(panel('a').style.width).toBe('500px');
    expect(handle('a').getAttribute('aria-valuemax')).toBe('500');
  });

  it.each(['close', 'unregister', 'dispose'] as const)('releases saved resize records on %s', async (action) => {
    const { manager, ui } = setup([resizable]);
    await manager.open('a');
    const set = vi.spyOn(Map.prototype, 'set');
    press(handle('a'), 'ArrowRight');
    const index = set.mock.calls.findIndex(([id, value]) =>
      id === 'a' && value?.width === 436 && value.sessionId === manager.getWidget('a')?.sessionId,
    );
    const widths = set.mock.contexts[index] as Map<string, unknown>;
    set.mockRestore();
    expect(widths?.has('a')).toBe(true);

    if (action === 'dispose') ui.destroy();
    else await manager[action]('a');
    expect(widths.size).toBe(0);
  });

  it.each([true, false])('keeps the width across minimize and restore (keepAlive %s), not across sessions', async (keepAlive) => {
    const { manager } = setup([{ ...resizable, behavior: { keepAlive } }]);
    await manager.open('a');
    press(handle('a'), 'ArrowRight');
    await manager.minimize('a');
    await manager.restore('a');
    expect(panel('a').style.width).toBe('436px');

    await manager.close('a');
    await manager.open('a');
    expect(panel('a').style.width).toBe('420px');
  });
});

describe('policy conflict feedback', () => {
  const definitions: WidgetDefinition[] = [
    { id: 'locked', title: 'Locked', behavior: { minimizable: false } },
    { id: 'other', title: 'Other' },
  ];
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('reports each rejected menu and dock click once, changing nothing', async () => {
    const onPolicyConflict = vi.fn();
    const { manager } = setup(definitions, { onPolicyConflict });
    await manager.open('other');
    await manager.minimize('other');
    await manager.open('locked');
    const before = manager.getSnapshot();

    menuItem('other').click();
    await settle();
    expect(onPolicyConflict.mock.calls).toEqual([[{ widgetId: 'other', blockingWidgetId: 'locked' }]]);
    dockItem('other').click();
    await settle();
    expect(onPolicyConflict).toHaveBeenCalledTimes(2);
    expect(manager.getSnapshot()).toBe(before);

    await expect(manager.open('other')).rejects.toMatchObject({ code: 'POLICY_CONFLICT' });
    expect(onPolicyConflict).toHaveBeenCalledTimes(2);
  });

  it('is silent without a callback, and a throwing callback reaches onError', async () => {
    const onError = vi.fn();
    const first = setup(definitions, { onError });
    await first.manager.open('locked');
    menuItem('other').click();
    await settle();
    expect(onError).not.toHaveBeenCalled();
    first.ui.destroy();

    const { manager } = setup(definitions, {
      onError,
      onPolicyConflict: () => {
        throw new Error('toast failed');
      },
    });
    await manager.open('locked');
    menuItem('other').click();
    await settle();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ hook: 'policyConflict', widgetId: 'other' }));
  });
});
