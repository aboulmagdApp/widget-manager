import { describe, expect, it } from 'vitest';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import { drawingWidget, type MockMap } from '../../../examples/patterns/drawing-widget.js';
import { deferred } from './helpers.js';

function mockMap() {
  const layers = new Set<number>();
  const handlers = new Set<number>();
  const shown: string[] = [];
  const requests = new Map<string, ReturnType<typeof deferred>>();
  let ids = 0;
  const handle = (set: Set<number>) => {
    const id = ++ids;
    set.add(id);
    return { remove: () => void set.delete(id) };
  };
  const map: MockMap = {
    createLayer: () => handle(layers),
    onClick: () => handle(handlers),
    // Deliberately ignores the signal, like a service without cancellation support.
    loadShapes: async (orderId) => {
      const request = deferred();
      requests.set(orderId, request);
      await request.promise;
      return [orderId];
    },
    show: (shapes) => void shown.push(...shapes),
  };
  return { map, layers, handlers, shown, requests };
}

function setup() {
  const gis = mockMap();
  const manager = createWidgetManager<{ drawing: { orderId: string }; other: undefined }, { map: MockMap }>({
    context: { map: gis.map },
  });
  manager.register(drawingWidget);
  manager.register({ id: 'other', title: 'Other' });
  return { ...gis, manager };
}

describe('GIS resource ownership pattern', () => {
  it('minimizing releases active-only handlers and keeps session resources', async () => {
    const { manager, layers, handlers } = setup();
    await manager.open('drawing');
    expect([layers.size, handlers.size]).toEqual([1, 1]);
    await manager.minimize('drawing');
    expect([layers.size, handlers.size]).toEqual([1, 0]);
  });

  it('restoring does not duplicate handlers', async () => {
    const { manager, layers, handlers } = setup();
    await manager.open('drawing');
    for (let i = 0; i < 3; i++) {
      await manager.open('other');
      expect(handlers.size).toBe(0);
      await manager.restore('drawing');
      expect(handlers.size).toBe(1);
    }
    expect(layers.size).toBe(1);
  });

  it('closing releases session resources', async () => {
    const { manager, layers, handlers } = setup();
    await manager.open('drawing');
    await manager.close('drawing');
    expect([layers.size, handlers.size]).toEqual([0, 0]);
  });

  it('a stale session finishing late cannot touch the replacement session', async () => {
    const { manager, layers, handlers, shown, requests } = setup();
    const stale = manager.open('drawing', { orderId: 'old' });
    await manager.close('drawing');
    const current = manager.open('drawing', { orderId: 'new' });
    const [layer] = layers;
    requests.get('old')!.resolve();
    await stale;

    expect(shown).toEqual([]);
    expect([...layers]).toEqual([layer]);
    requests.get('new')!.resolve();
    await current;
    expect(shown).toEqual(['new']);
    expect([layers.size, handlers.size]).toEqual([1, 1]);
  });

  it('a superseded payload request is ignored when it completes last', async () => {
    const { manager, shown, requests } = setup();
    const opening = manager.open('drawing');
    await opening;
    const first = manager.open('drawing', { orderId: 'a' });
    const second = manager.open('drawing', { orderId: 'b' });
    requests.get('b')!.resolve();
    await second;
    requests.get('a')!.resolve();
    await first;

    expect(shown).toEqual(['b']);
  });

  it('destroy leaves no sessions or resources', async () => {
    const { manager, layers, handlers } = setup();
    await manager.open('drawing');
    await manager.destroy();

    expect(manager.getSnapshot()).toMatchObject({ widgets: [], activeWidgetId: null });
    expect([layers.size, handlers.size]).toEqual([0, 0]);
  });
});
