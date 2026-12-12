import { createWidgetManager } from '@m.magd/widget-manager-core';
import {
  WidgetContent,
  WidgetDock,
  WidgetFooter,
  WidgetHost,
  WidgetMenu,
  WidgetProvider,
  WidgetShell,
  useActiveWidgetId,
  useWidgetManager,
  useWidgets,
} from '@m.magd/widget-manager-react';
import type { WidgetComponentProps } from '@m.magd/widget-manager-react';
import '@m.magd/widget-manager-react/styles.css';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

type Payloads = {
  search: undefined;
  drawing: undefined;
  measurement: undefined;
  'order-details': { orderId: string };
};

// Two groups: map tools replace each other, information widgets stay beside them.
function createManager() {
  const manager = createWidgetManager<Payloads>({ policy: 'group-exclusive' });
  manager.register({
    id: 'search',
    title: 'Search',
    group: 'info',
    order: 1,
    layout: { width: 360, minWidth: 320, maxWidth: 640, resizable: true },
  });
  manager.register({ id: 'drawing', title: 'Drawing', group: 'tools', order: 2 });
  manager.register({ id: 'measurement', title: 'Measurement', group: 'tools', order: 3 });
  manager.register({ id: 'order-details', title: 'Order details', group: 'details', order: 4 });
  return manager;
}

function Search() {
  const manager = useWidgetManager<Payloads>();
  const [query, setQuery] = useState('');
  return (
    <>
      <WidgetContent>
        <input aria-label="Order number" value={query} onChange={(e) => setQuery(e.target.value)} />{' '}
        <button
          onClick={() => {
            manager.updateWidget('order-details', { badge: 'new' });
            void manager.open('order-details', { orderId: query || '101' });
          }}
        >
          Show order
        </button>
      </WidgetContent>
      <WidgetFooter>Your text survives minimize and restore.</WidgetFooter>
    </>
  );
}

function Tool({ widgetId }: WidgetComponentProps) {
  const [count, setCount] = useState(0);
  return (
    <WidgetContent>
      <button onClick={() => setCount(count + 1)}>
        {widgetId} clicks: {count}
      </button>
    </WidgetContent>
  );
}

function Order({ payload }: WidgetComponentProps<Payloads['order-details']>) {
  return <WidgetContent>Details for order {payload?.orderId ?? '—'}</WidgetContent>;
}

const components = { search: Search, drawing: Tool, measurement: Tool, 'order-details': Order };

/** Hooks in use. */
function Status() {
  const widgets = useWidgets();
  const active = useActiveWidgetId();
  return (
    <p data-testid="status">
      Active: {active ?? 'none'} · Open: {widgets.filter((w) => w.state === 'open').length}
    </p>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WidgetProvider createManager={createManager}>
      <div className="viewer">
        <WidgetMenu />
        <WidgetHost
          components={components}
          // Custom rendering for one widget; the others use the shared shell.
          renderShell={(widget, content) =>
            widget.id === 'measurement' ? (
              <WidgetShell widget={widget} className="custom">
                {content}
              </WidgetShell>
            ) : (
              <WidgetShell widget={widget}>{content}</WidgetShell>
            )
          }
        />
        <div className="side">
          <Status />
          <WidgetDock />
        </div>
      </div>
    </WidgetProvider>
  </StrictMode>,
);
