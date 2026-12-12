import { createWidgetManager } from '@m.magd/widget-manager-core';
import type { AnyWidgetManager, WidgetDefinition, WidgetManager } from '@m.magd/widget-manager-core';

type Payloads = { order: { orderId: string }; search: string };
interface InterfacePayloads {
  draw: { color: string };
}
type Context = { log(message: string): void };
const context: Context = { log: () => {} };

export function strictRegistration() {
  const m = createWidgetManager<Payloads, Context>({ context });
  m.register({
    id: 'order',
    title: 't',
    onOpen: (e) => {
      const order: string | undefined = e.payload?.orderId;
      e.context.log(order ?? '');
      // @ts-expect-error payload of "order" has no such property
      void e.payload?.missing;
    },
    onUpdate: (e) => void e.payload?.orderId.toUpperCase(),
  });
  m.register({ id: 'search', title: 't', onOpen: (e) => void e.payload?.toUpperCase() });
  m.register({
    id: 'search',
    title: 't',
    load: async () => ({ onOpen: (e) => void e.payload?.toUpperCase() }),
  });

  const mismatched: WidgetDefinition<number, Context> = { id: 'order', title: 't' };
  const wrongHook = (e: { payload: number | undefined }) => void e.payload;
  // @ts-expect-error a hook typed for another payload cannot be registered under "order"
  m.register({ id: 'order', title: 't', onOpen: wrongHook });
  // @ts-expect-error a definition typed for another payload cannot be registered
  m.register({ ...mismatched, id: 'order' as const, onOpen: wrongHook });
  // @ts-expect-error unmapped id
  m.register({ id: 'unmapped', title: 't' });

  void m.open('order', { orderId: 'p' });
  void m.open('search', 'q');
  // @ts-expect-error wrong payload type
  void m.open('order', { orderId: 1 });
  // @ts-expect-error payload belongs to another widget
  void m.open('search', { orderId: 'p' });
  // @ts-expect-error unmapped id
  void m.open('unmapped');
  const payload: { orderId: string } | undefined = m.getWidget('order')?.payload;
  return payload;
}

export function interfacePayloadMap() {
  const m = createWidgetManager<InterfacePayloads>();
  m.register({ id: 'draw', title: 't', onOpen: (e) => void e.payload?.color });
  // @ts-expect-error unmapped id
  m.register({ id: 'other', title: 't' });
}

export function dynamicMode(ids: string[]) {
  const m = createWidgetManager();
  for (const id of ids) m.register({ id, title: id, onOpen: (e) => void e.payload });
  const typedHooks: WidgetDefinition<number> = { id: 'n', title: 't', onOpen: (e) => void e.payload?.toFixed() };
  m.register(typedHooks);
  void m.open('anything', { free: true });
}

export function contextRequirement() {
  createWidgetManager<Payloads, Context>({ context });
  createWidgetManager<Payloads, Context | undefined>();
  createWidgetManager<Payloads>();
  createWidgetManager({ policy: 'multiple' });
  const inferred = createWidgetManager({ context });
  inferred.context.log('');
  // @ts-expect-error a declared context type must be provided
  createWidgetManager<Payloads, Context>();
  // @ts-expect-error a declared context type must be provided
  createWidgetManager<Payloads, Context>({ policy: 'multiple' });
  // @ts-expect-error context of the wrong shape
  createWidgetManager<Payloads, Context>({ context: { log: 1 } });
}

export function explicitEmptyContext() {
  const none: null = createWidgetManager({ context: null }).context;
  createWidgetManager<Payloads, Context | null>({ context: null });
  const optional = createWidgetManager<Payloads, Context | undefined>({ context: undefined });
  // @ts-expect-error an omitted or undefined context must be checked before use
  optional.context.log('');
  // @ts-expect-error `null` is admitted but must still be passed
  createWidgetManager<Payloads, Context | null>();
  return none;
}

export function metadataUpdates() {
  const m = createWidgetManager<Payloads, Context>({ context });
  const changed: boolean = m.updateWidget('order', {
    title: 't',
    icon: undefined,
    badge: 3,
    tooltip: 'tip',
    showInMenu: false,
    disabled: true,
  });
  // @ts-expect-error unmapped id
  m.updateWidget('unmapped', {});
  // @ts-expect-error identity cannot change
  m.updateWidget('order', { id: 'search' });
  // @ts-expect-error grouping cannot change
  m.updateWidget('order', { group: 'g' });
  // @ts-expect-error lifecycle hooks cannot change
  m.updateWidget('order', { onOpen: () => {} });
  // @ts-expect-error behaviour cannot change
  m.updateWidget('order', { behavior: { closable: false } });
  return changed;
}

export function managerAssignability() {
  const typed: AnyWidgetManager = createWidgetManager<Payloads, Context>({ context });
  const plain: WidgetManager = createWidgetManager();
  // @ts-expect-error a number is not a manager
  const wrong: AnyWidgetManager = 42;
  return [typed, plain, wrong];
}
