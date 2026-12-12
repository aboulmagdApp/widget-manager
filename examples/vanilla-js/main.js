import { createWidgetManager } from '@m.magd/widget-manager-core';
import { createWidgetUI } from '@m.magd/widget-manager-dom';
import '@m.magd/widget-manager-dom/styles.css';
import './style.css';

// Application-owned service, injected as context. A real app passes its GIS services here.
function createMockMapService(onChange) {
  const handlers = new Set();
  return {
    enable: (name) => (handlers.add(name), onChange([...handlers])),
    disable: (name) => (handlers.delete(name), onChange([...handlers])),
  };
}

const output = document.querySelector('#handlers');
const mapService = createMockMapService((list) => (output.textContent = list.join(', ') || 'none'));
const manager = createWidgetManager({ context: { mapService } });

/** A map tool holds its handler only while active. */
const mapTool = (id, title, order) => ({
  id,
  title,
  order,
  onActivate: ({ context }) => context.mapService.enable(id),
  onDeactivate: ({ context }) => context.mapService.disable(id),
});

manager.register({
  id: 'search',
  title: 'البحث',
  order: 1,
  tooltip: 'البحث برقم الطلب',
  layout: { width: 380, minWidth: 320, maxWidth: 800, resizable: true },
});
manager.register(mapTool('drawing', 'الرسم', 2));
manager.register(mapTool('measurement', 'القياس', 3));
manager.register({ id: 'order-details', title: 'تفاصيل الطلب', order: 4 });

/** Builds an element with text content only (never innerHTML). */
function h(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const toolRenderer = (names) => ({ body }) => {
  body.append(h('div', { className: 'row' }, ...names.map((n) => h('button', { type: 'button' }, n))));
};

const ui = createWidgetUI({
  manager,
  menu: document.querySelector('#menu'),
  panels: document.querySelector('#panels'),
  dock: document.querySelector('#dock'),
  dir: 'rtl',
  labels: { menu: 'الأدوات', dock: 'الأدوات المصغرة', minimize: 'تصغير', close: 'إغلاق', resize: 'تغيير العرض' },
  renderers: {
    search: ({ body, footer, signal }) => {
      const input = h('input', { type: 'search', placeholder: 'رقم الطلب', ariaLabel: 'رقم الطلب' });
      const button = h('button', { type: 'button' }, 'عرض الطلب');
      button.addEventListener(
        'click',
        // Widget-to-widget communication with a payload.
        () => manager.open('order-details', { orderId: input.value || '101' }),
        { signal },
      );
      body.append(h('div', { className: 'row' }, input, button));
      footer.append('نتائج تجريبية');
    },
    drawing: toolRenderer(['نقطة', 'خط', 'مضلع']),
    measurement: toolRenderer(['مساحة', 'مسافة']),
    'order-details': ({ widget, body }) => {
      const text = h('p', { id: 'order-text' });
      const show = (w) => (text.textContent = `الطلب رقم: ${w.payload?.orderId ?? '—'}`);
      show(widget);
      body.append(text);
      return { update: show };
    },
  },
});

let selections = 0;
document.querySelector('#order').addEventListener('click', () => {
  manager.updateWidget('order-details', { badge: ++selections });
  manager.open('order-details', { orderId: '777' });
});

document.querySelector('#teardown').addEventListener('click', async () => {
  await manager.destroy(); // runs onDeactivate/onClose, releasing map handlers
  ui.destroy();
});
