/** Application-owned mock. A real app wraps its GIS services the same way. */
export function createMapService() {
  let handlers: readonly string[] = [];
  const listeners = new Set<() => void>();
  const set = (next: string[]) => {
    handlers = next;
    listeners.forEach((l) => l());
  };
  return {
    enable: (name: string) => set([...handlers.filter((h) => h !== name), name]),
    disable: (name: string) => set(handlers.filter((h) => h !== name)),
    getHandlers: () => handlers,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type MapService = ReturnType<typeof createMapService>;
