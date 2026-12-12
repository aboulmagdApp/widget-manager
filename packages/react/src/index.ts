'use client';

// Named re-exports only: Next.js rejects `export *` across a client boundary.
export { WidgetProvider } from './providers/WidgetProvider.js';
export type { WidgetLabels, WidgetProviderProps } from './providers/WidgetProvider.js';
export { useActiveWidgetId, useWidgetManager, useWidgets, useWidgetState } from './hooks/index.js';
export { WidgetHost } from './components/WidgetHost.js';
export type { WidgetComponentProps, WidgetComponents, WidgetHostProps } from './components/WidgetHost.js';
export { WidgetContent, WidgetFooter, WidgetHeader, WidgetShell } from './components/WidgetShell.js';
export type { WidgetShellProps } from './components/WidgetShell.js';
export { WidgetMenu } from './components/WidgetMenu.js';
export type { WidgetMenuProps } from './components/WidgetMenu.js';
export { WidgetDock } from './components/WidgetDock.js';
export type { WidgetDockProps } from './components/WidgetDock.js';
export { WidgetIcon } from './components/WidgetIcon.js';
