'use client';

import type { WidgetSnapshot } from '@m.magd/widget-manager-core';
import type { ReactNode } from 'react';
import { useUiOperation, useWidgetContext, useWidgets } from '../hooks/index.js';
import { WidgetItemContent } from './WidgetIcon.js';

export interface WidgetDockProps {
  renderItem?: (widget: WidgetSnapshot) => ReactNode;
  className?: string;
}

/** Minimized widgets with `showInDock`; selecting one restores it. */
export function WidgetDock({ renderItem, className }: WidgetDockProps) {
  const { manager, labels, dir, focus } = useWidgetContext();
  const attempt = useUiOperation();
  const items = useWidgets().filter((w) => w.showInDock && w.state === 'minimized');
  return (
    <div
      className={className ? `mwm-dock ${className}` : 'mwm-dock'}
      role="group"
      aria-label={labels.dock}
      dir={dir}
      hidden={items.length === 0}
    >
      {items.map((w) => (
        <button
          key={w.id}
          type="button"
          className="mwm-dock-item"
          data-mwm-id={w.id}
          title={w.tooltip}
          aria-disabled={w.disabled || undefined}
          onClick={() => {
            attempt(w.id, manager.restore(w.id));
            if (manager.getState(w.id) === 'open') focus.pending = w.id;
          }}
        >
          {renderItem ? renderItem(w) : <WidgetItemContent widget={w} />}
        </button>
      ))}
    </div>
  );
}
