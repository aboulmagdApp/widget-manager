'use client';

import { useSyncExternalStore } from 'react';
import type { MapService } from './mapService';

export default function MockMap({ service }: { service: MapService }) {
  const handlers = useSyncExternalStore(service.subscribe, service.getHandlers, service.getHandlers);
  return (
    <div>
      {/* Reading window is safe here: this module is loaded with ssr: false. */}
      <p>خريطة وهمية — عرض {window.innerWidth}px</p>
      <p>
        Map handlers: <output data-testid="handlers">{handlers.join(', ') || 'none'}</output>
      </p>
    </div>
  );
}
