# @m.magd/widget-manager-core

Headless, framework-agnostic widget manager: registry, state, opening policies and lifecycle. No runtime dependencies.

```sh
npm install @m.magd/widget-manager-core
```

```js
import { createWidgetManager } from '@m.magd/widget-manager-core';

const manager = createWidgetManager();
manager.register({ id: 'search', title: 'Search' });
await manager.open('search');
```

ES modules only, with TypeScript declarations. Documentation and examples: [widget-manager](https://github.com/YOUR-GITHUB-USERNAME/widget-manager#readme).

## License

MIT
