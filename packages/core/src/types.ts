export type WidgetState = 'closed' | 'open' | 'minimized';

/**
 * - `exclusive`: at most one widget is open; opening one minimizes the other (default).
 * - `multiple`: widgets stay open side by side.
 * - `group-exclusive`: at most one open widget per `group`.
 *
 * If the widget that would have to be minimized is not minimizable, the open is
 * rejected with `POLICY_CONFLICT` and nothing changes.
 */
export type OpenPolicy = 'exclusive' | 'multiple' | 'group-exclusive';

export interface WidgetBehavior {
  /** `close()` is a no-op when false. Default true. */
  closable?: boolean;
  /** `minimize()` is a no-op when false. Default true. */
  minimizable?: boolean;
  /** Adapters keep the widget content mounted while minimized. Default true. */
  keepAlive?: boolean;
}

export interface WidgetLayout {
  position?: 'left' | 'right' | 'top' | 'bottom' | 'floating';
  /** Number is pixels; string is any CSS length. */
  width?: number | string;
  height?: number | string;
  /** Lets the user change the width. Default false. */
  resizable?: boolean;
  /** Pixel limits for user resizing. `minWidth` defaults to 240. */
  minWidth?: number;
  maxWidth?: number;
}

/** Argument of every lifecycle hook except `onDestroy`. */
export interface LifecycleEvent<Payload = unknown, Context = unknown> {
  readonly widgetId: string;
  readonly context: Context;
  readonly payload: Payload | undefined;
  /** Aborted when this session closes. */
  readonly signal: AbortSignal;
  /** Aborted when this session closes or a newer payload replaces `payload`. */
  readonly payloadSignal: AbortSignal;
  /**
   * Aborted when the widget stops being active (switched away, minimized or closed).
   * Each activation gets a new signal. Already aborted if the widget is not active.
   */
  readonly activeSignal: AbortSignal;
  /** Release a resource when the session closes. Runs immediately if it already has. */
  addCleanup(cleanup: () => void | Promise<void>): void;
}

export interface DestroyEvent<Context = unknown> {
  readonly widgetId: string;
  readonly context: Context;
}

type Hook<E> = (event: E) => void | Promise<void>;

// `Payload`/`Context` default to `any` so that specifically typed definitions
// can be passed to `register` without casts.
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface WidgetLifecycle<Payload = any, Context = any> {
  /** Once per session, when a closed widget is opened. */
  onOpen?: Hook<LifecycleEvent<Payload, Context>>;
  /** `open(id, payload)` was called on a widget that already has a session. */
  onUpdate?: Hook<LifecycleEvent<Payload, Context>>;
  onActivate?: Hook<LifecycleEvent<Payload, Context>>;
  onDeactivate?: Hook<LifecycleEvent<Payload, Context>>;
  onMinimize?: Hook<LifecycleEvent<Payload, Context>>;
  onRestore?: Hook<LifecycleEvent<Payload, Context>>;
  /** Once per session, when it ends. */
  onClose?: Hook<LifecycleEvent<Payload, Context>>;
  /** Once, on `unregister` or `destroy`, if the widget was ever opened. */
  onDestroy?: Hook<DestroyEvent<Context>>;
}

export interface WidgetDefinition<Payload = any, Context = any> extends WidgetLifecycle<Payload, Context> {
  /** Letters, digits, `_ . : -`; must start with a letter or digit. */
  id: string;
  title: string;
  /** Opaque icon name or URL, interpreted by the UI layer. */
  icon?: string;
  /** Short text shown on the menu and dock buttons, e.g. a count. */
  badge?: string | number;
  /** Tooltip of the menu and dock buttons. */
  tooltip?: string;
  /** Blocks opening and restoring; an existing session is left as it is. Default false. */
  disabled?: boolean;
  group?: string;
  /** Menu order, ascending. Ties keep registration order. Default 0. */
  order?: number;
  showInMenu?: boolean;
  showInDock?: boolean;
  behavior?: WidgetBehavior;
  layout?: WidgetLayout;
  /** Free-form application metadata. */
  meta?: Record<string, unknown>;
  /**
   * Lazy initialization: called before the first `onOpen`. Returned hooks override
   * the ones on the definition. A failed load is retried on the next open.
   */
  load?: () => WidgetLifecycle<Payload, Context> | Promise<WidgetLifecycle<Payload, Context>>;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Metadata that can change after registration. Only the keys present are changed;
 * `undefined` clears `icon`, `badge` or `tooltip` and is ignored for the others.
 */
export type WidgetPatch = Partial<
  Pick<WidgetDefinition, 'title' | 'icon' | 'badge' | 'tooltip' | 'showInMenu' | 'disabled'>
>;

/** Read-only view of a registered widget. */
export interface WidgetSnapshot<Payload = unknown> {
  readonly id: string;
  readonly title: string;
  readonly icon: string | undefined;
  readonly badge: string | number | undefined;
  readonly tooltip: string | undefined;
  readonly disabled: boolean;
  readonly group: string | undefined;
  readonly order: number;
  readonly showInMenu: boolean;
  readonly showInDock: boolean;
  readonly behavior: Readonly<Required<WidgetBehavior>>;
  readonly layout: Readonly<WidgetLayout>;
  readonly meta: Readonly<Record<string, unknown>>;
  readonly state: WidgetState;
  readonly active: boolean;
  /** True while `load` or an asynchronous `onOpen` is running. */
  readonly pending: boolean;
  readonly payload: Payload | undefined;
  /** Changes with every new session; 0 while closed. */
  readonly sessionId: number;
}

export interface ManagerSnapshot {
  /** Sorted by `order`, then registration. */
  readonly widgets: readonly WidgetSnapshot[];
  readonly activeWidgetId: string | null;
  readonly destroyed: boolean;
  /** Number of the committed change this snapshot reflects; only ever increases. */
  readonly sequence: number;
}

/** `sequence` matches `ManagerSnapshot.sequence`; events arrive in increasing order. */
export interface WidgetEventMap {
  registered: { widgetId: string; sequence: number };
  unregistered: { widgetId: string; sequence: number };
  statechange: { widgetId: string; state: WidgetState; previousState: WidgetState; sequence: number };
  activechange: { activeWidgetId: string | null; previousWidgetId: string | null; sequence: number };
  error: { widgetId: string; hook: string; error: unknown };
}

export interface WidgetManagerOptions<Context = unknown> {
  /** Default `exclusive`. */
  policy?: OpenPolicy;
  /** Application services handed to every lifecycle hook, exactly as given. */
  context?: Context;
  /** Called for hook and listener failures. The default logs the error type only. */
  onError?: (details: WidgetEventMap['error']) => void;
}

// `any` marks the untyped mode, where every id and payload is accepted.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PayloadOf<Payloads, Id> = string extends keyof Payloads ? any : Id extends keyof Payloads ? Payloads[Id] : never;

/** A manager with any payload map and context, for code that works with all of them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyWidgetManager = WidgetManager<any, any>;

/**
 * `Payloads` maps widget ids to payload types, e.g.
 * `{ 'order-details': { orderId: string } }`. When given, `register` and the
 * operations accept only those ids with matching payload types.
 *
 * Operations resolve `true` when they changed something and `false` for no-ops.
 * They reject with `WidgetError` for unknown ids, a destroyed manager, or a failed hook.
 */
export interface WidgetManager<Payloads extends object = Record<string, unknown>, Context = unknown> {
  readonly context: Context;
  readonly policy: OpenPolicy;

  register<Id extends keyof Payloads & string>(
    definition: WidgetDefinition<PayloadOf<Payloads, Id>, Context> & { id: Id },
  ): void;
  unregister(widgetId: string): Promise<boolean>;
  /** Changes presentation metadata without running hooks. Returns false if nothing changed. */
  updateWidget(widgetId: keyof Payloads & string, patch: WidgetPatch): boolean;

  open<K extends keyof Payloads & string>(widgetId: K, payload?: Payloads[K]): Promise<boolean>;
  close(widgetId: keyof Payloads & string): Promise<boolean>;
  minimize(widgetId: keyof Payloads & string): Promise<boolean>;
  restore(widgetId: keyof Payloads & string): Promise<boolean>;
  activate(widgetId: keyof Payloads & string): Promise<boolean>;

  getWidget<K extends keyof Payloads & string>(widgetId: K): WidgetSnapshot<Payloads[K]> | undefined;
  getWidgets(): readonly WidgetSnapshot[];
  getState(widgetId: keyof Payloads & string): WidgetState | undefined;
  /** Returns the same object until something changes. */
  getSnapshot(): ManagerSnapshot;

  subscribe(listener: (snapshot: ManagerSnapshot) => void): () => void;
  on<E extends keyof WidgetEventMap>(event: E, handler: (details: WidgetEventMap[E]) => void): () => void;

  /**
   * Rejects with `TEARDOWN_IN_PROGRESS`, changing nothing, while a `close` or
   * `unregister` is still releasing resources; call it again once that settles.
   */
  destroy(): Promise<void>;
}
