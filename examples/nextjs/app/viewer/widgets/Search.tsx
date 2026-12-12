'use client';

import { WidgetContent, WidgetFooter, useWidgetManager } from '@m.magd/widget-manager-react';
import { useState } from 'react';

const TABS = ['برقم الطلب', 'بالحالة'] as const;

export default function Search() {
  const manager = useWidgetManager();
  const [tab, setTab] = useState<(typeof TABS)[number]>(TABS[0]);
  const [query, setQuery] = useState('');
  return (
    <>
      {/* Optional tabs are ordinary widget content. */}
      <div className="mwm-tabs tabs" role="tablist">
        {TABS.map((name) => (
          <button key={name} role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </div>
      <WidgetContent role="tabpanel">
        <input aria-label={tab} placeholder={tab} value={query} onChange={(e) => setQuery(e.target.value)} />{' '}
        <button onClick={() => manager.open('order-details', { orderId: query || '101' })}>عرض الطلب</button>
      </WidgetContent>
      <WidgetFooter>نتائج تجريبية</WidgetFooter>
    </>
  );
}
