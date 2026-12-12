'use client';

import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { AnyWidgetManager, WidgetSnapshot } from '@m.magd/widget-manager-core';
import { createContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export interface WidgetLabels {
  menu: string;
  dock: string;
  minimize: string;
  close: string;
  resize: string;
  loading: string;
  loadError: string;
}

const defaultLabels: WidgetLabels = {
  menu: 'Widgets',
  dock: 'Minimized widgets',
  minimize: 'Minimize',
  close: 'Close',
  resize: 'Resize panel',
  loading: 'Loading…',
  loadError: 'This widget could not be displayed.',
};

// Internal core coordination, available on managers created by widget-core.
const disposeOwnedManager = Symbol.for('@m.magd/widget-manager-core/dispose-owned-manager');

/** DOM nodes tracked for focus management. */
export interface FocusRegistry {
  panels: Map<string, HTMLElement>;
  menuItems: Map<string, HTMLElement>;
  /** Widget whose panel should take focus as soon as it is visible. */
  pending: string | null;
}

export interface WidgetContextValue {
  manager: AnyWidgetManager;
  labels: WidgetLabels;
  dir: 'rtl' | 'ltr' | undefined;
  renderIcon: ((widget: WidgetSnapshot) => ReactNode) | undefined;
  focus: FocusRegistry;
  /** Widths chosen by the user, kept for the session even if the panel is unmounted. */
  widths: Map<string, { sessionId: number; width: number }>;
  onPolicyConflict: PolicyConflictHandler | undefined;
}

type PolicyConflictHandler = (conflict: { widgetId: string; blockingWidgetId: string }) => void;

export const WidgetContext = createContext<WidgetContextValue | null>(null);

export interface WidgetProviderProps {
  /** A manager you create and destroy yourself. */
  manager?: AnyWidgetManager;
  /**
   * Otherwise the provider creates one (once per mounted provider, so server
   * requests never share it) and destroys it on unmount. Register widgets here.
   * Keep it free of side effects: React may call it for a render it discards.
   */
  createManager?: () => AnyWidgetManager;
  labels?: Partial<WidgetLabels>;
  dir?: 'rtl' | 'ltr';
  renderIcon?: (widget: WidgetSnapshot) => ReactNode;
  /** A menu or dock click was refused because `blockingWidgetId` cannot be minimized. */
  onPolicyConflict?: PolicyConflictHandler;
  children?: ReactNode;
}

export function WidgetProvider({
  manager: external,
  createManager,
  labels,
  dir,
  renderIcon,
  onPolicyConflict,
  children,
}: WidgetProviderProps) {
  const [owned] = useState<AnyWidgetManager | null>(() =>
    external ? null : createManager ? createManager() : createWidgetManager(),
  );
  const mounts = useRef(0);

  useEffect(() => {
    if (!owned) return;
    mounts.current += 1;
    return () => {
      mounts.current -= 1;
      // Deferred: Strict Mode unmounts and immediately remounts effects.
      queueMicrotask(async () => {
        if (mounts.current !== 0) return;
        const manager = owned as AnyWidgetManager & { [disposeOwnedManager]?: () => Promise<void> };
        try {
          await (manager[disposeOwnedManager]?.() ?? manager.destroy());
        } catch (failure) {
          const type = failure instanceof Error ? failure.constructor.name : typeof failure;
          console.error(`[widget-react] owned manager disposal failed (${type})`);
        }
      });
    };
  }, [owned]);

  const [focus] = useState<FocusRegistry>(() => ({ panels: new Map(), menuItems: new Map(), pending: null }));
  const manager = (external ?? owned)!;
  const resizeState = useMemo(() => ({
    manager,
    widths: new Map<string, { sessionId: number; width: number }>(),
  }), [manager]);
  const { widths } = resizeState;

  useEffect(() => {
    const { manager, widths } = resizeState;
    const prune = () => {
      for (const [id, saved] of widths) {
        const widget = manager.getWidget(id);
        if (!widget || widget.state === 'closed' || widget.sessionId !== saved.sessionId) widths.delete(id);
      }
    };
    const unsubscribe = manager.subscribe(prune);
    prune();
    return unsubscribe;
  }, [resizeState]);

  const value = useMemo<WidgetContextValue>(
    () => ({
      manager,
      labels: { ...defaultLabels, ...labels },
      dir,
      renderIcon,
      focus,
      widths,
      onPolicyConflict,
    }),
    [manager, labels, dir, renderIcon, focus, widths, onPolicyConflict],
  );

  return <WidgetContext.Provider value={value}>{children}</WidgetContext.Provider>;
}
