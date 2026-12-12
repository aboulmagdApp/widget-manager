// Resource-ownership pattern for map tools, shown against a mock service.
import type { WidgetDefinition } from '@m.magd/widget-manager-core';

export interface Handle {
  remove(): void;
}

export interface MockMap {
  createLayer(): Handle;
  onClick(handler: () => void): Handle;
  loadShapes(orderId: string, signal: AbortSignal): Promise<string[]>;
  show(shapes: string[]): void;
}

export const drawingWidget = {
  id: 'drawing' as const,
  title: 'Drawing',

  async onOpen({ context, payload, payloadSignal, addCleanup }) {
    // Session-owned: register the release in the same tick as the acquisition.
    const layer = context.map.createLayer();
    addCleanup(() => layer.remove());
    if (payload) await show(context.map, payload, payloadSignal);
  },

  async onUpdate({ context, payload, payloadSignal }) {
    if (payload) await show(context.map, payload, payloadSignal);
  },

  // Active-only: tied to activeSignal, so switching away, minimizing and closing all release it.
  onActivate({ context, activeSignal }) {
    if (activeSignal.aborted) return;
    const click = context.map.onClick(() => {});
    activeSignal.addEventListener('abort', () => click.remove(), { once: true });
  },
} satisfies WidgetDefinition<{ orderId: string }, { map: MockMap }>;

// Payload-owned: a newer payload or a close cancels the request.
async function show(map: MockMap, { orderId }: { orderId: string }, signal: AbortSignal) {
  const shapes = await map.loadShapes(orderId, signal);
  // The service may ignore the signal, so check again after every await.
  if (!signal.aborted) map.show(shapes);
}
