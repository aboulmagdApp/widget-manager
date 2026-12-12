import type { WidgetLayout } from '@m.magd/widget-manager-core';

const KEY_STEP = 16;
const DEFAULT_MIN_WIDTH = 240;

/**
 * Makes a mounted panel resizable from its inline-end edge, by pointer or keyboard.
 * `saved` is the width the user chose earlier in this session.
 */
export function addResizeHandle(
  panel: HTMLElement,
  layout: Readonly<WidgetLayout>,
  label: string,
  saved: number | undefined,
  onResize: (width: number) => void,
  signal: AbortSignal,
): void {
  const doc = panel.ownerDocument;
  const handle = doc.createElement('div');
  handle.className = 'mwm-resize';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-label', label);

  const limits = () => {
    const available =
      panel.parentElement?.parentElement?.clientWidth ||
      doc.documentElement.clientWidth ||
      doc.defaultView!.innerWidth;
    const max = Math.min(layout.maxWidth ?? Infinity, available);
    return { min: Math.min(layout.minWidth ?? DEFAULT_MIN_WIDTH, max), max };
  };
  const current = () => panel.offsetWidth || parseFloat(panel.style.width) || limits().min;
  const describe = () => {
    const { min, max } = limits();
    handle.setAttribute('aria-valuemin', String(min));
    handle.setAttribute('aria-valuemax', String(max));
    handle.setAttribute('aria-valuenow', String(Math.round(current())));
  };
  const resize = (requested: number) => {
    const { min, max } = limits();
    let width = Math.round(Math.min(max, Math.max(min, requested)));
    panel.style.width = `${width}px`;
    // The surrounding layout may allow less than the computed limit.
    if (panel.offsetWidth && panel.offsetWidth < width) {
      width = panel.offsetWidth;
      panel.style.width = `${width}px`;
    }
    describe();
    onResize(width);
  };
  const direction = () => ((panel.closest('[dir]')?.getAttribute('dir') ?? doc.dir) === 'rtl' ? -1 : 1);

  panel.dataset.resizable = 'true';
  panel.style.boxSizing = 'border-box';
  if (saved !== undefined) panel.style.width = `${saved}px`;
  else if (typeof layout.width === 'number') {
    const { minWidth = DEFAULT_MIN_WIDTH, maxWidth = Infinity } = layout;
    panel.style.width = `${Math.min(maxWidth, Math.max(minWidth, layout.width))}px`;
  }
  panel.append(handle);
  describe();

  handle.addEventListener('focus', describe, { signal });
  handle.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'ArrowRight') resize(current() + KEY_STEP * direction());
      else if (event.key === 'ArrowLeft') resize(current() - KEY_STEP * direction());
      else if (event.key === 'Home') resize(limits().min);
      else if (event.key === 'End') resize(limits().max);
      else return;
      event.preventDefault();
    },
    { signal },
  );

  let drag: { x: number; width: number } | undefined;
  handle.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      handle.focus();
      handle.setPointerCapture?.(event.pointerId);
      drag = { x: event.clientX, width: current() };
    },
    { signal },
  );
  handle.addEventListener(
    'pointermove',
    (event) => {
      if (drag) resize(drag.width + (event.clientX - drag.x) * direction());
    },
    { signal },
  );
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    handle.addEventListener(type, () => (drag = undefined), { signal });
  }
}
