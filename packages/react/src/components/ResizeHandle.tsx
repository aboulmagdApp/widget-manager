'use client';

import type { WidgetLayout } from '@m.magd/widget-manager-core';
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, RefObject } from 'react';
import { useWidgetContext } from '../hooks/index.js';

const KEY_STEP = 16;
export const DEFAULT_MIN_WIDTH = 240;

interface ResizeHandleProps {
  panel: RefObject<HTMLElement | null>;
  layout: Readonly<WidgetLayout>;
  sessionId: number;
  onResize: (width: number) => void;
}

function limits(panel: HTMLElement, layout: Readonly<WidgetLayout>) {
  const doc = panel.ownerDocument;
  // The panel sits in a display:contents wrapper inside the host, so measure around the host.
  const host = panel.closest('.mwm-panels') ?? panel.parentElement;
  const available = host?.parentElement?.clientWidth || doc.documentElement.clientWidth || doc.defaultView!.innerWidth;
  const max = Math.min(layout.maxWidth ?? Infinity, available);
  return { min: Math.min(layout.minWidth ?? DEFAULT_MIN_WIDTH, max), max };
}

const currentWidth = (panel: HTMLElement, fallback: number) =>
  panel.offsetWidth || parseFloat(panel.style.width) || fallback;

/** Separator on the panel's inline-end edge, operated by pointer or keyboard. */
export function ResizeHandle({ panel, layout, sessionId, onResize }: ResizeHandleProps) {
  const { labels, manager } = useWidgetContext();
  const drag = useRef<{ x: number; width: number; manager: typeof manager; sessionId: number } | null>(null);
  const [range, setRange] = useState<{ min: number; max: number; now: number }>();

  const describe = () => {
    const element = panel.current;
    if (!element) return;
    const { min, max } = limits(element, layout);
    setRange({ min, max, now: Math.round(currentWidth(element, min)) });
  };

  useEffect(describe, [panel, layout]);
  useEffect(() => {
    drag.current = null;
  }, [manager, sessionId]);

  const resize = (element: HTMLElement, requested: number) => {
    const { min, max } = limits(element, layout);
    let width = Math.round(Math.min(max, Math.max(min, requested)));
    element.style.width = `${width}px`;
    // The surrounding layout may allow less than the computed limit.
    if (element.offsetWidth && element.offsetWidth < width) {
      width = element.offsetWidth;
      element.style.width = `${width}px`;
    }
    setRange({ min, max, now: width });
    onResize(width);
  };

  const direction = (element: HTMLElement) =>
    (element.closest('[dir]')?.getAttribute('dir') ?? element.ownerDocument.dir) === 'rtl' ? -1 : 1;

  const onKeyDown = (event: KeyboardEvent) => {
    const element = panel.current;
    if (!element) return;
    const { min, max } = limits(element, layout);
    const width = currentWidth(element, min);
    if (event.key === 'ArrowRight') resize(element, width + KEY_STEP * direction(element));
    else if (event.key === 'ArrowLeft') resize(element, width - KEY_STEP * direction(element));
    else if (event.key === 'Home') resize(element, min);
    else if (event.key === 'End') resize(element, max);
    else return;
    event.preventDefault();
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    const element = panel.current;
    if (!element || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = {
      x: event.clientX,
      width: currentWidth(element, limits(element, layout).min),
      manager,
      sessionId,
    };
  };

  const onPointerMove = (event: PointerEvent) => {
    const element = panel.current;
    const start = drag.current;
    if (!element || start?.manager !== manager || start.sessionId !== sessionId) return;
    resize(element, start.width + (event.clientX - start.x) * direction(element));
  };

  const endDrag = () => {
    drag.current = null;
  };

  return (
    <div
      className="mwm-resize"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={labels.resize}
      aria-valuemin={range?.min}
      aria-valuemax={range?.max}
      aria-valuenow={range?.now}
      onFocus={describe}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    />
  );
}
