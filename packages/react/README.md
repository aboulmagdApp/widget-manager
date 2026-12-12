# @m.magd/widget-manager-react

Provider, hooks and components for React 18+ and the Next.js App Router.

```sh
npm install @m.magd/widget-manager-core @m.magd/widget-manager-react
```

```tsx
import { createWidgetManager } from '@m.magd/widget-manager-core';
import { WidgetContent, WidgetHost, WidgetMenu, WidgetProvider } from '@m.magd/widget-manager-react';
import '@m.magd/widget-manager-react/styles.css';

function createManager() {
  const manager = createWidgetManager();
  manager.register({ id: 'search', title: 'Search' });
  return manager;
}

const components = { search: () => <WidgetContent>Search form</WidgetContent> };

export const Viewer = () => (
  <WidgetProvider createManager={createManager}>
    <WidgetMenu />
    <WidgetHost components={components} />
  </WidgetProvider>
);
```

ES modules only, with TypeScript declarations. Documentation and examples: [widget-manager](https://github.com/YOUR-GITHUB-USERNAME/widget-manager#readme).

## License

MIT
