'use client';

import type { ManagerSnapshot, WidgetError, WidgetManager, WidgetSnapshot } from '@m.magd/widget-manager-core';
import { useCallback, useContext, useSyncExternalStore } from 'react';
import { WidgetContext } from '../providers/WidgetProvider.js';
import type { WidgetContextValue } from '../providers/WidgetProvider.js';

export function useWidgetContext(): WidgetContextValue {
  const value = useContext(WidgetContext);
  if (!value) throw new Error('Widget hooks and components must be used inside <WidgetProvider>');
  return value;
}

/** Handles a rejected menu or dock operation. Hook errors reach the app through the manager's `onError`. */
export function useUiOperation(): (widgetId: string, operation: Promise<unknown>) => void {
  const { onPolicyConflict } = useWidgetContext();
  return (widgetId, operation) => {
    void operation.catch(async (error: unknown) => {
      const { code, blockingWidgetId } = error as WidgetError;
      if (code !== 'POLICY_CONFLICT') return;
      try {
        await onPolicyConflict?.({ widgetId, blockingWidgetId: blockingWidgetId! });
      } catch (failure) {
        const type = failure instanceof Error ? failure.constructor.name : typeof failure;
        console.error(`[widget-react] onPolicyConflict failed (${type})`);
      }
    });
  };
}

/** The type arguments are your assertion about the manager given to the provider. */
export function useWidgetManager<
  Payloads extends object = Record<string, unknown>,
  Context = unknown,
>(): WidgetManager<Payloads, Context> {
  return useWidgetContext().manager;
}

/** `select` must return a value that is identical while nothing relevant changed. */
function useSelector<T>(select: (snapshot: ManagerSnapshot) => T): T {
  const manager = useWidgetManager();
  const subscribe = useCallback((onChange: () => void) => manager.subscribe(onChange), [manager]);
  const get = () => select(manager.getSnapshot());
  return useSyncExternalStore(subscribe, get, get);
}

/** One widget; re-renders only when that widget changes. */
export function useWidgetState<Payload = unknown>(widgetId: string): WidgetSnapshot<Payload> | undefined {
  return useSelector((s) => s.widgets.find((w) => w.id === widgetId)) as
    | WidgetSnapshot<Payload>
    | undefined;
}

/** All widgets in menu order. */
export function useWidgets(): readonly WidgetSnapshot[] {
  return useSelector((s) => s.widgets);
}

export function useActiveWidgetId(): string | null {
  return useSelector((s) => s.activeWidgetId);
}
