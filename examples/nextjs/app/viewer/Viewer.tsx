'use client';

import { createWidgetManager } from '@m.magd/widget-manager-core';
import { WidgetDock, WidgetHost, WidgetMenu, WidgetProvider } from '@m.magd/widget-manager-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { lazy, useState } from 'react';
import { createMapService, type MapService } from './mapService';

// Browser-only code never runs on the server.
const MockMap = dynamic(() => import('./MockMap'), { ssr: false });

// Each widget is its own chunk, fetched when first opened.
const components = {
  search: lazy(() => import('./widgets/Search')),
  drawing: lazy(() => import('./widgets/Tools')),
  measurement: lazy(() => import('./widgets/Tools')),
  'order-details': lazy(() => import('./widgets/Order')),
};

const labels = {
  menu: 'الأدوات',
  dock: 'الأدوات المصغرة',
  minimize: 'تصغير',
  close: 'إغلاق',
  resize: 'تغيير العرض',
  loading: 'جارٍ التحميل…',
};

// Application-supplied icons; the library only passes the widget's `icon` name through.
const glyphs: Record<string, string> = { search: '⌕', drawing: '✎', measurement: '↔', order: '≡' };
const renderIcon = (widget: { icon: string | undefined }) => (
  <span className="mwm-icon" aria-hidden="true">
    {glyphs[widget.icon ?? '']}
  </span>
);

function createViewerManager(mapService: MapService) {
  const manager = createWidgetManager({ context: { mapService } });
  const tool = (id: string, title: string, order: number) =>
    manager.register({
      id,
      title,
      icon: id,
      order,
      onActivate: ({ context }) => context.mapService.enable(id),
      onDeactivate: ({ context }) => context.mapService.disable(id),
    });
  manager.register({
    id: 'search',
    title: 'البحث المكاني',
    icon: 'search',
    order: 1,
    layout: { width: 420, minWidth: 320, maxWidth: 800, resizable: true },
  });
  tool('drawing', 'الرسم', 2);
  tool('measurement', 'القياس', 3);
  manager.register({ id: 'order-details', title: 'تفاصيل الطلب', icon: 'order', order: 4 });
  return manager;
}

export default function Viewer({ serverWidgets }: { serverWidgets: number }) {
  // Per component instance: nothing is shared between server requests.
  const [mapService] = useState(createMapService);

  return (
    <WidgetProvider createManager={() => createViewerManager(mapService)} dir="rtl" labels={labels} renderIcon={renderIcon}>
      <div className="viewer" data-server-widgets={serverWidgets}>
        <WidgetMenu />
        <WidgetHost components={components} />
        <main className="map">
          <Link href="/">الصفحة الرئيسية</Link>
          <MockMap service={mapService} />
          <WidgetDock />
        </main>
      </div>
    </WidgetProvider>
  );
}
