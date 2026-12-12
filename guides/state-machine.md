# State machine

Each widget is `closed`, `open` or `minimized`. The **active** widget is tracked separately.

```text
            open                  minimize
  closed ─────────▶ open ───────────────────▶ minimized
     ▲               │ ▲                        │
     │     close     │ └──── restore / open ────┘
     └───────────────┘                          │
     ▲                       close              │
     └──────────────────────────────────────────┘
```

## Transition table

| State | `open` | `close` | `minimize` | `restore` | `activate` |
| --- | --- | --- | --- | --- | --- |
| closed | → open, active | no-op | no-op | no-op | no-op |
| open, inactive | → active | → closed | → minimized | no-op | → active |
| open, active | no-op ¹ | → closed | → minimized | no-op | no-op |
| minimized | → open, active | → closed | no-op | → open, active | no-op |

¹ With a payload, `onUpdate` runs and the call resolves `true`.

No-ops resolve `false` and run no hooks. `close` is a no-op when `closable: false`; `minimize` when `minimizable: false`; `open` and `restore` on a closed or minimized widget when `disabled`.

A closed widget whose earlier `load` is still running rejects `open` with `LOAD_IN_PROGRESS`.

## Invariants

- A closed or minimized widget is never active.
- At most one widget per manager is active.
- When the active widget is closed or minimized, no widget is active. Focus does not jump to another.

## Opening policies

Applied when a widget goes from closed or minimized to open.

| Policy | Guarantee | Other open widgets |
| --- | --- | --- |
| `exclusive` (default) | at most one widget is open | minimized |
| `group-exclusive` | at most one open widget per `group` | those with the same `group` are minimized. Widgets without a group are unrestricted. |
| `multiple` | none | untouched |

The guarantee is strict. If a widget that would have to be minimized has `minimizable: false`, the `open` or `restore` **rejects with `POLICY_CONFLICT`** and neither widget changes. The incumbent is never closed or bypassed, even if it is closable. Close it first.

`activate` never minimizes anything.

## Four kinds of "state"

| | Meaning | Owner |
| --- | --- | --- |
| Visibility | `closed` / `open` / `minimized` | core |
| Active | the one widget receiving interaction | core |
| Lifecycle | session in progress; `pending` while `load`/`onOpen` runs | core |
| Mounted | content exists in the DOM / React tree: open, or minimized with `keepAlive` | adapter |

A **session** starts on closed → open and ends on → closed. Minimizing does not end it: payload and cleanups are kept, whatever `keepAlive` says. `keepAlive: false` only discards the rendered content (and therefore component-local state).
