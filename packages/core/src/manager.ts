import { describeError, WidgetError } from './errors.js';
import type {
  AnyWidgetManager,
  LifecycleEvent,
  ManagerSnapshot,
  OpenPolicy,
  WidgetDefinition,
  WidgetEventMap,
  WidgetLifecycle,
  WidgetManager,
  WidgetManagerOptions,
  WidgetPatch,
  WidgetSnapshot,
  WidgetState,
} from './types.js';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
const POLICIES: readonly OpenPolicy[] = ['exclusive', 'multiple', 'group-exclusive'];
// Private coordination with the React adapter. Not part of WidgetManager.
const disposeOwnedManager = Symbol.for('@m.magd/widget-manager-core/dispose-owned-manager');

// Shared by all sessions: abort() is comparatively expensive, so do it once.
const INACTIVE = new AbortController();
INACTIVE.abort();

type SessionHook = Exclude<keyof WidgetLifecycle, 'onDestroy'>;
type SignalName = 'signal' | 'payloadSignal' | 'activeSignal';

// An `AbortError` is quiet only if one of these aborted. Teardown hooks run with
// aborted signals by design, so theirs are always real failures.
const CANCELLED_BY: Record<SessionHook, readonly SignalName[]> = {
  onOpen: ['signal', 'payloadSignal'],
  onUpdate: ['payloadSignal'],
  onActivate: ['payloadSignal', 'activeSignal'],
  onRestore: ['payloadSignal', 'activeSignal'],
  onMinimize: ['signal'],
  onDeactivate: [],
  onClose: [],
};

const PATCHABLE = ['title', 'icon', 'badge', 'tooltip', 'showInMenu', 'disabled'] as const;

/** One open-to-close period of a widget. */
interface Session {
  readonly id: number;
  readonly controller: AbortController;
  payload: unknown;
  payloadController: AbortController;
  /** Current active period; already aborted while the widget is not active. */
  period: AbortController;
  cleanups: Array<() => void | Promise<void>>;
  ended: boolean;
  /** `onOpen` was invoked, so `onClose` is owed. */
  opened: boolean;
  /** `onOpen` succeeded; no other hook is delivered before this. */
  ready: boolean;
  pending: boolean;
  minimized: boolean;
  /** The period for which `onActivate` was delivered and `onDeactivate` is owed. */
  activated: AbortController | undefined;
  /** The payload controller last handed to `onOpen` or `onUpdate`. */
  delivered: AbortController | undefined;
}

type StaticFields = Omit<WidgetSnapshot, 'state' | 'active' | 'pending' | 'payload' | 'sessionId'>;

interface Entry {
  info: StaticFields;
  readonly definition: WidgetDefinition;
  hooks: WidgetLifecycle;
  loaded: boolean;
  loading: Promise<void> | undefined;
  /** `onOpen` was invoked at least once, so `onDestroy` is owed. */
  initialized: boolean;
  state: WidgetState;
  reportedState: WidgetState;
  session: Session | null;
  cache: WidgetSnapshot | undefined;
}

/**
 * A deferred hook call. State is committed before steps run and newer operations
 * may run in between, so every step re-checks that it is still relevant.
 */
type Step = () => void | Promise<void>;

function isThenable(value: unknown): value is Promise<void> {
  return typeof (value as { then?: unknown } | null | undefined)?.then === 'function';
}

/**
 * Every step runs; the first failure is rethrown. Returns a promise only if a step
 * did, so wholly synchronous work is complete when this returns.
 */
function runSteps(steps: Step[], from = 0, failure?: { error: unknown }): void | Promise<void> {
  for (let i = from; i < steps.length; i++) {
    try {
      const result = steps[i]!();
      if (isThenable(result)) {
        return Promise.resolve(result).then(
          () => runSteps(steps, i + 1, failure),
          (error: unknown) => runSteps(steps, i + 1, failure ?? { error }),
        );
      }
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
}

class Manager<Context> {
  readonly context: Context;
  readonly policy: OpenPolicy;

  #entries = new Map<string, Entry>();
  #activeId: string | null = null;
  #reportedActiveId: string | null = null;
  #snapshot: ManagerSnapshot | undefined;
  #listeners = new Set<(snapshot: ManagerSnapshot) => void>();
  #handlers = new Map<keyof WidgetEventMap, Set<(details: never) => void>>();
  #sessionCounter = 0;
  #sequence = 0;
  #teardown: 'none' | 'running' | 'done' = 'none';
  /** Closes and unregistrations still releasing resources. */
  #releasing = 0;
  #disposeAfterRelease: (() => void) | undefined;
  #ownedDisposal: Promise<void> | undefined;
  /** Controllers to abort once the current state change is complete. */
  #aborts: AbortController[] = [];
  #aborting = 0;
  #outbox: Array<() => void> = [];
  #delivering = false;
  #onError: (details: WidgetEventMap['error']) => void;

  constructor(options: WidgetManagerOptions<Context>) {
    const policy = options.policy ?? 'exclusive';
    if (!POLICIES.includes(policy)) {
      throw new WidgetError('INVALID_DEFINITION', `Unknown open policy: ${String(policy)}`);
    }
    this.policy = policy;
    this.context = options.context as Context;
    this.#onError =
      options.onError ??
      ((d) =>
        console.error(
          `[widget-manager] ${d.hook} failed for "${d.widgetId}" (${describeError(d.error)}). Provide onError to inspect it.`,
        ));
  }

  register(definition: WidgetDefinition): void {
    this.#assertAlive();
    const { id, title } = definition;
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
      throw new WidgetError('INVALID_DEFINITION', `Invalid widget id: ${JSON.stringify(id)}`);
    }
    if (typeof title !== 'string') {
      throw new WidgetError('INVALID_DEFINITION', `Widget "${id}" needs a string title`, id);
    }
    if (this.#entries.has(id)) {
      throw new WidgetError('DUPLICATE_ID', `Widget already registered: ${id}`, id);
    }
    const info: StaticFields = {
      id,
      title,
      icon: definition.icon,
      badge: definition.badge,
      tooltip: definition.tooltip,
      disabled: definition.disabled ?? false,
      group: definition.group,
      order: definition.order ?? 0,
      showInMenu: definition.showInMenu ?? true,
      showInDock: definition.showInDock ?? true,
      behavior: Object.freeze({
        closable: definition.behavior?.closable ?? true,
        minimizable: definition.behavior?.minimizable ?? true,
        keepAlive: definition.behavior?.keepAlive ?? true,
      }),
      layout: Object.freeze({ ...definition.layout }),
      meta: Object.freeze({ ...definition.meta }),
    };
    this.#entries.set(id, {
      info,
      definition,
      hooks: definition,
      loaded: !definition.load,
      loading: undefined,
      initialized: false,
      state: 'closed',
      reportedState: 'closed',
      session: null,
      cache: undefined,
    });
    this.#commit([], { event: 'registered', widgetId: id });
  }

  async unregister(widgetId: string): Promise<boolean> {
    this.#assertAlive();
    const entry = this.#entries.get(widgetId);
    if (!entry) return false;
    const steps: Step[] = [];
    if (entry.session) this.#endSession(entry, steps);
    this.#entries.delete(widgetId);
    this.#releasing++;
    steps.push(
      () => this.#destroyEntry(entry),
      () => this.#finishRelease(),
    );
    this.#commit([entry], { event: 'unregistered', widgetId });
    await runSteps(steps);
    return true;
  }

  updateWidget(widgetId: string, patch: WidgetPatch): boolean {
    const entry = this.#require(widgetId);
    const changes: Record<string, unknown> = {};
    for (const key of PATCHABLE) {
      if (!Object.hasOwn(patch, key)) continue;
      const value = patch[key];
      const clearable = key === 'icon' || key === 'badge' || key === 'tooltip';
      if (value === undefined && !clearable) continue;
      if (key === 'title' && typeof value !== 'string') {
        throw new WidgetError('INVALID_DEFINITION', `Widget "${widgetId}" needs a string title`, widgetId);
      }
      if (!Object.is(entry.info[key], value)) changes[key] = value;
    }
    if (Object.keys(changes).length === 0) return false;
    entry.info = { ...entry.info, ...changes };
    entry.cache = undefined;
    this.#commit();
    return true;
  }

  /*
   * A returned promise waits only for hooks that this call invokes, never for work
   * started by another call. That is what lets hooks call back in without deadlock.
   */
  async open(widgetId: string, payload?: unknown): Promise<boolean> {
    const entry = this.#require(widgetId);
    const steps: Step[] = [];
    const session = entry.session;

    if (entry.info.disabled && entry.state !== 'open') return false;

    if (!session) {
      // The new session would wait on this same load, which may be waiting on this call.
      if (!entry.loaded && entry.loading) {
        throw new WidgetError(
          'LOAD_IN_PROGRESS',
          `Cannot reopen "${widgetId}" until its pending load() settles`,
          widgetId,
        );
      }
      const conflicts = this.#conflicts(entry);
      const created = this.#createSession(payload);
      entry.session = created;
      entry.state = 'open';
      this.#setActive(entry, steps);
      for (const other of conflicts) this.#minimizeEntry(other, steps);
      steps.push(
        () => this.#startSession(entry, created),
        () => this.#deliverUpdate(entry, created),
        () => this.#deliverMinimize(entry, created),
        () => this.#deliverActivate(entry, created),
      );
    } else {
      const current = session;
      const wasMinimized = entry.state === 'minimized';
      if (!wasMinimized && this.#activeId === widgetId && payload === undefined) return false;
      const conflicts = wasMinimized ? this.#conflicts(entry) : [];
      entry.state = 'open';
      this.#setActive(entry, steps);
      for (const other of conflicts) this.#minimizeEntry(other, steps);
      if (wasMinimized) steps.push(() => this.#deliverRestore(entry, current));
      if (payload !== undefined) {
        // The replacement is installed before the old signal fires, so an abort
        // listener that sends a newer payload wins.
        this.#aborts.push(current.payloadController);
        current.payloadController = new AbortController();
        current.payload = payload;
        steps.push(() => this.#deliverUpdate(entry, current));
      }
      steps.push(() => this.#deliverActivate(entry, current));
    }

    this.#commit();
    await runSteps(steps);
    return true;
  }

  async close(widgetId: string): Promise<boolean> {
    const entry = this.#require(widgetId);
    if (!entry.session || !entry.info.behavior.closable) return false;
    const steps: Step[] = [];
    this.#endSession(entry, steps);
    this.#commit();
    await runSteps(steps);
    return true;
  }

  async minimize(widgetId: string): Promise<boolean> {
    const entry = this.#require(widgetId);
    if (entry.state !== 'open' || !entry.info.behavior.minimizable) return false;
    const steps: Step[] = [];
    this.#minimizeEntry(entry, steps);
    this.#commit();
    await runSteps(steps);
    return true;
  }

  async restore(widgetId: string): Promise<boolean> {
    if (this.#require(widgetId).state !== 'minimized') return false;
    return this.open(widgetId);
  }

  async activate(widgetId: string): Promise<boolean> {
    const entry = this.#require(widgetId);
    const session = entry.session;
    if (!session || entry.state !== 'open' || this.#activeId === widgetId) return false;
    const steps: Step[] = [];
    this.#setActive(entry, steps);
    steps.push(() => this.#deliverActivate(entry, session));
    this.#commit();
    await runSteps(steps);
    return true;
  }

  [disposeOwnedManager](): Promise<void> {
    if (this.#ownedDisposal) return this.#ownedDisposal;
    if (this.#teardown !== 'none') return Promise.resolve();
    if (this.#releasing === 0) return this.destroy();
    const destroyed = new Promise<void>((resolve) => {
      this.#disposeAfterRelease = () => resolve(this.destroy());
    });
    // Keep releasing the other widgets promptly, as the provider did before
    // terminal destruction could be coordinated with outstanding teardown.
    const unregistering = Promise.all(this.getWidgets().map(({ id }) => this.unregister(id)));
    this.#ownedDisposal = Promise.allSettled([destroyed, unregistering]).then((results) => {
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
    });
    return this.#ownedDisposal;
  }

  #finishRelease(): void {
    this.#releasing--;
    if (this.#releasing !== 0) return;
    const dispose = this.#disposeAfterRelease;
    this.#disposeAfterRelease = undefined;
    // Start destruction at the release boundary, without making the release await it.
    dispose?.();
  }

  destroy(): Promise<void> {
    if (this.#teardown === 'done') return Promise.resolve();
    if (this.#teardown === 'running') {
      // Returning the teardown promise would deadlock a teardown hook that awaits it.
      const rejected = Promise.reject(
        new WidgetError('DESTROY_IN_PROGRESS', 'destroy() is already running; await the first call'),
      );
      rejected.catch(() => {});
      return rejected;
    }
    if (this.#releasing > 0) {
      // Waiting would deadlock a close hook that awaits destroy().
      const rejected = Promise.reject(
        new WidgetError('TEARDOWN_IN_PROGRESS', 'A close or unregister is still running; retry after it settles'),
      );
      rejected.catch(() => {});
      return rejected;
    }
    // Set before any external code can run, so nothing can start during teardown.
    this.#teardown = 'running';

    const entries = [...this.#entries.values()];
    entries.sort((a, b) => Number(b.info.id === this.#activeId) - Number(a.info.id === this.#activeId));
    const steps: Step[] = [];
    for (const entry of entries) {
      if (entry.session) this.#endSession(entry, steps);
    }
    for (const entry of entries) steps.push(() => this.#destroyEntry(entry));

    this.#entries.clear();
    this.#commit(entries);
    this.#outbox.push(() => this.#listeners.clear());
    this.#deliver();
    // `finally` keeps teardown "running" for the rest of this tick even if every hook is synchronous.
    return (async () => runSteps(steps))().finally(() => {
      this.#teardown = 'done';
      this.#outbox.push(() => this.#handlers.clear());
      this.#deliver();
    });
  }

  getWidget(widgetId: string): WidgetSnapshot<unknown> | undefined {
    const entry = this.#entries.get(widgetId);
    return entry && this.#view(entry);
  }

  getWidgets(): readonly WidgetSnapshot[] {
    return this.getSnapshot().widgets;
  }

  getState(widgetId: string): WidgetState | undefined {
    return this.#entries.get(widgetId)?.state;
  }

  getSnapshot(): ManagerSnapshot {
    if (!this.#snapshot) {
      const widgets = [...this.#entries.values()]
        .sort((a, b) => a.info.order - b.info.order)
        .map((entry) => this.#view(entry));
      this.#snapshot = Object.freeze({
        widgets: Object.freeze(widgets),
        activeWidgetId: this.#activeId,
        destroyed: this.#teardown !== 'none',
        sequence: this.#sequence,
      });
    }
    return this.#snapshot;
  }

  subscribe(listener: (snapshot: ManagerSnapshot) => void): () => void {
    if (this.#teardown !== 'none') return () => {};
    // Wrapped so the same function can be subscribed twice independently.
    const wrapped = (snapshot: ManagerSnapshot) => listener(snapshot);
    this.#listeners.add(wrapped);
    return () => {
      this.#listeners.delete(wrapped);
    };
  }

  on<E extends keyof WidgetEventMap>(event: E, handler: (details: WidgetEventMap[E]) => void): () => void {
    if (this.#teardown !== 'none') return () => {};
    let set = this.#handlers.get(event);
    if (!set) this.#handlers.set(event, (set = new Set()));
    const wrapped = (details: WidgetEventMap[E]) => handler(details);
    set.add(wrapped);
    return () => {
      set.delete(wrapped);
    };
  }

  #assertAlive(): void {
    if (this.#teardown !== 'none') throw new WidgetError('DESTROYED', 'Widget manager has been destroyed');
  }

  #require(widgetId: string): Entry {
    this.#assertAlive();
    const entry = this.#entries.get(widgetId);
    if (!entry) throw new WidgetError('NOT_FOUND', `Unknown widget: ${widgetId}`, widgetId);
    return entry;
  }

  #view(entry: Entry): WidgetSnapshot {
    const { session, state } = entry;
    const next = {
      state,
      active: this.#activeId === entry.info.id,
      pending: session?.pending ?? false,
      payload: session?.payload,
      sessionId: session?.id ?? 0,
    };
    const old = entry.cache;
    if (
      old &&
      old.state === next.state &&
      old.active === next.active &&
      old.pending === next.pending &&
      Object.is(old.payload, next.payload) &&
      old.sessionId === next.sessionId
    ) {
      return old;
    }
    return (entry.cache = Object.freeze({ ...entry.info, ...next }));
  }

  /**
   * Publishes a completed state change: queues its notifications, fires the pending
   * abort signals, then delivers. Changes made by listeners are queued behind it.
   */
  #commit(removed: Entry[] = [], registry?: { event: 'registered' | 'unregistered'; widgetId: string }): void {
    this.#snapshot = undefined;
    const sequence = ++this.#sequence;
    const changes: WidgetEventMap['statechange'][] = [];
    for (const entry of [...this.#entries.values(), ...removed]) {
      if (entry.state === entry.reportedState) continue;
      changes.push({ widgetId: entry.info.id, state: entry.state, previousState: entry.reportedState, sequence });
      entry.reportedState = entry.state;
    }
    const previousWidgetId = this.#reportedActiveId;
    const activeWidgetId = this.#activeId;
    this.#reportedActiveId = activeWidgetId;
    const listeners = [...this.#listeners];
    const snapshot = listeners.length ? this.getSnapshot() : undefined;

    this.#outbox.push(() => {
      for (const listener of listeners) {
        if (this.#listeners.has(listener)) this.#safely('subscribe', () => listener(snapshot!));
      }
      for (const change of changes) this.#emit('statechange', change);
      if (previousWidgetId !== activeWidgetId) {
        this.#emit('activechange', { activeWidgetId, previousWidgetId, sequence });
      }
      if (registry) this.#emit(registry.event, { widgetId: registry.widgetId, sequence });
    });

    // A commit made by an abort listener drains the same queue, so every signal is
    // aborted before its hooks run, and nothing is delivered until the batch ends.
    this.#aborting++;
    let controller: AbortController | undefined;
    while ((controller = this.#aborts.shift())) controller.abort();
    this.#aborting--;
    this.#deliver();
  }

  #deliver(): void {
    if (this.#delivering || this.#aborting > 0) return;
    this.#delivering = true;
    try {
      let next: (() => void) | undefined;
      while ((next = this.#outbox.shift())) next();
    } finally {
      this.#delivering = false;
    }
  }

  #emit<E extends keyof WidgetEventMap>(event: E, details: WidgetEventMap[E]): void {
    for (const handler of [...(this.#handlers.get(event) ?? [])]) {
      const call = () => (handler as (d: WidgetEventMap[E]) => void)(details);
      if (event !== 'error') {
        this.#safely(`on:${event}`, call);
        continue;
      }
      try {
        call();
      } catch (error) {
        console.error(`[widget-manager] error handler failed (${describeError(error)})`);
      }
    }
  }

  #safely(hook: string, fn: () => void): void {
    try {
      fn();
    } catch (error) {
      this.#report({ widgetId: '', hook, error });
    }
  }

  #report(details: WidgetEventMap['error']): void {
    try {
      this.#onError(details);
    } catch (error) {
      console.error(`[widget-manager] onError failed (${describeError(error)})`);
    }
    this.#emit('error', details);
  }

  #createSession(payload: unknown): Session {
    return {
      id: ++this.#sessionCounter,
      controller: new AbortController(),
      payload,
      payloadController: new AbortController(),
      period: INACTIVE,
      cleanups: [],
      ended: false,
      opened: false,
      ready: false,
      pending: false,
      minimized: false,
      activated: undefined,
      delivered: undefined,
    };
  }

  /** Open widgets the policy requires to be minimized. Throws, before anything changes, if one cannot be. */
  #conflicts(target: Entry): Entry[] {
    const { group, id } = target.info;
    if (this.policy === 'multiple' || (this.policy === 'group-exclusive' && group === undefined)) return [];
    const conflicts = [...this.#entries.values()].filter(
      (other) =>
        other !== target && other.state === 'open' && (this.policy === 'exclusive' || other.info.group === group),
    );
    const locked = conflicts.find((other) => !other.info.behavior.minimizable);
    if (locked) {
      throw new WidgetError(
        'POLICY_CONFLICT',
        `Cannot open "${id}": "${locked.info.id}" is open and cannot be minimized`,
        id,
        undefined,
        locked.info.id,
      );
    }
    return conflicts;
  }

  #setActive(entry: Entry, steps: Step[]): void {
    if (this.#activeId === entry.info.id) return;
    const previous = this.#activeId === null ? undefined : this.#entries.get(this.#activeId);
    const session = previous?.session;
    if (previous && session) {
      this.#aborts.push(session.period);
      steps.push(() => this.#deliverDeactivate(previous, session));
    }
    this.#activeId = entry.info.id;
    entry.session!.period = new AbortController();
  }

  #minimizeEntry(entry: Entry, steps: Step[]): void {
    const session = entry.session!;
    entry.state = 'minimized';
    if (this.#activeId === entry.info.id) {
      this.#activeId = null;
      this.#aborts.push(session.period);
    }
    steps.push(
      () => this.#deliverDeactivate(entry, session),
      () => this.#deliverMinimize(entry, session),
    );
  }

  #endSession(entry: Entry, steps: Step[]): void {
    const session = entry.session!;
    entry.session = null;
    entry.state = 'closed';
    if (this.#activeId === entry.info.id) this.#activeId = null;
    session.ended = true;
    this.#aborts.push(session.controller, session.payloadController, session.period);
    this.#releasing++;
    steps.push(
      () => this.#deliverDeactivate(entry, session),
      () => (session.opened ? this.#invoke(entry, 'onClose', session) : undefined),
      () => this.#releaseSession(entry, session),
      () => this.#finishRelease(),
    );
  }

  #releaseSession(entry: Entry, session: Session): void | Promise<void> {
    const cleanups = session.cleanups.splice(0).reverse();
    return runSteps(cleanups.map((cleanup) => () => this.#runCleanup(entry.info.id, cleanup)));
  }

  /** A cleanup registered after its session closed. */
  #runLateCleanup(widgetId: string, cleanup: () => void | Promise<void>): void {
    this.#releasing++;
    const done = () => this.#finishRelease();
    try {
      const result = this.#runCleanup(widgetId, cleanup);
      if (isThenable(result)) void result.then(done, done);
      else done();
    } catch {
      done(); // already reported
    }
  }

  #runCleanup(widgetId: string, cleanup: () => void | Promise<void>): void | Promise<void> {
    const fail = (error: unknown): never => {
      this.#report({ widgetId, hook: 'cleanup', error });
      throw new WidgetError('LIFECYCLE_FAILED', `cleanup failed for "${widgetId}"`, widgetId, error);
    };
    try {
      const result = cleanup();
      return isThenable(result) ? result.catch(fail) : undefined;
    } catch (error) {
      fail(error);
    }
  }

  #load(entry: Entry): Promise<void> {
    entry.loading ??= Promise.resolve()
      .then(() => entry.definition.load!())
      .then(
        (hooks) => {
          entry.hooks = { ...entry.definition, ...hooks };
          entry.loaded = true;
        },
        (error: unknown) => {
          entry.loading = undefined;
          this.#report({ widgetId: entry.info.id, hook: 'load', error });
          throw new WidgetError('LIFECYCLE_FAILED', `load failed for "${entry.info.id}"`, entry.info.id, error);
        },
      );
    return entry.loading;
  }

  #startSession(entry: Entry, session: Session): void | Promise<void> {
    const run = () => {
      if (session.ended) return;
      session.opened = true;
      session.delivered = session.payloadController;
      entry.initialized = true;
      return this.#invoke(entry, 'onOpen', session);
    };
    // A failed open leaves the widget closed with its resources released.
    const rollback = async (error: unknown): Promise<never> => {
      session.opened = false;
      session.pending = false;
      const steps: Step[] = [];
      if (entry.session === session) {
        this.#endSession(entry, steps);
        this.#commit();
      } else {
        steps.push(() => this.#releaseSession(entry, session));
      }
      try {
        await runSteps(steps);
      } catch {
        // Already reported; keep the original error.
      }
      throw error;
    };

    let result: void | Promise<void>;
    try {
      result = entry.loaded ? run() : this.#load(entry).then(run);
    } catch (error) {
      return rollback(error);
    }
    if (!isThenable(result)) {
      session.ready = true;
      return;
    }

    session.pending = true;
    this.#commit();
    return result.then(() => {
      session.ready = true;
      session.pending = false;
      if (entry.session === session) this.#commit();
    }, rollback);
  }

  #deliverUpdate(entry: Entry, session: Session): void | Promise<void> {
    if (session.ended || !session.ready || session.delivered === session.payloadController) return;
    session.delivered = session.payloadController;
    return this.#invoke(entry, 'onUpdate', session);
  }

  #deliverActivate(entry: Entry, session: Session): void | Promise<void> {
    const due = () =>
      !session.ended && session.ready && this.#activeId === entry.info.id && session.activated !== session.period;
    const activate = () => {
      if (!due()) return;
      session.activated = session.period;
      return this.#invoke(entry, 'onActivate', session);
    };
    if (!due()) return;
    // An earlier period was never closed off: finish it before starting the new one.
    if (session.activated) return runSteps([() => this.#deliverDeactivate(entry, session), activate]);
    return activate();
  }

  #deliverDeactivate(entry: Entry, session: Session): void | Promise<void> {
    if (!session.activated) return;
    const stillCurrent =
      !session.ended && this.#activeId === entry.info.id && session.activated === session.period;
    if (stillCurrent) return;
    const retiring = session.activated;
    session.activated = undefined;
    return this.#invoke(entry, 'onDeactivate', session, retiring);
  }

  #deliverMinimize(entry: Entry, session: Session): void | Promise<void> {
    if (session.ended || !session.ready || session.minimized || entry.state !== 'minimized') return;
    session.minimized = true;
    return this.#invoke(entry, 'onMinimize', session);
  }

  #deliverRestore(entry: Entry, session: Session): void | Promise<void> {
    if (session.ended || !session.minimized || entry.state !== 'open') return;
    session.minimized = false;
    return this.#invoke(entry, 'onRestore', session);
  }

  #invoke(entry: Entry, hook: SessionHook, session: Session, period = session.period): void | Promise<void> {
    const fn = entry.hooks[hook];
    if (!fn) return;
    const widgetId = entry.info.id;
    const event: LifecycleEvent = {
      widgetId,
      context: this.context,
      payload: session.payload,
      signal: session.controller.signal,
      payloadSignal: session.payloadController.signal,
      activeSignal: period.signal,
      addCleanup: (cleanup) => {
        if (!session.ended) session.cleanups.push(cleanup);
        else this.#runLateCleanup(widgetId, cleanup);
      },
    };
    const signals = CANCELLED_BY[hook].map((name) => event[name]);
    return this.#guard(widgetId, hook, () => fn.call(entry.hooks, event), signals);
  }

  /** Reports hook failures. An `AbortError` is not one if any of `signals` aborted. */
  #guard(
    widgetId: string,
    hook: string,
    call: () => void | Promise<void>,
    signals: AbortSignal[] = [],
  ): void | Promise<void> {
    const fail = (error: unknown): void => {
      const cancelled = signals.some((signal) => signal.aborted);
      if (cancelled && (error as { name?: unknown } | null)?.name === 'AbortError') return;
      this.#report({ widgetId, hook, error });
      throw new WidgetError('LIFECYCLE_FAILED', `${hook} failed for "${widgetId}"`, widgetId, error);
    };
    try {
      const result = call();
      return isThenable(result) ? result.catch(fail) : undefined;
    } catch (error) {
      fail(error);
    }
  }

  #destroyEntry(entry: Entry): void | Promise<void> {
    if (!entry.initialized || !entry.hooks.onDestroy) return;
    entry.initialized = false;
    const widgetId = entry.info.id;
    return this.#guard(widgetId, 'onDestroy', () =>
      entry.hooks.onDestroy!({ widgetId, context: this.context }),
    );
  }
}

/**
 * Creates an independent widget manager. Safe to call in Node.js and during SSR.
 * `options.context` is required when `Context` does not admit `undefined`.
 */
export function createWidgetManager<Payloads extends object = Record<string, unknown>, Context = unknown>(
  options: WidgetManagerOptions<Context> & { context: Context },
): WidgetManager<Payloads, Context>;
export function createWidgetManager<Payloads extends object = Record<string, unknown>, Context = unknown>(
  ...args: undefined extends Context ? [options?: WidgetManagerOptions<Context>] : [never]
): WidgetManager<Payloads, Context>;
export function createWidgetManager(options: WidgetManagerOptions = {}): AnyWidgetManager {
  return new Manager(options) as unknown as AnyWidgetManager;
}
