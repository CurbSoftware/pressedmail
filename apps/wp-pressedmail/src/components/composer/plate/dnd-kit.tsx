'use client';

import { DndPlugin } from '@kit/plate/dnd';
import { useEditorRef, usePluginOption } from '@kit/plate/react';
import { useEffect } from 'react';
import { DndProvider, useDragDropManager } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';

import { BlockDraggable } from './block-draggable';

/**
 * The node itself or its closest ancestor that actually scrolls. The composer
 * scrolls its payload pane, not the window, so the drag scroller has to move
 * that pane. Undefined means the window.
 */
export function nearestScrollParent(node: Element | null | undefined) {
  for (let el = node ?? null; el; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      el.scrollHeight > el.clientHeight
    ) {
      return el;
    }
  }
  return undefined;
}

// Plate's default scroller covers the first and last 100px of the viewport
// with transparent drop targets. Read the existing drag position instead so
// the pointer still reaches the first and last blocks in a long message.
function EditorDragScroll() {
  const editor = useEditorRef();
  const dragging = usePluginOption(DndPlugin, 'isDragging');
  const manager = useDragDropManager();

  useEffect(() => {
    if (!dragging) return;
    const pane = nearestScrollParent(editor.api.toDOMNode(editor));
    const monitor = manager.getMonitor();
    let previous: number | undefined;
    let frame: number;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const elapsed = previous === undefined ? 16 : Math.min(32, now - previous);
      previous = now;
      const point = monitor.getClientOffset();
      if (!point) return;
      const bounds = pane?.getBoundingClientRect();
      if (bounds && (point.x < bounds.left || point.x > bounds.right)) return;
      const top = Math.max(0, bounds?.top ?? 0);
      const bottom = Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight);
      const edge = Math.min(64, (bottom - top) / 4);
      if (edge <= 0) return;
      const offset = point.y - Math.max(top + edge, Math.min(bottom - edge, point.y));
      if (offset) {
        const speed = Math.max(-1, Math.min(1, offset / edge));
        (pane ?? window).scrollBy(0, Math.round(speed * elapsed));
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [dragging, editor, manager]);

  return null;
}

export const DndKit = [
  DndPlugin.configure({
    options: { enableScroller: false },
    render: {
      aboveNodes: BlockDraggable,
      aboveSlate: ({ children }) => (
        <DndProvider backend={HTML5Backend}>
          <EditorDragScroll />
          {children}
        </DndProvider>
      ),
    },
  }),
];
