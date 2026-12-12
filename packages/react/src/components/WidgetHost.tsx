'use client';

import type { WidgetSnapshot } from '@m.magd/widget-manager-core';
import { Component, memo, Suspense } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { useWidgetContext, useWidgets } from '../hooks/index.js';
import { WidgetContent, WidgetShell } from './WidgetShell.js';

export interface WidgetComponentProps<Payload = unknown> {
  widgetId: string;
  payload: Payload | undefined;
}

// `any` lets each component declare its own payload type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WidgetComponents = Record<string, ComponentType<WidgetComponentProps<any>>>;

export interface WidgetHostProps {
  /** Content component per widget id; `React.lazy` components work. */
  components: WidgetComponents;
  /** Replaces the default `WidgetShell` around each widget. */
  renderShell?: (widget: WidgetSnapshot, content: ReactNode) => ReactNode;
  /** Shown while a lazy component loads. */
  fallback?: ReactNode;
  errorFallback?: ReactNode;
  className?: string;
}

class ErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

interface ItemProps extends Omit<WidgetHostProps, 'components' | 'className'> {
  widget: WidgetSnapshot;
  Content: WidgetComponents[string] | undefined;
}

// Memoized: widget snapshots keep their identity until that widget changes.
const HostItem = memo(function HostItem({ widget, Content, renderShell, fallback, errorFallback }: ItemProps) {
  const { labels } = useWidgetContext();
  const content = Content ? (
    <ErrorBoundary fallback={errorFallback ?? <WidgetContent role="alert">{labels.loadError}</WidgetContent>}>
      <Suspense fallback={fallback ?? <WidgetContent aria-busy="true">{labels.loading}</WidgetContent>}>
        <Content widgetId={widget.id} payload={widget.payload} />
      </Suspense>
    </ErrorBoundary>
  ) : null;
  const open = widget.state === 'open';
  // The wrapper hides minimized widgets, so custom shells need not handle it.
  return (
    <div hidden={!open} style={open ? { display: 'contents' } : undefined}>
      {renderShell ? renderShell(widget, content) : <WidgetShell widget={widget}>{content}</WidgetShell>}
    </div>
  );
});

/**
 * Renders every open widget. Minimized widgets stay mounted (hidden) unless
 * `behavior.keepAlive` is false; closing unmounts.
 */
export function WidgetHost({ components, className, ...rest }: WidgetHostProps) {
  const { dir } = useWidgetContext();
  const widgets = useWidgets();
  return (
    <div className={className ? `mwm-panels ${className}` : 'mwm-panels'} dir={dir}>
      {widgets
        .filter((w) => w.state === 'open' || (w.state === 'minimized' && w.behavior.keepAlive))
        .map((w) => (
          <HostItem key={`${w.id}:${w.sessionId}`} widget={w} Content={components[w.id]} {...rest} />
        ))}
    </div>
  );
}
