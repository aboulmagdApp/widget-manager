'use client';

import { WidgetContent, type WidgetComponentProps } from '@m.magd/widget-manager-react';

export default function Tools({ widgetId }: WidgetComponentProps) {
  const names = widgetId === 'drawing' ? ['نقطة', 'خط', 'مضلع'] : ['مساحة', 'مسافة'];
  return (
    <WidgetContent>
      {names.map((n) => (
        <button key={n}>{n}</button>
      ))}
    </WidgetContent>
  );
}
