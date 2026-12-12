import { createWidgetManager } from '@m.magd/widget-manager-core';
import { WidgetProvider } from '@m.magd/widget-manager-react';

const typed = createWidgetManager<{ order: { orderId: string } }, { name: string }>({ context: { name: 'x' } });

export const valid = (
  <>
    <WidgetProvider manager={typed} />
    <WidgetProvider manager={createWidgetManager()} />
    <WidgetProvider createManager={() => typed} />
    <WidgetProvider />
  </>
);

export const invalid = (
  <>
    {/* @ts-expect-error a number is not a manager */}
    <WidgetProvider manager={42} />
    {/* @ts-expect-error an arbitrary object is not a manager */}
    <WidgetProvider manager={{ open: () => {} }} />
    {/* @ts-expect-error the factory must return a manager */}
    <WidgetProvider createManager={() => 'nope'} />
  </>
);
