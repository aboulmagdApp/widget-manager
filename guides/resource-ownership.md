# Resource ownership for GIS widgets

Every resource belongs to exactly one lifetime. Acquire it with that lifetime's signal or cleanup, and nothing else needs to remember to release it.

| Resource | Lifetime | Release with |
| --- | --- | --- |
| graphics layer, extent subscription | session | `addCleanup` |
| query for the current order | payload | `payloadSignal` |
| draw tool, map click handler | active period | `activeSignal` |

A complete example against a mock map service: [`examples/patterns/drawing-widget.ts`](../examples/patterns/drawing-widget.ts). Its behaviour is tested in `packages/core/tests/resource-ownership.test.ts`.

## Rules

1. **Register the cleanup immediately after acquiring**, before any `await`. If the session already ended, `addCleanup` runs it at once.
2. **After every `await`, check the signal** that covers what you are about to do. Services may ignore cancellation and complete late.
3. **If an acquisition is itself async**, register as soon as it resolves:

   ```ts
   onOpen: async ({ context, addCleanup }) => {
     const view = await context.map.createView();
     addCleanup(() => view.destroy()); // runs immediately if closed meanwhile
   };
   ```

4. **Keep handles in the hook's closure**, not in widget-level or module-level variables. A late, stale session then cannot release the handle of the session that replaced it.
5. **Active-only handlers hang off `activeSignal`:**

   ```ts
   onActivate: ({ context, activeSignal }) => {
     if (activeSignal.aborted) return;
     const click = context.map.onClick(draw);
     activeSignal.addEventListener('abort', () => click.remove(), { once: true });
   };
   ```

   Minimizing, switching widgets, closing and `destroy()` all release it, and the next activation attaches exactly one new handler.

## Who is responsible

The manager owns sessions, their `AbortController`s and the order of cleanup calls. Your application owns the services, and whatever it does not tie to a signal or `addCleanup`.
