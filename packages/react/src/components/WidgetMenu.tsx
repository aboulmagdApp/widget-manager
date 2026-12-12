'use client';

import type { WidgetSnapshot } from '@m.magd/widget-manager-core';
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useUiOperation, useWidgetContext, useWidgets } from '../hooks/index.js';
import { WidgetItemContent } from './WidgetIcon.js';

export interface WidgetMenuProps {
  orientation?: 'vertical' | 'horizontal';
  /** Content of each button; the button and its behaviour stay. */
  renderItem?: (widget: WidgetSnapshot) => ReactNode;
  className?: string;
}

/** Toolbar of widgets with `showInMenu`. One tab stop, arrow keys move between items. */
export function WidgetMenu({ orientation = 'vertical', renderItem, className }: WidgetMenuProps) {
  const { manager, labels, dir, focus } = useWidgetContext();
  const items = useWidgets().filter((w) => w.showInMenu);
  const [rove, setRove] = useState<string | null>(null);
  const tabStop = items.some((w) => w.id === rove) ? rove : items[0]?.id;
  const attempt = useUiOperation();
  const toolbar = useRef<HTMLDivElement>(null);
  const focused = useRef<Element | null>(null);

  // If the focused item was hidden, keep keyboard focus in the toolbar.
  useEffect(() => {
    if (!focused.current || focused.current.isConnected) return;
    focused.current = null;
    if (document.activeElement === document.body) {
      toolbar.current?.querySelector<HTMLElement>('.mwm-menu-item[tabindex="0"]')?.focus();
    }
  });

  const open = (id: string) => {
    attempt(id, manager.open(id));
    // State commits synchronously, so anything else means the open was refused.
    if (manager.getState(id) !== 'open') return;
    const panel = focus.panels.get(id);
    // Visible already: focus now. Otherwise the shell takes focus once it renders.
    if (panel && !panel.closest('[hidden]')) panel.focus();
    else focus.pending = id;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.mwm-menu-item')];
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const rtl = event.currentTarget.closest('[dir]')?.getAttribute('dir') === 'rtl';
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
    buttons[target]!.focus();
  };

  return (
    <div
      ref={toolbar}
      onBlur={(e) => {
        if (e.relatedTarget) focused.current = null;
      }}
      className={className ? `mwm-menu ${className}` : 'mwm-menu'}
      role="toolbar"
      aria-label={labels.menu}
      aria-orientation={orientation}
      dir={dir}
      onKeyDown={onKeyDown}
    >
      {items.map((w) => (
        <button
          key={w.id}
          ref={(node) => {
            if (node) focus.menuItems.set(w.id, node);
            else focus.menuItems.delete(w.id);
          }}
          type="button"
          className="mwm-menu-item"
          data-mwm-id={w.id}
          data-state={w.state}
          title={w.tooltip}
          aria-disabled={(w.disabled && w.state !== 'open') || undefined}
          aria-pressed={w.state === 'open'}
          aria-current={w.active ? 'true' : undefined}
          tabIndex={w.id === tabStop ? 0 : -1}
          onFocus={(e) => {
            focused.current = e.currentTarget;
            setRove(w.id);
          }}
          onClick={() => open(w.id)}
        >
          {renderItem ? renderItem(w) : <WidgetItemContent widget={w} />}
        </button>
      ))}
    </div>
  );
}
