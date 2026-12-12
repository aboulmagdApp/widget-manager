'use client';

import type { WidgetSnapshot } from '@m.magd/widget-manager-core';
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import type { HTMLAttributes, ReactNode } from 'react';
import { useWidgetContext } from '../hooks/index.js';
import { DEFAULT_MIN_WIDTH, ResizeHandle } from './ResizeHandle.js';
import { WidgetIcon } from './WidgetIcon.js';

const ShellContext = createContext<{ widget: WidgetSnapshot; titleId: string } | null>(null);

/** Errors reach the app through the manager's `onError`. */
const run = (operation: Promise<unknown>) => void operation.catch(() => {});

function useDismiss(widgetId: string) {
  const { manager, focus } = useWidgetContext();
  return (action: 'close' | 'minimize') => {
    const widget = manager.getWidget(widgetId);
    const allowed = action === 'close' ? widget?.behavior.closable : widget?.behavior.minimizable;
    if (!allowed) return;
    run(manager[action](widgetId));
    focus.menuItems.get(widgetId)?.focus();
  };
}

export interface WidgetShellProps extends HTMLAttributes<HTMLElement> {
  widget: WidgetSnapshot;
  /** Replaces the default header. */
  header?: ReactNode;
}

/** Panel for one widget: header plus whatever you put in it. */
export function WidgetShell({ widget, header, children, className, style, ...rest }: WidgetShellProps) {
  const { manager, focus, widths } = useWidgetContext();
  const dismiss = useDismiss(widget.id);
  const titleId = useId();
  const ref = useRef<HTMLElement>(null);
  const [, refreshWidth] = useState(0);
  const chosen = widths.get(widget.id);
  const { resizable, minWidth = DEFAULT_MIN_WIDTH, maxWidth = Infinity, width } = widget.layout;
  const resized = resizable && chosen?.sessionId === widget.sessionId ? chosen.width : undefined;
  const initialWidth =
    resizable && typeof width === 'number' ? Math.min(maxWidth, Math.max(minWidth, width)) : width;

  const onResize = (next: number) => {
    const current = manager.getWidget(widget.id);
    if (!current || current.state === 'closed' || current.sessionId !== widget.sessionId) return;
    const value = { sessionId: widget.sessionId, width: next };
    widths.set(widget.id, value);
    refreshWidth((revision) => revision + 1);
  };

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    focus.panels.set(widget.id, element);
    return () => {
      focus.panels.delete(widget.id);
    };
  }, [focus, widget.id]);

  useEffect(() => {
    if (focus.pending === widget.id && widget.state === 'open') {
      focus.pending = null;
      ref.current?.focus();
    }
  });

  const activate = (target: EventTarget) => {
    if ((target as Element).closest('[data-mwm-action]')) return;
    if (manager.getState(widget.id) === 'open') run(manager.activate(widget.id));
  };

  return (
    <ShellContext.Provider value={{ widget, titleId }}>
      <section
        {...rest}
        ref={ref}
        className={className ? `mwm-panel ${className}` : 'mwm-panel'}
        style={{
          width: initialWidth,
          height: widget.layout.height,
          ...(resizable && { boxSizing: 'border-box' }),
          ...style,
          ...(resized !== undefined && { width: resized }),
        }}
        tabIndex={-1}
        aria-labelledby={titleId}
        data-mwm-widget={widget.id}
        data-active={widget.active}
        data-position={widget.layout.position}
        data-resizable={resizable || undefined}
        onPointerDown={(e) => activate(e.target)}
        onFocus={(e) => activate(e.target)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.defaultPrevented) dismiss('minimize');
        }}
      >
        {header ?? <WidgetHeader />}
        {children}
        {resizable && (
          <ResizeHandle panel={ref} layout={widget.layout} sessionId={widget.sessionId} onResize={onResize} />
        )}
      </section>
    </ShellContext.Provider>
  );
}

/** Icon, title, minimize and close. `children` are extra actions. Use inside `WidgetShell`. */
export function WidgetHeader({ children }: { children?: ReactNode }) {
  const shell = useContext(ShellContext);
  const { labels } = useWidgetContext();
  const dismiss = useDismiss(shell?.widget.id ?? '');
  if (!shell) throw new Error('<WidgetHeader> must be used inside <WidgetShell>');
  const { widget, titleId } = shell;
  const action = (name: 'minimize' | 'close', symbol: string) => (
    <button
      type="button"
      className="mwm-action"
      data-mwm-action={name}
      aria-label={labels[name]}
      title={labels[name]}
      onClick={() => dismiss(name)}
    >
      {symbol}
    </button>
  );
  return (
    <header className="mwm-header">
      <WidgetIcon widget={widget} />
      <h2 className="mwm-title" id={titleId}>
        {widget.title}
      </h2>
      {children}
      {widget.behavior.minimizable && action('minimize', '−')}
      {widget.behavior.closable && action('close', '×')}
    </header>
  );
}

export function WidgetContent({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={className ? `mwm-content ${className}` : 'mwm-content'} />;
}

export function WidgetFooter({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <footer {...rest} className={className ? `mwm-footer ${className}` : 'mwm-footer'} />;
}
