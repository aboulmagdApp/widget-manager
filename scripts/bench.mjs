// Core operation timings. Run `npm run build` first.
import { performance } from 'node:perf_hooks';
import { createWidgetManager } from '../packages/core/dist/index.js';

for (const count of [10, 100, 1000]) {
  const manager = createWidgetManager();
  let start = performance.now();
  for (let i = 0; i < count; i++) manager.register({ id: `w${i}`, title: `Widget ${i}` });
  const registerMs = performance.now() - start;
  manager.subscribe((s) => s.widgets.length);

  const times = [];
  for (let i = 0; i < 2000; i++) {
    const id = `w${i % count}`;
    start = performance.now();
    await manager.open(id); // exclusive: also minimizes the previous one
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const at = (q) => times[Math.floor(q * (times.length - 1))].toFixed(3);
  console.log(
    `${String(count).padStart(4)} widgets: register all ${registerMs.toFixed(1)} ms; open() median ${at(0.5)} ms, p99 ${at(0.99)} ms, max ${at(1)} ms`,
  );
  await manager.destroy();
}
