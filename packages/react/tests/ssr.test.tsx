// Runs in the default Node environment: no window, no document.
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createWidgetManager } from '@m.magd/widget-manager-core';
import { WidgetDock, WidgetHost, WidgetMenu, WidgetProvider } from '@m.magd/widget-manager-react';

describe('server rendering', () => {
  it('renders without browser globals, with a fresh manager per render', () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
    let created = 0;
    const createManager = () => {
      created++;
      const manager = createWidgetManager();
      manager.register({ id: 'a', title: 'البحث المكاني' });
      return manager;
    };
    const tree = () => (
      <WidgetProvider createManager={createManager} dir="rtl">
        <WidgetMenu />
        <WidgetHost components={{}} />
        <WidgetDock />
      </WidgetProvider>
    );
    const first = renderToString(tree());
    const second = renderToString(tree());
    expect(first).toContain('البحث المكاني');
    expect(first).toContain('dir="rtl"');
    expect(second).toBe(first);
    expect(created).toBe(2);
  });
});
