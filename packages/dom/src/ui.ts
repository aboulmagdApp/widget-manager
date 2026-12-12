import type { WidgetError, WidgetEventMap, WidgetManager, WidgetSnapshot } from '@m.magd/widget-manager-core';
import { addResizeHandle } from './resize.js';
import { createDefaultShell, defaultIcon, defaultLabels } from './shell.js';
import type { ShellOptions, WidgetLabels, WidgetShellElements } from './shell.js';

export interface WidgetRenderApi<Payload = unknown, Context = unknown> {
  widget: WidgetSnapshot<Payload>;
  manager: WidgetManager<Record<string, unknown>, Context>;
  context: Context;
  tabs: HTMLElement;
  body: HTMLElement;
  footer: HTMLElement;
  /** Aborted when this content is unmounted. Pass it to `addEventListener`. */
  signal: AbortSignal;
}

export interface WidgetView<Payload = unknown> {
  /** Called when the payload changes. */
  update?: (widget: WidgetSnapshot<Payload>) => void;
  destroy?: () => void;
}

// `any` lets renderers declare their own payload and context types.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type WidgetRenderer<Payload = any, Context = any> = (
  api: WidgetRenderApi<Payload, Context>,
) => void | WidgetView<Payload> | Promise<void | WidgetView<Payload>>;
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface WidgetUIOptions<Payloads extends object, Context> {
  manager: WidgetManager<Payloads, Context>;
  /** Where widget panels are mounted. */
  panels: HTMLElement;
  /** Toolbar container; omit to render no toolbar. */
  menu?: HTMLElement;
  /** Container for minimized widgets; omit to render no dock. */
  dock?: HTMLElement;
  /** Content renderer per widget id. For lazy loading, `await import(...)` inside. */
  renderers?: Record<string, WidgetRenderer>;
  dir?: 'rtl' | 'ltr';
  menuOrientation?: 'vertical' | 'horizontal';
  labels?: Partial<WidgetLabels>;
  /** Must return a new node on each call. */
  renderIcon?: (widget: WidgetSnapshot) => Node;
  createShell?: (widget: WidgetSnapshot, options: ShellOptions) => WidgetShellElements;
  /** A menu or dock click was refused because `blockingWidgetId` cannot be minimized. */
  onPolicyConflict?: (conflict: { widgetId: string; blockingWidgetId: string }) => void;
  /**
   * Failures of your callbacks; `hook` is `render`, `update`, `destroy` or
   * `policyConflict`. The default logs the error type only.
   */
  onError?: (details: WidgetEventMap['error']) => void;
}

export interface WidgetUI {
  /** Moves keyboard focus to an open widget's panel. */
  focus(widgetId: string): void;
  /** Unmounts everything and removes listeners. Does not destroy the manager. */
  destroy(): void;
}

const typeName = (error: unknown) => (error instanceof Error ? error.constructor.name : typeof error);

interface Mounted {
  sessionId: number;
  shell: WidgetShellElements;
  controller: AbortController;
  view: WidgetView | undefined;
  payload: unknown;
}

export function createWidgetUI<Payloads extends object, Context>(
  options: WidgetUIOptions<Payloads, Context>,
): WidgetUI {
  const { panels, menu, dock, renderers = {} } = options;
  const manager = options.manager as unknown as WidgetManager<Record<string, unknown>, Context>;
  const doc = panels.ownerDocument;
  const labels = { ...defaultLabels, ...options.labels };
  const renderIcon = options.renderIcon ?? ((w: WidgetSnapshot) => defaultIcon(doc, w));
  const createShell = options.createShell ?? createDefaultShell;
  const orientation = options.menuOrientation ?? 'vertical';

  const report = (widgetId: string, hook: string, error: unknown) => {
    try {
      if (options.onError) options.onError({ widgetId, hook, error });
      else console.error(`[widget-dom] ${hook} failed for "${widgetId}" (${typeName(error)}). Provide onError to inspect it.`);
    } catch (failure) {
      console.error(`[widget-dom] onError failed (${typeName(failure)})`);
    }
  };

  /** Runs application code so that neither a throw nor a rejection escapes the adapter. */
  const guard = (widgetId: string, hook: string, call: () => unknown) => {
    try {
      const result = call() as PromiseLike<unknown> | undefined;
      if (typeof result?.then === 'function') {
        result.then(undefined, (error: unknown) => report(widgetId, hook, error));
      }
    } catch (error) {
      report(widgetId, hook, error);
    }
  };

  const mounted = new Map<string, Mounted>();
  const menuButtons = new Map<string, HTMLButtonElement>();
  const dockButtons = new Map<string, HTMLButtonElement>();
  /** Widths chosen by the user, kept for the session even if the panel is unmounted. */
  const widths = new Map<string, { sessionId: number; width: number }>();
  const listeners = new AbortController();
  const { signal } = listeners;
  const restoreAttributes: Array<() => void> = [];

  const decorate = (el: HTMLElement | undefined, className: string, attrs: Record<string, string>) => {
    if (!el) return;
    const hadClass = el.classList.contains(className);
    el.classList.add(className);
    const previous = Object.keys(attrs).map((name) => [name, el.getAttribute(name)] as const);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    restoreAttributes.push(() => {
      if (!hadClass) el.classList.remove(className);
      for (const [name, value] of previous) {
        if (value === null) el.removeAttribute(name);
        else el.setAttribute(name, value);
      }
    });
  };
  const dir: Record<string, string> = options.dir ? { dir: options.dir } : {};
  decorate(panels, 'mwm-panels', dir);
  decorate(menu, 'mwm-menu', {
    ...dir,
    role: 'toolbar',
    'aria-label': labels.menu,
    'aria-orientation': orientation,
  });
  decorate(dock, 'mwm-dock', { ...dir, role: 'group', 'aria-label': labels.dock });
  if (dock) {
    const hidden = dock.getAttribute('hidden');
    restoreAttributes.push(() => {
      if (hidden === null) dock.removeAttribute('hidden');
      else dock.setAttribute('hidden', hidden);
    });
  }

  /** Errors reach the app through the manager's `onError`; avoid unhandled rejections here. */
  const run = (operation: Promise<unknown>) => void operation.catch(() => {});

  function focus(widgetId: string): void {
    const element = mounted.get(widgetId)?.shell.element;
    if (element && !element.hidden) element.focus();
  }

  function unmount(id: string): void {
    const item = mounted.get(id);
    if (!item) return;
    mounted.delete(id);
    item.controller.abort();
    guard(id, 'destroy', () => item.view?.destroy?.());
    item.shell.element.remove();
  }

  function mount(widget: WidgetSnapshot): void {
    const shell = createShell(widget, { document: doc, labels, renderIcon });
    const { element, body } = shell;
    element.dataset.mwmWidget = widget.id;
    element.tabIndex = -1;
    if (widget.layout.position) element.dataset.position = widget.layout.position;
    const css = (v: number | string) => (typeof v === 'number' ? `${v}px` : v);
    if (widget.layout.width !== undefined) element.style.width = css(widget.layout.width);
    if (widget.layout.height !== undefined) element.style.height = css(widget.layout.height);

    const controller = new AbortController();
    const item: Mounted = {
      sessionId: widget.sessionId,
      shell,
      controller,
      view: undefined,
      payload: widget.payload,
    };
    mounted.set(widget.id, item);
    panels.append(element);
    if (widget.layout.resizable) {
      const saved = widths.get(widget.id);
      addResizeHandle(
        element,
        widget.layout,
        labels.resize,
        saved?.sessionId === widget.sessionId ? saved.width : undefined,
        (width) => widths.set(widget.id, { sessionId: widget.sessionId, width }),
        controller.signal,
      );
    }

    const renderer = renderers[widget.id];
    if (!renderer) return;

    const fail = (error: unknown) => {
      const cancelled = controller.signal.aborted;
      if (cancelled && (error as { name?: unknown } | null)?.name === 'AbortError') return;
      report(widget.id, 'render', error);
      if (cancelled) return;
      body.removeAttribute('aria-busy');
      const message = doc.createElement('p');
      message.setAttribute('role', 'alert');
      message.textContent = labels.loadError;
      body.replaceChildren(message);
    };
    try {
      const result = renderer({
        widget,
        manager,
        context: manager.context,
        tabs: shell.tabs,
        body,
        footer: shell.footer,
        signal: controller.signal,
      });
      if (result && 'then' in result) {
        body.setAttribute('aria-busy', 'true');
        result.then((view) => {
          if (controller.signal.aborted) {
            guard(widget.id, 'destroy', () => view?.destroy?.());
            return;
          }
          body.removeAttribute('aria-busy');
          item.view = view || undefined;
          const latest = manager.getWidget(widget.id);
          if (latest && !Object.is(latest.payload, widget.payload)) {
            guard(widget.id, 'update', () => item.view?.update?.(latest));
          }
        }, fail);
      } else {
        item.view = result || undefined;
      }
    } catch (error) {
      fail(error);
    }
  }

  /** Returns the id of a widget whose panel was hidden while it had focus. */
  function syncPanels(widgets: readonly WidgetSnapshot[]): string | undefined {
    let lostFocus: string | undefined;
    const noteFocus = (id: string) => {
      if (mounted.get(id)?.shell.element.contains(doc.activeElement)) lostFocus = id;
    };
    const byId = new Map(widgets.map((w) => [w.id, w]));

    for (const [id, item] of [...mounted]) {
      const w = byId.get(id);
      const keep =
        w &&
        w.sessionId === item.sessionId &&
        (w.state === 'open' || (w.state === 'minimized' && w.behavior.keepAlive));
      if (!keep) {
        noteFocus(id);
        unmount(id);
      }
    }

    for (const w of widgets) {
      if (w.state === 'open' && !mounted.has(w.id)) mount(w);
      const item = mounted.get(w.id);
      if (!item) continue;
      const { element } = item.shell;
      if (w.state !== 'open') noteFocus(w.id);
      element.hidden = w.state !== 'open';
      element.dataset.active = String(w.active);
      guard(w.id, 'update', () => item.shell.update?.(w));
      if (!Object.is(item.payload, w.payload)) {
        item.payload = w.payload;
        guard(w.id, 'update', () => item.view?.update?.(w));
      }
    }
    return lostFocus;
  }

  function syncButtons(
    container: HTMLElement,
    buttons: Map<string, HTMLButtonElement>,
    widgets: readonly WidgetSnapshot[],
    className: string,
  ): void {
    const wanted = new Set(widgets.map((w) => w.id));
    for (const [id, button] of buttons) {
      if (!wanted.has(id)) {
        button.remove();
        buttons.delete(id);
      }
    }
    widgets.forEach((w, index) => {
      let button = buttons.get(w.id);
      if (!button) {
        button = doc.createElement('button');
        button.type = 'button';
        button.className = className;
        button.dataset.mwmId = w.id;
        buttons.set(w.id, button);
      }
      // Only the children are replaced, so a focused button keeps focus.
      const content = JSON.stringify([w.title, w.icon, w.badge]);
      if (button.dataset.content !== content) {
        button.dataset.content = content;
        const label = doc.createElement('span');
        label.textContent = w.title;
        button.replaceChildren(renderIcon(w), label);
        if (w.badge !== undefined && w.badge !== '') {
          const badge = doc.createElement('span');
          badge.className = 'mwm-badge';
          badge.textContent = String(w.badge);
          button.append(badge);
        }
      }
      if (w.tooltip) button.title = w.tooltip;
      else button.removeAttribute('title');
      // Not the `disabled` attribute: that would drop keyboard focus.
      if (w.disabled && w.state !== 'open') button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
      button.dataset.state = w.state;
      // Move only when out of place, so a focused button keeps focus.
      if (container.children[index] !== button) {
        container.insertBefore(button, container.children[index] ?? null);
      }
    });
  }

  function syncMenu(widgets: readonly WidgetSnapshot[]): void {
    if (!menu) return;
    const items = widgets.filter((w) => w.showInMenu);
    syncButtons(menu, menuButtons, items, 'mwm-menu-item');
    for (const w of items) {
      const button = menuButtons.get(w.id)!;
      button.setAttribute('aria-pressed', String(w.state === 'open'));
      if (w.active) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    // Roving tabindex: the toolbar is a single tab stop.
    const all = [...menuButtons.values()];
    if (!all.some((b) => b.tabIndex === 0 && b.dataset.rove === 'true')) {
      setRove(menu.querySelector<HTMLButtonElement>('.mwm-menu-item'));
    }
    for (const b of all) if (b.dataset.rove !== 'true') b.tabIndex = -1;
  }

  function setRove(target: HTMLButtonElement | null): void {
    for (const b of menuButtons.values()) {
      b.dataset.rove = String(b === target);
      b.tabIndex = b === target ? 0 : -1;
    }
  }

  function syncDock(widgets: readonly WidgetSnapshot[]): void {
    if (!dock) return;
    const items = widgets.filter((w) => w.showInDock && w.state === 'minimized');
    syncButtons(dock, dockButtons, items, 'mwm-dock-item');
    dock.hidden = items.length === 0;
  }

  let syncing = false;
  let dirty = false;
  function sync(): void {
    dirty = true;
    if (syncing) return; // a renderer changed state; the outer loop picks it up
    syncing = true;
    try {
      while (dirty) {
        dirty = false;
        const { widgets } = manager.getSnapshot();
        for (const [id, saved] of widths) {
          const widget = manager.getWidget(id);
          if (!widget || widget.state === 'closed' || widget.sessionId !== saved.sessionId) widths.delete(id);
        }
        const focusedIn = (container: HTMLElement | undefined) =>
          container?.contains(doc.activeElement) ? (doc.activeElement as HTMLElement).dataset.mwmId : undefined;
        const dockHadFocus = focusedIn(dock);
        const menuHadFocus = focusedIn(menu);
        const lostFocus = syncPanels(widgets);
        syncMenu(widgets);
        syncDock(widgets);
        const id = lostFocus ?? (dockHadFocus && !dockButtons.has(dockHadFocus) ? dockHadFocus : undefined);
        if (id !== undefined) {
          const panel = mounted.get(id)?.shell.element;
          if (panel && !panel.hidden) panel.focus();
          else (menuButtons.get(id) ?? dockButtons.get(id))?.focus();
        } else if (menuHadFocus !== undefined && !menuButtons.has(menuHadFocus)) {
          menu?.querySelector<HTMLElement>('.mwm-menu-item[tabindex="0"]')?.focus();
        }
      }
    } finally {
      syncing = false;
    }
  }

  const closest = (event: Event, selector: string) =>
    (event.target as Element | null)?.closest<HTMLElement>(selector) ?? null;

  const openAndFocus = (id: string) => {
    void manager.open(id).catch((error: unknown) => {
      const { code, blockingWidgetId } = error as WidgetError;
      if (code !== 'POLICY_CONFLICT') return;
      guard(id, 'policyConflict', () =>
        options.onPolicyConflict?.({ widgetId: id, blockingWidgetId: blockingWidgetId! }),
      );
    });
    focus(id);
  };

  menu?.addEventListener(
    'click',
    (event) => {
      const button = closest(event, '.mwm-menu-item') as HTMLButtonElement | null;
      if (!button?.dataset.mwmId) return;
      setRove(button);
      openAndFocus(button.dataset.mwmId);
    },
    { signal },
  );

  menu?.addEventListener(
    'keydown',
    (event) => {
      const buttons = [...menu.querySelectorAll<HTMLButtonElement>('.mwm-menu-item')];
      const index = buttons.indexOf(doc.activeElement as HTMLButtonElement);
      if (index < 0) return;
      const rtl = (menu.closest('[dir]')?.getAttribute('dir') ?? doc.dir) === 'rtl';
      const [previous, next] =
        orientation === 'vertical'
          ? ['ArrowUp', 'ArrowDown']
          : rtl
            ? ['ArrowRight', 'ArrowLeft']
            : ['ArrowLeft', 'ArrowRight'];
      let target: number;
      if (event.key === next) target = (index + 1) % buttons.length;
      else if (event.key === previous) target = (index - 1 + buttons.length) % buttons.length;
      else if (event.key === 'Home') target = 0;
      else if (event.key === 'End') target = buttons.length - 1;
      else return;
      event.preventDefault();
      setRove(buttons[target]!);
      buttons[target]!.focus();
    },
    { signal },
  );

  dock?.addEventListener(
    'click',
    (event) => {
      const id = closest(event, '.mwm-dock-item')?.dataset.mwmId;
      if (id) openAndFocus(id);
    },
    { signal },
  );

  const panelId = (event: Event) => closest(event, '[data-mwm-widget]')?.dataset.mwmWidget;

  panels.addEventListener(
    'click',
    (event) => {
      const id = panelId(event);
      if (!id) return;
      const action = closest(event, '[data-mwm-action]')?.dataset.mwmAction;
      if (action === 'close') run(manager.close(id));
      else if (action === 'minimize') run(manager.minimize(id));
    },
    { signal },
  );

  // Interacting with a panel makes it the active widget.
  for (const type of ['pointerdown', 'focusin'] as const) {
    panels.addEventListener(
      type,
      (event) => {
        const id = panelId(event);
        if (id && !closest(event, '[data-mwm-action]') && manager.getState(id) === 'open') {
          run(manager.activate(id));
        }
      },
      { signal },
    );
  }

  panels.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const id = panelId(event);
      if (id) run(manager.minimize(id));
    },
    { signal },
  );

  const unsubscribe = manager.subscribe(sync);
  sync();

  let destroyed = false;
  return {
    focus,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribe();
      listeners.abort();
      for (const id of [...mounted.keys()]) unmount(id);
      widths.clear();
      for (const map of [menuButtons, dockButtons]) {
        for (const button of map.values()) button.remove();
        map.clear();
      }
      restoreAttributes.forEach((restore) => restore());
    },
  };
}
