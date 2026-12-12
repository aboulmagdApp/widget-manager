'use client';

import type { WidgetSnapshot } from '@m.magd/widget-manager-core';
import { useWidgetContext } from '../hooks/index.js';

/** Default content of a menu or dock button. */
export function WidgetItemContent({ widget }: { widget: WidgetSnapshot }) {
  const { badge } = widget;
  return (
    <>
      <WidgetIcon widget={widget} />
      <span>{widget.title}</span>
      {badge !== undefined && badge !== '' && <span className="mwm-badge">{badge}</span>}
    </>
  );
}

/** Icon strings containing `/` or `.` are image URLs; anything else is a named placeholder. */
export function WidgetIcon({ widget }: { widget: WidgetSnapshot }) {
  const { renderIcon } = useWidgetContext();
  if (renderIcon) return <>{renderIcon(widget)}</>;
  const { icon, title } = widget;
  if (icon && /[/.]/.test(icon)) return <img className="mwm-icon" src={icon} alt="" />;
  return (
    <span className="mwm-icon" aria-hidden="true" data-icon={icon}>
      {Array.from(title)[0]}
    </span>
  );
}
