import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";

type Position = { left: number; top: number; width: number };
type DockSide = "left" | "right";
const inset = 8;
const snapDistance = 32;
const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const;

export function usePanelPosition(workspace: RefObject<HTMLDivElement | null>, panel: RefObject<HTMLElement | null>,
  { minWidth = 0, snapToSides = false } = {}) {
  const drag = useRef<{ id: number; x: number; y: number; start: Position } | null>(null);
  const [placement, setPlacement] = useState<Position | DockSide>();
  const position = typeof placement === "object" ? placement : undefined;
  const dockSide = typeof placement === "string" ? placement : undefined;

  function readPosition() {
    if (!workspace.current || !panel.current) return;
    const bounds = workspace.current.getBoundingClientRect();
    const rect = panel.current.getBoundingClientRect();
    return { left: rect.left - bounds.left, top: rect.top - bounds.top, width: rect.width };
  }

  useEffect(() => {
    const area = workspace.current, element = panel.current;
    if (!area || !element) return;
    const observer = new ResizeObserver(() => {
      if (!element.offsetWidth || area.clientWidth < minWidth) return;
      setPlacement(current => {
        if (typeof current !== "object") return current;
        const left = Math.max(inset, Math.min(current.left, area.clientWidth - element.offsetWidth - inset));
        const top = Math.max(inset, Math.min(current.top, area.clientHeight - element.offsetHeight - inset));
        return left === current.left && top === current.top ? current : { ...current, left, top };
      });
    });
    observer.observe(area);
    observer.observe(element);
    return () => observer.disconnect();
  }, [workspace, panel, minWidth]);

  function move(start: Position, left: number, top: number) {
    const area = workspace.current, element = panel.current;
    if (!area || !element) return;
    // Use the floating panel's maximum height on the first movement from its docked position.
    const height = Math.min(element.offsetHeight, area.clientHeight * .72, area.clientHeight - 2 * inset);
    setPlacement({
      left: Math.max(inset, Math.min(left, area.clientWidth - Math.min(start.width, area.clientWidth - 2 * inset) - inset)),
      top: Math.max(inset, Math.min(top, area.clientHeight - height - inset)),
      width: start.width,
    });
  }

  function nearbySide(left: number, width: number): DockSide | undefined {
    const area = workspace.current;
    if (!snapToSides || !area || area.clientWidth < minWidth) return;
    if (left <= snapDistance) return "left";
    if (area.clientWidth - left - width <= snapDistance) return "right";
  }

  return {
    position,
    dockSide,
    reset: () => setPlacement(undefined),
    handle: {
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (!event.isPrimary || event.button !== 0) return;
        const start = readPosition();
        if (!start) return;
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        const current = drag.current;
        if (current?.id !== event.pointerId) return;
        const dx = event.clientX - current.x, dy = event.clientY - current.y;
        if (!position && Math.hypot(dx, dy) < 4) return;
        move(current.start, current.start.left + dx, current.start.top + dy);
      },
      onPointerUp(event: PointerEvent<HTMLButtonElement>) {
        const current = drag.current;
        if (current?.id !== event.pointerId) return;
        const dx = event.clientX - current.x, dy = event.clientY - current.y;
        if (Math.hypot(dx, dy) < 4) return;
        const side = nearbySide(current.start.left + dx, current.start.width);
        if (side) setPlacement(side);
      },
      onLostPointerCapture() { drag.current = null; },
      onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
        if (!Object.hasOwn(offsets, event.key)) return;
        const start = readPosition();
        if (!start) return;
        const [dx, dy] = offsets[event.key as keyof typeof offsets];
        event.preventDefault();
        if (snapToSides && dockSide && dx === 0) return;
        const left = start.left + 16 * dx;
        const side = nearbySide(left, start.width);
        if ((side === "left" && dx < 0) || (side === "right" && dx > 0)) setPlacement(side);
        else move(start, left, start.top + 16 * dy);
      },
    },
  };
}
