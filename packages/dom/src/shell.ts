import type { WidgetSnapshot } from '@m.magd/widget-manager-core';

export interface WidgetLabels {
  menu: string;
  dock: string;
  minimize: string;
  close: string;
  resize: string;
  loadError: string;
}

export const defaultLabels: WidgetLabels = {
  menu: 'Widgets',
  dock: 'Minimized widgets',
  minimize: 'Minimize',
  close: 'Close',
  resize: 'Resize panel',
  loadError: 'This widget could not be displayed.',
};

/** The regions of one widget panel. Return your own from `createShell` to restyle. */
export interface WidgetShellElements {
  element: HTMLElement;
  tabs: HTMLElement;
  body: HTMLElement;
  footer: HTMLElement;
  update?: (widget: WidgetSnapshot) => void;
}

export interface ShellOptions {
  document: Document;
  labels: WidgetLabels;
  renderIcon: (widget: WidgetSnapshot) => Node;
}

/** Icon strings containing `/` or `.` are image URLs; anything else is a named placeholder. */
export function defaultIcon(doc: Document, widget: WidgetSnapshot): HTMLElement {
  const { icon, title } = widget;
  if (icon && /[/.]/.test(icon)) {
    const img = doc.createElement('img');
    img.className = 'mwm-icon';
    img.src = icon;
    img.alt = '';
    return img;
  }
  const span = doc.createElement('span');
  span.className = 'mwm-icon';
  span.setAttribute('aria-hidden', 'true');
  if (icon) span.dataset.icon = icon;
  span.textContent = Array.from(title)[0] ?? '';
  return span;
}

let shellCounter = 0;

/**
 * Default panel: header (icon, title, minimize, close), tabs, content, footer.
 * Buttons carry `data-mwm-action`; the UI handles their clicks by delegation, so
 * custom shells only need the same attribute.
 */
export function createDefaultShell(widget: WidgetSnapshot, options: ShellOptions): WidgetShellElements {
  const { document: doc, labels } = options;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
    const node = doc.createElement(tag);
    node.className = className;
    return node;
  };

  const element = el('section', 'mwm-panel');
  const header = el('header', 'mwm-header');
  const title = el('h2', 'mwm-title');
  title.id = `mwm-title-${++shellCounter}`;
  title.textContent = widget.title;
  element.setAttribute('aria-labelledby', title.id);
  header.append(options.renderIcon(widget), title);

  const action = (name: 'minimize' | 'close', symbol: string) => {
    const button = el('button', 'mwm-action');
    button.type = 'button';
    button.dataset.mwmAction = name;
    button.setAttribute('aria-label', labels[name]);
    button.title = labels[name];
    button.textContent = symbol;
    header.append(button);
  };
  if (widget.behavior.minimizable) action('minimize', '−');
  if (widget.behavior.closable) action('close', '×');

  const tabs = el('div', 'mwm-tabs');
  const body = el('div', 'mwm-content');
  const footer = el('footer', 'mwm-footer');
  element.append(header, tabs, body, footer);
  let shown = widget;
  const update = (next: WidgetSnapshot) => {
    if (next.title === shown.title && next.icon === shown.icon) return;
    shown = next;
    title.textContent = next.title;
    while (header.firstChild !== title) header.firstChild!.remove();
    header.prepend(options.renderIcon(next));
  };
  return { element, tabs, body, footer, update };
}
