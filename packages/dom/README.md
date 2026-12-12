# @m.magd/widget-manager-dom

Toolbar, panels and dock for plain JavaScript, with keyboard navigation and RTL/LTR support.

```sh
npm install @m.magd/widget-manager-core @m.magd/widget-manager-dom
```

```js
import { createWidgetManager } from '@m.magd/widget-manager-core';
import { createWidgetUI } from '@m.magd/widget-manager-dom';
import '@m.magd/widget-manager-dom/styles.css';

const manager = createWidgetManager();
manager.register({ id: 'search', title: 'Search' });

createWidgetUI({
  manager,
  menu: document.querySelector('#menu'),
  panels: document.querySelector('#panels'),
  renderers: { search: ({ body }) => body.append('Search form') },
});
```

ES modules only, with TypeScript declarations. Documentation and examples: [widget-manager](https://github.com/YOUR-GITHUB-USERNAME/widget-manager#readme).

## License

MIT
