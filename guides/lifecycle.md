# Lifecycle

All hooks are optional and may be sync or async.

| Hook | Runs | Typical use |
| --- | --- | --- |
| `onOpen` | once per session | create resources |
| `onUpdate` | a new payload for an initialized session | load the new data |
| `onActivate` | widget becomes active | attach map handlers |
| `onDeactivate` | widget stops being active | detach map handlers |
| `onMinimize` | open → minimized | pause work |
| `onRestore` | minimized → open | resume work |
| `onClose` | once per session | tear down |
| `onDestroy` | `unregister` / `destroy`, if ever opened | release widget-level resources |

## Order

| Operation | Calls |
| --- | --- |
| open A | `A.onOpen` → `A.onActivate` |
| open B while A is active (exclusive) | `A.onDeactivate` → `A.onMinimize` → `B.onOpen` → `B.onActivate` |
| restore A while B is active | `B.onDeactivate` → `B.onMinimize` → `A.onRestore` → (`A.onUpdate`) → `A.onActivate` |
| close active A | `A.onDeactivate` → `A.onClose` → A's cleanups (last registered first) |
| `destroy()` | close each session (active first) → `onDestroy` for each |

Within one operation each hook is awaited before the next. Synchronous hooks run synchronously.

**Initialization comes first.** Until `onOpen` has succeeded, no `onUpdate`, `onActivate`, `onMinimize` or `onRestore` is delivered. When it succeeds, the widget catches up with its *current* state: the latest payload (`onUpdate`), then `onMinimize` if it is minimized, or `onActivate` if it is active. Intermediate states that no longer apply are skipped. `onClose` is the exception: it can run while `onOpen` is still pending.

## Hook argument

```ts
{ widgetId, context, payload, signal, payloadSignal, activeSignal, addCleanup }
```

(`onDestroy` receives only `widgetId` and `context`.)

## Three lifetimes

| Signal | Aborted when | Own with it |
| --- | --- | --- |
| `signal` | the session closes | layers, subscriptions, anything kept while minimized |
| `payloadSignal` | a newer payload arrives, or the session closes | requests for that payload |
| `activeSignal` | the widget stops being active (switched away, minimized, closed) | draw tools, click handlers |

Each activation gets a new `activeSignal`. `onDeactivate` always receives the aborted signal of the period that is ending, even if the widget has already been activated again. In other hooks that run while the widget is not active it is already aborted. An async `onActivate` that resumes after the user has moved on sees `activeSignal.aborted`, even if the widget has since been activated again.

See [resource-ownership.md](resource-ownership.md) for the pattern to follow with map services.

## What the library guarantees, and what your code must do

| The manager guarantees | Your hooks must |
| --- | --- |
| signals are aborted synchronously with the state change | pass them to cancellable work, or check `aborted` after every `await` |
| cleanups registered with `addCleanup` run once; registered late, they run immediately | register a cleanup in the same tick as acquiring the resource |
| a closed, replaced or destroyed session cannot change manager state | not write to your own services after your signal aborted |
| after `destroy()` is called, no new session or controller can be created | not rely on `open` from a teardown hook |

The manager **cannot stop code that ignores cancellation**, and cannot release resources you did not register.

## Calling the manager from hooks

Allowed from any hook, cleanup, `load`, subscriber or event handler, and safe to `await`: `open`, `close`, `minimize`, `restore`, `activate`, `unregister`. There is no operation queue, and **a returned promise waits only for the hooks that call itself invokes**, never for work another call started. So these do not deadlock:

- `onOpen` awaiting `open()` of its own widget (resolves `false`, or `true` with a payload that is delivered after `onOpen`);
- hooks of two widgets operating on each other.

Two calls are refused rather than allowed to wait on themselves:

- `destroy()` from `onClose`, a cleanup or any other point of an unfinished `close` or `unregister` rejects with `TEARDOWN_IN_PROGRESS`;
- reopening a widget that was closed while its `load` is still running rejects with `LOAD_IN_PROGRESS`.

During `destroy()`:

| Call | Result |
| --- | --- |
| `open`, `close`, `minimize`, `restore`, `activate`, `unregister` | rejects with `DESTROYED` |
| `register` | throws `DESTROYED` |
| `destroy()` again | rejects with `DESTROY_IN_PROGRESS` |

### `destroy()` and unfinished closes

`destroy()` also rejects with `TEARDOWN_IN_PROGRESS`, changing nothing, while any `close`, `unregister`, failed-open rollback or late cleanup is still releasing resources. Otherwise it could report completion before those resources were released. Await the outstanding call, then call `destroy()` again:

```ts
const closing = manager.close('report');
// ...
await closing.catch(() => {});
await manager.destroy();
```

If every close hook and cleanup is synchronous, nothing is ever outstanding after `close()` returns. When a React provider unmounts with teardown still pending, it unregisters the remaining widgets and destroys its manager once teardown settles.

### Calls during `destroy()`

A teardown hook that awaits `destroy()` would be waiting for itself, so it is refused. If a hook lets that rejection escape, it is reported like any hook failure and the first `destroy()` rejects with `LIFECYCLE_FAILED`; teardown still completes. After teardown has finished, `destroy()` resolves.

Code that needs to know when teardown ends must keep the promise from the first call.

A hook that unconditionally triggers itself (an `onUpdate` that always sends a new payload) loops forever; the manager does not detect this.

## Concurrency and cancellation

State changes immediately; hooks follow. Operations are not queued behind slow hooks.

- Closing aborts all three signals at once. Subscribers and events are notified only after every signal of that change has aborted, including changes made by abort listeners.
- A new payload is installed before the old `payloadSignal` fires, so a payload sent from an abort listener is the newer one and wins.
- Obsolete hooks are skipped: a widget closed during its load never gets `onOpen` or `onActivate`.
- An `AbortError` is ignored when it comes from cancelled work: `onOpen` (session closed or payload replaced), `onUpdate` (payload replaced or closed), `onActivate` and `onRestore` (payload replaced or no longer active), `onMinimize` (closed). From `onDeactivate`, `onClose`, `onDestroy` or a cleanup it is a failure like any other, because their signals are aborted by design.
- Calling `open` again while `onOpen` is pending does not run it twice. The second call resolves at once; use `pending` in the snapshot, or keep the first promise, to wait for initialization.
- A hook that never settles keeps the rest of *its own operation* waiting (including `destroy()`, if it is a teardown hook). State and signals are already updated, and other operations are unaffected. The manager imposes no timeouts.

## Failures

| Failing | Result |
| --- | --- |
| `load` or `onOpen` | widget goes back to `closed`, cleanups run, `onClose` is not called, promise rejects |
| any other hook or cleanup | the state change **stands**, remaining hooks and cleanups still run, promise rejects |

Every failure is also reported to `onError` and the `error` event. The built-in UIs rely on that and do not surface rejections themselves.

## Error reporting

Errors from services often carry request URLs, tokens or personal data. The default handler therefore logs only the widget id, hook and error type. To get details, provide `onError` and redact there:

```ts
const manager = createWidgetManager({
  onError: ({ widgetId, hook, error }) => {
    telemetry.report({ widgetId, hook, name: error instanceof Error ? error.name : 'unknown' });
  },
});
```

Do not forward `error` wholesale to logs unless you control what it contains. `createWidgetUI` has its own `onError` option for renderer failures. In React, errors thrown while rendering are caught by the widget's error boundary, and React itself logs them; use `createRoot`'s `onCaughtError` (React 19) to control that.
