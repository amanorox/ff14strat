import React, { useEffect, useRef, useState } from 'react';
import {
  EvaluatedActor,
  EvaluatedFrame,
  EvaluatedMechanic,
  getActorFullPath,
  isMechanicRelatedToActor,
} from '../engine/interpolate';
import { CanvasAnnotation, getActorColor, MechanicEvent, StrategyPlan } from '../types/strategy';
import { estimateTextBox, isAnnotationVisibleAt, PlacementTool } from '../utils/annotations';
import {
  angleBetweenPoints,
  degToRadFF14,
  describeArcPath,
  describeConePath,
  describeDonutPath,
  polarToCartesian,
} from '../utils/svgGeometry';

export type SelectionTarget =
  | { kind: 'actor'; id: string }
  | { kind: 'mechanic'; ids: string[] }
  | { kind: 'marker'; id: string }
  | { kind: 'annotation'; id: string }
  | null;

export interface ViewportState {
  zoom: number;
  panX: number;
  panY: number;
  rotation: number;
}

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 6;
export const DEFAULT_VIEWPORT: ViewportState = { zoom: 1, panX: 0, panY: 0, rotation: 0 };

interface ArenaCanvasProps {
  plan: StrategyPlan;
  frame: EvaluatedFrame;
  mode: 'view' | 'edit';
  focusActorId: string | null;
  showJobNames: boolean;
  showTrajectories: boolean;
  selection: SelectionTarget;
  viewport: ViewportState;
  placementTool: PlacementTool;
  onViewportChange: (next: ViewportState) => void;
  onSelect: (target: SelectionTarget) => void;
  onPlaceAnnotation: (x: number, y: number, tool: NonNullable<PlacementTool>) => void;
  onMoveActor: (actorId: string, x: number, y: number) => void;
  onRotateActor: (actorId: string, facing: number) => void;
  onMoveMarker: (markerId: string, x: number, y: number) => void;
  onUpdateMechanic: (mechanicId: string, patch: Partial<MechanicEvent>) => void;
  onUpdateMechanics: (updates: Array<{ id: string; patch: Partial<MechanicEvent> }>) => void;
  onUpdateAnnotation: (annotationId: string, patch: Partial<CanvasAnnotation>) => void;
  onDragEnd?: () => void;
}

type MechanicHandleKind =
  | 'circle_radius'
  | 'donut_inner'
  | 'donut_outer'
  | 'cone_radius'
  | 'cone_spread'
  | 'cone_angle'
  | 'line_width'
  | 'line_length'
  | 'line_angle'
  | 'cross_width'
  | 'cross_length'
  | 'cross_angle'
  | 'kb_distance'
  | 'kb_angle'
  | 'tether_from'
  | 'tether_to';

type MovableMechanicSnapshot =
  | { kind: 'xy'; id: string; x: number; y: number }
  | {
      kind: 'tether';
      id: string;
      moveFrom: boolean;
      fromX: number;
      fromY: number;
      moveTo: boolean;
      toX: number;
      toY: number;
    };

function getMovableSnapshot(ev: MechanicEvent): MovableMechanicSnapshot | null {
  if (ev.type === 'tower') {
    return { kind: 'xy', id: ev.id, x: ev.x, y: ev.y };
  }
  if (
    ev.type === 'aoe_circle' ||
    ev.type === 'aoe_donut' ||
    ev.type === 'aoe_cross' ||
    ev.type === 'stack'
  ) {
    if (!ev.targetActorId) {
      return { kind: 'xy', id: ev.id, x: ev.x ?? 0, y: ev.y ?? 0 };
    }
    return null;
  }
  if (ev.type === 'aoe_cone' || ev.type === 'aoe_line' || ev.type === 'knockback') {
    if (!ev.sourceActorId) {
      return { kind: 'xy', id: ev.id, x: ev.x ?? 0, y: ev.y ?? 0 };
    }
    return null;
  }
  if (ev.type === 'tether') {
    if (!ev.fromActorId || !ev.toActorId) {
      return {
        kind: 'tether',
        id: ev.id,
        moveFrom: !ev.fromActorId,
        fromX: ev.fromX ?? 0,
        fromY: ev.fromY ?? 0,
        moveTo: !ev.toActorId,
        toX: ev.toX ?? 0,
        toY: ev.toY ?? 0,
      };
    }
    return null;
  }
  return null;
}

type DragState =
  | {
      kind: 'pan';
      button: number;
      startClientX: number;
      startClientY: number;
      startPanX: number;
      startPanY: number;
      moved: boolean;
      clickTarget?: SelectionTarget;
    }
  | { kind: 'actor'; id: string }
  | { kind: 'actor_rotate'; id: string }
  | { kind: 'marker'; id: string }
  | {
      kind: 'mechanics';
      startX: number;
      startY: number;
      items: MovableMechanicSnapshot[];
      moved: boolean;
      collapseToId?: string;
    }
  | { kind: 'mechanic_handle'; id: string; handle: MechanicHandleKind }
  | { kind: 'annotation'; id: string; offsetX: number; offsetY: number }
  | { kind: 'annotation_rotate'; id: string }
  | {
      kind: 'annotation_resize';
      id: string;
      mode: 'corner' | 'width' | 'height' | 'text_size';
      startDist: number;
      startFontSize: number;
    }
  | null;

interface DragHud {
  x: number;
  y: number;
  text: string;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeAngle(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function signedAngleDiff(targetDeg: number, baseDeg: number): number {
  return ((((targetDeg - baseDeg + 180) % 360) + 360) % 360) - 180;
}

function snapDistance(val: number, shiftKey: boolean): number {
  return shiftKey ? Math.round(val * 2) / 2 : round1(val);
}

function snapAngle(deg: number, shiftKey: boolean): number {
  return shiftKey ? Math.round(deg) : Math.round(deg / 5) * 5;
}

export const ArenaCanvas: React.FC<ArenaCanvasProps> = ({
  plan,
  frame,
  mode,
  focusActorId,
  showJobNames,
  showTrajectories,
  selection,
  viewport,
  placementTool,
  onViewportChange,
  onSelect,
  onPlaceAnnotation,
  onMoveActor,
  onRotateActor,
  onMoveMarker,
  onUpdateMechanic,
  onUpdateMechanics,
  onUpdateAnnotation,
  onDragEnd,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const worldGroupRef = useRef<SVGGElement | null>(null);
  const viewportRef = useRef<ViewportState>(viewport);
  viewportRef.current = viewport;
  const [dragState, setDragState] = useState<DragState>(null);
  const [dragHud, setDragHud] = useState<DragHud | null>(null);
  const activeTouchPointersRef = useRef<Map<number, { clientX: number; clientY: number }>>(
    new Map()
  );
  const pinchStateRef = useRef<{
    startDist: number;
    startZoom: number;
    anchorX: number;
    anchorY: number;
  } | null>(null);

  const r = plan.arena.radius;
  const pad = r * 0.42;
  const viewSize = (r + pad) * 2;
  const maxPan = r + pad;
  const vbWidth = viewSize / viewport.zoom;
  const vbHeight = viewSize / viewport.zoom;
  const vbMinX = viewport.panX - vbWidth / 2;
  const vbMinY = viewport.panY - vbHeight / 2;
  const rotation = normalizeAngle(viewport.rotation);
  const counterRotate = rotation !== 0 ? `rotate(${-rotation})` : undefined;

  const clientToWorld = (
    clientX: number,
    clientY: number,
    clampToArena = true
  ): { x: number; y: number } => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = worldGroupRef.current?.getScreenCTM() ?? svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const world = pt.matrixTransform(ctm.inverse());
    if (!clampToArena) {
      return { x: world.x, y: world.y };
    }
    return {
      x: Math.max(-(r + 4), Math.min(r + 4, world.x)),
      y: Math.max(-(r + 4), Math.min(r + 4, world.y)),
    };
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const current = viewportRef.current;
      const deltaPixels =
        e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      if (deltaPixels === 0) return;

      const factor = Math.exp(-deltaPixels * 0.0015);
      const nextZoom = clamp(current.zoom * factor, MIN_ZOOM, MAX_ZOOM);
      if (Math.abs(nextZoom - current.zoom) < 1e-6) return;

      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const ctm = svg.getScreenCTM();
      if (!ctm) {
        onViewportChange({ ...current, zoom: nextZoom });
        return;
      }
      const before = pt.matrixTransform(ctm.inverse());
      const ratio = current.zoom / nextZoom;
      const nextPanX = clamp(before.x - (before.x - current.panX) * ratio, -maxPan, maxPan);
      const nextPanY = clamp(before.y - (before.y - current.panY) * ratio, -maxPan, maxPan);

      onViewportChange({
        ...current,
        zoom: nextZoom,
        panX: nextPanX,
        panY: nextPanY,
      });
    };

    svg.addEventListener('wheel', handleWheel, { passive: false });
    return () => svg.removeEventListener('wheel', handleWheel);
  }, [maxPan, onViewportChange]);

  const capturePointer = (pointerId: number) => {
    try {
      svgRef.current?.setPointerCapture(pointerId);
    } catch {
      // ignore if pointer capture is unsupported
    }
  };

  const beginPinchIfReady = (): boolean => {
    const svg = svgRef.current;
    if (!svg || activeTouchPointersRef.current.size < 2) return false;
    const pts = Array.from(activeTouchPointersRef.current.values());
    const p1 = pts[0];
    const p2 = pts[1];
    const dist = Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY);
    const rect = svg.getBoundingClientRect();
    const minDim = Math.min(rect.width, rect.height);
    if (minDim <= 0 || dist < 1) return false;

    const current = viewportRef.current;
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const midX = (p1.clientX + p2.clientX) / 2;
    const midY = (p1.clientY + p2.clientY) / 2;
    const worldPerPx = viewSize / (minDim * current.zoom);

    pinchStateRef.current = {
      startDist: dist,
      startZoom: current.zoom,
      anchorX: current.panX + (midX - centerX) * worldPerPx,
      anchorY: current.panY + (midY - centerY) * worldPerPx,
    };
    return true;
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch' && activeTouchPointersRef.current.has(e.pointerId)) {
      activeTouchPointersRef.current.set(e.pointerId, {
        clientX: e.clientX,
        clientY: e.clientY,
      });
      if (activeTouchPointersRef.current.size >= 2) {
        if (!pinchStateRef.current && !beginPinchIfReady()) {
          return;
        }
        const pinch = pinchStateRef.current;
        const svg = svgRef.current;
        if (!pinch || !svg) return;
        const pts = Array.from(activeTouchPointersRef.current.values());
        const p1 = pts[0];
        const p2 = pts[1];
        const dist = Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY);
        const rect = svg.getBoundingClientRect();
        const minDim = Math.min(rect.width, rect.height);
        if (minDim <= 0 || dist < 1) return;

        const nextZoom = clamp(pinch.startZoom * (dist / pinch.startDist), MIN_ZOOM, MAX_ZOOM);
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const midX = (p1.clientX + p2.clientX) / 2;
        const midY = (p1.clientY + p2.clientY) / 2;
        const nextWorldPerPx = viewSize / (minDim * nextZoom);
        const nextPanX = clamp(pinch.anchorX - (midX - centerX) * nextWorldPerPx, -maxPan, maxPan);
        const nextPanY = clamp(pinch.anchorY - (midY - centerY) * nextWorldPerPx, -maxPan, maxPan);

        onViewportChange({
          ...viewportRef.current,
          zoom: nextZoom,
          panX: nextPanX,
          panY: nextPanY,
        });
        return;
      }
    }

    if (!dragState) return;

    if (dragState.kind === 'pan') {
      const dxPx = e.clientX - dragState.startClientX;
      const dyPx = e.clientY - dragState.startClientY;
      if (!dragState.moved && Math.hypot(dxPx, dyPx) < 4) {
        return;
      }
      if (!dragState.moved) {
        dragState.moved = true;
      }
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const minDim = Math.min(rect.width, rect.height);
      if (minDim <= 0) return;
      const pxPerWorld = minDim / (viewSize / viewport.zoom);
      const nextPanX = clamp(dragState.startPanX - dxPx / pxPerWorld, -maxPan, maxPan);
      const nextPanY = clamp(dragState.startPanY - dyPx / pxPerWorld, -maxPan, maxPan);
      onViewportChange({
        ...viewport,
        panX: nextPanX,
        panY: nextPanY,
      });
      return;
    }

    if (mode !== 'edit') return;

    if (dragState.kind === 'actor') {
      const { x, y } = clientToWorld(e.clientX, e.clientY);
      onMoveActor(dragState.id, round1(x), round1(y));
    } else if (dragState.kind === 'actor_rotate') {
      const { x, y } = clientToWorld(e.clientX, e.clientY, false);
      const actor = frame.actors[dragState.id];
      if (actor) {
        const angle = normalizeAngle(snapAngle(angleBetweenPoints(actor.x, actor.y, x, y), e.shiftKey));
        onRotateActor(dragState.id, angle);
      }
    } else if (dragState.kind === 'marker') {
      const { x, y } = clientToWorld(e.clientX, e.clientY);
      onMoveMarker(dragState.id, round1(x), round1(y));
    } else if (dragState.kind === 'mechanics') {
      const world = clientToWorld(e.clientX, e.clientY, false);
      const rawDx = world.x - dragState.startX;
      const rawDy = world.y - dragState.startY;
      if (!dragState.moved && Math.hypot(rawDx, rawDy) < 0.15) {
        return;
      }
      if (!dragState.moved) {
        dragState.moved = true;
      }
      const limit = r + 4;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const item of dragState.items) {
        if (item.kind === 'xy') {
          minX = Math.min(minX, item.x);
          maxX = Math.max(maxX, item.x);
          minY = Math.min(minY, item.y);
          maxY = Math.max(maxY, item.y);
        } else {
          if (item.moveFrom) {
            minX = Math.min(minX, item.fromX);
            maxX = Math.max(maxX, item.fromX);
            minY = Math.min(minY, item.fromY);
            maxY = Math.max(maxY, item.fromY);
          }
          if (item.moveTo) {
            minX = Math.min(minX, item.toX);
            maxX = Math.max(maxX, item.toX);
            minY = Math.min(minY, item.toY);
            maxY = Math.max(maxY, item.toY);
          }
        }
      }
      const minDx = -limit - minX;
      const maxDx = limit - maxX;
      const minDy = -limit - minY;
      const maxDy = limit - maxY;
      const dx = minDx <= maxDx ? clamp(round1(rawDx), minDx, maxDx) : round1(rawDx);
      const dy = minDy <= maxDy ? clamp(round1(rawDy), minDy, maxDy) : round1(rawDy);

      const updates: Array<{ id: string; patch: Partial<MechanicEvent> }> = dragState.items.map(
        (item) => {
          if (item.kind === 'xy') {
            return {
              id: item.id,
              patch: {
                x: clamp(round1(item.x + dx), -limit, limit),
                y: clamp(round1(item.y + dy), -limit, limit),
              } as Partial<MechanicEvent>,
            };
          }
          const patch: Partial<MechanicEvent> = {};
          if (item.moveFrom) {
            (patch as { fromX?: number; fromY?: number }).fromX = clamp(
              round1(item.fromX + dx),
              -limit,
              limit
            );
            (patch as { fromX?: number; fromY?: number }).fromY = clamp(
              round1(item.fromY + dy),
              -limit,
              limit
            );
          }
          if (item.moveTo) {
            (patch as { toX?: number; toY?: number }).toX = clamp(
              round1(item.toX + dx),
              -limit,
              limit
            );
            (patch as { toX?: number; toY?: number }).toY = clamp(
              round1(item.toY + dy),
              -limit,
              limit
            );
          }
          return { id: item.id, patch };
        }
      );
      onUpdateMechanics(updates);

      if (dragState.items.length === 1 && dragState.items[0].kind === 'xy') {
        const nx = clamp(round1(dragState.items[0].x + dx), -limit, limit);
        const ny = clamp(round1(dragState.items[0].y + dy), -limit, limit);
        setDragHud({ x: nx, y: ny, text: `(${nx.toFixed(1)}, ${ny.toFixed(1)})` });
      } else {
        const hudX = clamp((minX + maxX) / 2 + dx, -(r + 2), r + 2);
        const hudY = clamp((minY + maxY) / 2 + dy, -(r + 2), r + 2);
        const sx = dx >= 0 ? `+${dx.toFixed(1)}` : dx.toFixed(1);
        const sy = dy >= 0 ? `+${dy.toFixed(1)}` : dy.toFixed(1);
        setDragHud({
          x: hudX,
          y: hudY,
          text: `${dragState.items.length}個移動 (${sx}, ${sy})`,
        });
      }
    } else if (dragState.kind === 'mechanic_handle') {
      const ev = plan.mechanics.find((m) => m.id === dragState.id);
      if (!ev) return;
      const world = clientToWorld(e.clientX, e.clientY, false);
      const hudPos = {
        x: clamp(world.x, -(r + 2), r + 2),
        y: clamp(world.y, -(r + 2), r + 2),
      };

      switch (dragState.handle) {
        case 'circle_radius': {
          if (ev.type !== 'aoe_circle' && ev.type !== 'stack' && ev.type !== 'tower') return;
          const pos =
            ev.type === 'tower'
              ? { x: ev.x, y: ev.y }
              : resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
          const dist = Math.hypot(world.x - pos.x, world.y - pos.y);
          const radius = clamp(snapDistance(dist, e.shiftKey), 0.5, r * 2.5);
          onUpdateMechanic(ev.id, { radius });
          setDragHud({ ...hudPos, text: `半径 ${radius.toFixed(1)}m` });
          break;
        }
        case 'donut_inner': {
          if (ev.type !== 'aoe_donut') return;
          const pos = resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
          const dist = Math.hypot(world.x - pos.x, world.y - pos.y);
          const innerRadius = clamp(
            snapDistance(dist, e.shiftKey),
            0.5,
            Math.max(0.5, round1(ev.outerRadius - 0.5))
          );
          onUpdateMechanic(ev.id, { innerRadius });
          setDragHud({ ...hudPos, text: `内半径 ${innerRadius.toFixed(1)}m` });
          break;
        }
        case 'donut_outer': {
          if (ev.type !== 'aoe_donut') return;
          const pos = resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
          const dist = Math.hypot(world.x - pos.x, world.y - pos.y);
          const outerRadius = clamp(
            snapDistance(dist, e.shiftKey),
            round1(ev.innerRadius + 0.5),
            r * 2.5
          );
          onUpdateMechanic(ev.id, { outerRadius });
          setDragHud({ ...hudPos, text: `外半径 ${outerRadius.toFixed(1)}m` });
          break;
        }
        case 'cone_radius': {
          if (ev.type !== 'aoe_cone') return;
          const pos = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
          const dist = Math.hypot(world.x - pos.x, world.y - pos.y);
          const radius = clamp(snapDistance(dist, e.shiftKey), 1, r * 3);
          onUpdateMechanic(ev.id, { radius });
          setDragHud({ ...hudPos, text: `距離 ${radius.toFixed(1)}m` });
          break;
        }
        case 'cone_spread': {
          if (ev.type !== 'aoe_cone') return;
          const pos = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
          const sourceFacing =
            ev.useSourceFacing && ev.sourceActorId && frame.actors[ev.sourceActorId]
              ? frame.actors[ev.sourceActorId].facing
              : 0;
          const centerAngle = normalizeAngle(sourceFacing + (ev.angle ?? 0));
          const pointerAngle = angleBetweenPoints(pos.x, pos.y, world.x, world.y);
          const halfSpread = Math.abs(signedAngleDiff(pointerAngle, centerAngle));
          const spreadAngle = clamp(snapAngle(halfSpread * 2, e.shiftKey), 5, 355);
          onUpdateMechanic(ev.id, { spreadAngle });
          setDragHud({ ...hudPos, text: `開き角 ${spreadAngle}°` });
          break;
        }
        case 'cone_angle': {
          if (ev.type !== 'aoe_cone') return;
          const pos = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
          const sourceFacing =
            ev.useSourceFacing && ev.sourceActorId && frame.actors[ev.sourceActorId]
              ? frame.actors[ev.sourceActorId].facing
              : 0;
          const pointerAngle = angleBetweenPoints(pos.x, pos.y, world.x, world.y);
          const angle = normalizeAngle(snapAngle(pointerAngle - sourceFacing, e.shiftKey));
          onUpdateMechanic(ev.id, { angle });
          setDragHud({ ...hudPos, text: `角度 ${angle}°` });
          break;
        }
        case 'line_width': {
          if (ev.type !== 'aoe_line') return;
          const origin = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
          const angle =
            ev.targetActorId && frame.actors[ev.targetActorId]
              ? angleBetweenPoints(
                  origin.x,
                  origin.y,
                  frame.actors[ev.targetActorId].x,
                  frame.actors[ev.targetActorId].y
                )
              : ev.angle ?? 0;
          const rad = degToRadFF14(angle);
          const rightX = -Math.sin(rad);
          const rightY = Math.cos(rad);
          const perp = Math.abs((world.x - origin.x) * rightX + (world.y - origin.y) * rightY);
          const width = clamp(snapDistance(perp * 2, e.shiftKey), 0.5, r * 2.5);
          onUpdateMechanic(ev.id, { width });
          setDragHud({ ...hudPos, text: `幅 ${width.toFixed(1)}m` });
          break;
        }
        case 'line_length': {
          if (ev.type !== 'aoe_line') return;
          const origin = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
          const angle =
            ev.targetActorId && frame.actors[ev.targetActorId]
              ? angleBetweenPoints(
                  origin.x,
                  origin.y,
                  frame.actors[ev.targetActorId].x,
                  frame.actors[ev.targetActorId].y
                )
              : ev.angle ?? 0;
          const rad = degToRadFF14(angle);
          const fwdX = Math.cos(rad);
          const fwdY = Math.sin(rad);
          const proj = (world.x - origin.x) * fwdX + (world.y - origin.y) * fwdY;
          const length = clamp(snapDistance(proj, e.shiftKey), 1, r * 3);
          onUpdateMechanic(ev.id, { length });
          setDragHud({ ...hudPos, text: `長さ ${length.toFixed(1)}m` });
          break;
        }
        case 'line_angle': {
          if (ev.type !== 'aoe_line') return;
          const origin = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
          const angle = normalizeAngle(
            snapAngle(angleBetweenPoints(origin.x, origin.y, world.x, world.y), e.shiftKey)
          );
          onUpdateMechanic(ev.id, { angle });
          setDragHud({ ...hudPos, text: `角度 ${angle}°` });
          break;
        }
        case 'cross_width': {
          if (ev.type !== 'aoe_cross') return;
          const pos = resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
          const rad = degToRadFF14(ev.angle ?? 0);
          const rightX = -Math.sin(rad);
          const rightY = Math.cos(rad);
          const perp = Math.abs((world.x - pos.x) * rightX + (world.y - pos.y) * rightY);
          const width = clamp(snapDistance(perp * 2, e.shiftKey), 0.5, r * 2);
          onUpdateMechanic(ev.id, { width });
          setDragHud({ ...hudPos, text: `幅 ${width.toFixed(1)}m` });
          break;
        }
        case 'cross_length': {
          if (ev.type !== 'aoe_cross') return;
          const pos = resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
          const rad = degToRadFF14(ev.angle ?? 0);
          const fwdX = Math.cos(rad);
          const fwdY = Math.sin(rad);
          const proj = Math.abs((world.x - pos.x) * fwdX + (world.y - pos.y) * fwdY);
          const length = clamp(snapDistance(proj * 2, e.shiftKey), 2, r * 4);
          onUpdateMechanic(ev.id, { length });
          setDragHud({ ...hudPos, text: `長さ ${length.toFixed(1)}m` });
          break;
        }
        case 'cross_angle': {
          if (ev.type !== 'aoe_cross') return;
          const pos = resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
          const pointerAngle = angleBetweenPoints(pos.x, pos.y, world.x, world.y);
          const angle = normalizeAngle(snapAngle(pointerAngle - 90, e.shiftKey));
          onUpdateMechanic(ev.id, { angle });
          setDragHud({ ...hudPos, text: `角度 ${angle}°` });
          break;
        }
        case 'kb_distance': {
          if (ev.type !== 'knockback') return;
          const pos = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
          const dist = Math.hypot(world.x - pos.x, world.y - pos.y);
          const distance = clamp(snapDistance(dist, e.shiftKey), 1, r * 2.5);
          onUpdateMechanic(ev.id, { distance });
          setDragHud({ ...hudPos, text: `距離 ${distance.toFixed(1)}m` });
          break;
        }
        case 'kb_angle': {
          if (ev.type !== 'knockback') return;
          const pos = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
          const angle = normalizeAngle(
            snapAngle(angleBetweenPoints(pos.x, pos.y, world.x, world.y), e.shiftKey)
          );
          onUpdateMechanic(ev.id, { angle });
          setDragHud({ ...hudPos, text: `角度 ${angle}°` });
          break;
        }
        case 'tether_from': {
          if (ev.type !== 'tether') return;
          const nx = clamp(round1(world.x), -(r + 4), r + 4);
          const ny = clamp(round1(world.y), -(r + 4), r + 4);
          onUpdateMechanic(ev.id, { fromX: nx, fromY: ny });
          setDragHud({ ...hudPos, text: `始点 (${nx.toFixed(1)}, ${ny.toFixed(1)})` });
          break;
        }
        case 'tether_to': {
          if (ev.type !== 'tether') return;
          const nx = clamp(round1(world.x), -(r + 4), r + 4);
          const ny = clamp(round1(world.y), -(r + 4), r + 4);
          onUpdateMechanic(ev.id, { toX: nx, toY: ny });
          setDragHud({ ...hudPos, text: `終点 (${nx.toFixed(1)}, ${ny.toFixed(1)})` });
          break;
        }
      }
    } else if (dragState.kind === 'annotation') {
      const world = clientToWorld(e.clientX, e.clientY, false);
      const limit = r + pad - 0.5;
      const nx = clamp(round1(world.x - dragState.offsetX), -limit, limit);
      const ny = clamp(round1(world.y - dragState.offsetY), -limit, limit);
      onUpdateAnnotation(dragState.id, { x: nx, y: ny });
      setDragHud({ x: nx, y: ny, text: `(${nx.toFixed(1)}, ${ny.toFixed(1)})` });
    } else if (dragState.kind === 'annotation_rotate') {
      const ann = (plan.annotations ?? []).find((a) => a.id === dragState.id);
      if (!ann) return;
      const world = clientToWorld(e.clientX, e.clientY, false);
      const rotation = normalizeAngle(
        snapAngle(angleBetweenPoints(ann.x, ann.y, world.x, world.y), e.shiftKey)
      );
      onUpdateAnnotation(ann.id, { rotation });
      setDragHud({
        x: clamp(world.x, -(r + pad - 2), r + pad - 2),
        y: clamp(world.y, -(r + pad - 2), r + pad - 2),
        text: `角度 ${rotation}°`,
      });
    } else if (dragState.kind === 'annotation_resize') {
      const ann = (plan.annotations ?? []).find((a) => a.id === dragState.id);
      if (!ann) return;
      const world = clientToWorld(e.clientX, e.clientY, false);
      const hudPos = {
        x: clamp(world.x, -(r + pad - 2), r + pad - 2),
        y: clamp(world.y, -(r + pad - 2), r + pad - 2),
      };

      if (ann.kind === 'text' && dragState.mode === 'text_size') {
        const dist = Math.hypot(world.x - ann.x, world.y - ann.y);
        const scale = dragState.startDist > 0.2 ? dist / dragState.startDist : 1;
        const nextSize = clamp(Math.round(dragState.startFontSize * scale), 8, 80);
        onUpdateAnnotation(ann.id, { fontSize: nextSize });
        setDragHud({ ...hudPos, text: `サイズ ${nextSize}` });
      } else if (ann.kind === 'shape') {
        // Transform world delta into annotation's local (unrotated) coordinate frame
        const dx = world.x - ann.x;
        const dy = world.y - ann.y;
        const rad = (-ann.rotation * Math.PI) / 180;
        const localX = dx * Math.cos(rad) - dy * Math.sin(rad);
        const localY = dx * Math.sin(rad) + dy * Math.cos(rad);
        const maxDim = r * 2.5;

        if (dragState.mode === 'width') {
          const width = clamp(snapDistance(Math.abs(localX) * 2, e.shiftKey), 0.8, maxDim);
          onUpdateAnnotation(ann.id, { width });
          setDragHud({ ...hudPos, text: `幅 ${width.toFixed(1)}m` });
        } else if (dragState.mode === 'height') {
          const height = clamp(snapDistance(Math.abs(localY) * 2, e.shiftKey), 0.8, maxDim);
          onUpdateAnnotation(ann.id, { height });
          setDragHud({
            ...hudPos,
            text:
              ann.shape === 'arrow' || ann.shape === 'line'
                ? `長さ ${height.toFixed(1)}m`
                : `高さ ${height.toFixed(1)}m`,
          });
        } else {
          let width = clamp(snapDistance(Math.abs(localX) * 2, e.shiftKey), 0.8, maxDim);
          let height = clamp(snapDistance(Math.abs(localY) * 2, e.shiftKey), 0.8, maxDim);
          if (e.shiftKey) {
            const unified = clamp(Math.max(width, height), 0.8, maxDim);
            width = unified;
            height = unified;
          }
          onUpdateAnnotation(ann.id, { width, height });
          setDragHud({ ...hudPos, text: `${width.toFixed(1)} × ${height.toFixed(1)}m` });
        }
      }
    }
  };

  const handlePointerUp = (e?: React.PointerEvent<SVGSVGElement>) => {
    if (e && e.pointerType === 'touch') {
      activeTouchPointersRef.current.delete(e.pointerId);
      if (svgRef.current?.hasPointerCapture?.(e.pointerId)) {
        try {
          svgRef.current.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
      if (pinchStateRef.current) {
        if (activeTouchPointersRef.current.size >= 2) {
          beginPinchIfReady();
          return;
        }
        pinchStateRef.current = null;
        if (activeTouchPointersRef.current.size === 1) {
          const [remainingId, remainingPt] = Array.from(
            activeTouchPointersRef.current.entries()
          )[0];
          capturePointer(remainingId);
          const current = viewportRef.current;
          setDragState({
            kind: 'pan',
            button: 0,
            startClientX: remainingPt.clientX,
            startClientY: remainingPt.clientY,
            startPanX: current.panX,
            startPanY: current.panY,
            moved: true,
          });
          return;
        }
        setDragState(null);
        setDragHud(null);
        return;
      }
    }

    if (dragState) {
      if (dragState.kind === 'pan') {
        if (!dragState.moved) {
          if (dragState.clickTarget !== undefined) {
            onSelect(dragState.clickTarget);
          } else if (mode === 'edit' && dragState.button === 0) {
            onSelect(null);
          }
        }
      } else {
        if (dragState.kind === 'mechanics' && !dragState.moved && dragState.collapseToId) {
          onSelect({ kind: 'mechanic', ids: [dragState.collapseToId] });
        }
        if (dragState.kind !== 'mechanics' || dragState.moved) {
          onDragEnd?.();
        }
      }
    }
    if (e && svgRef.current?.hasPointerCapture?.(e.pointerId)) {
      try {
        svgRef.current.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    setDragState(null);
    setDragHud(null);
  };

  const resolvePos = (
    actorId?: string,
    fallbackX = 0,
    fallbackY = 0
  ): { x: number; y: number } => {
    if (actorId && frame.actors[actorId]) {
      return { x: frame.actors[actorId].x, y: frame.actors[actorId].y };
    }
    return { x: fallbackX, y: fallbackY };
  };

  const renderArenaPattern = () => {
    const pattern = plan.arena.pattern;
    if (pattern === 'none') return null;

    if (pattern === 'grid') {
      const lines: React.ReactNode[] = [];
      const step = 5;
      for (let v = -r; v <= r; v += step) {
        const isAxis = v === 0;
        lines.push(
          <line
            key={`gx-${v}`}
            x1={v}
            y1={-r}
            x2={v}
            y2={r}
            stroke={isAxis ? 'rgba(148,163,184,0.32)' : 'rgba(148,163,184,0.12)'}
            strokeWidth={isAxis ? 0.16 : 0.1}
          />,
          <line
            key={`gy-${v}`}
            x1={-r}
            y1={v}
            x2={r}
            y2={v}
            stroke={isAxis ? 'rgba(148,163,184,0.32)' : 'rgba(148,163,184,0.12)'}
            strokeWidth={isAxis ? 0.16 : 0.1}
          />
        );
      }
      return <g clipPath="url(#arena-clip)">{lines}</g>;
    }

    if (pattern === 'tiles4x4') {
      const tiles: React.ReactNode[] = [];
      const cell = (r * 2) / 4;
      for (let ix = 0; ix < 4; ix++) {
        for (let iy = 0; iy < 4; iy++) {
          const dark = (ix + iy) % 2 === 0;
          tiles.push(
            <rect
              key={`t-${ix}-${iy}`}
              x={-r + ix * cell}
              y={-r + iy * cell}
              width={cell}
              height={cell}
              fill={dark ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)'}
              stroke="rgba(148,163,184,0.16)"
              strokeWidth={0.12}
            />
          );
        }
      }
      return <g clipPath="url(#arena-clip)">{tiles}</g>;
    }

    if (pattern === 'rings' || pattern === 'radial8') {
      const rings = [r * 0.25, r * 0.5, r * 0.75];
      const angles = pattern === 'radial8' ? [0, 45, 90, 135, 180, 225, 270, 315] : [0, 90, 180, 270];
      return (
        <g clipPath="url(#arena-clip)">
          {rings.map((rr, idx) => (
            <circle
              key={`ring-${idx}`}
              cx={0}
              cy={0}
              r={rr}
              fill="none"
              stroke="rgba(148,163,184,0.16)"
              strokeWidth={0.12}
              strokeDasharray={idx === 1 ? '0.6 0.6' : undefined}
            />
          ))}
          {angles.map((a) => {
            const p = polarToCartesian(0, 0, r * 1.42, a);
            const cardinal = a % 90 === 0;
            return (
              <line
                key={`rad-${a}`}
                x1={0}
                y1={0}
                x2={p.x}
                y2={p.y}
                stroke={cardinal ? 'rgba(148,163,184,0.22)' : 'rgba(148,163,184,0.1)'}
                strokeWidth={cardinal ? 0.14 : 0.1}
              />
            );
          })}
        </g>
      );
    }

    return null;
  };

  const renderMechanic = (m: EvaluatedMechanic) => {
    const ev = m.event;
    if (ev.type === 'cast' || ev.type === 'debuff' || ev.type === 'head_marker') {
      return null;
    }

    const related = isMechanicRelatedToActor(ev, focusActorId);
    const dimFactor = focusActorId && !related ? 0.22 : 1;
    const isSelected = selection?.kind === 'mechanic' && selection.ids.includes(ev.id);
    const aoeBaseColor = ev.color ?? '#f97316';
    const fillOpacity = m.isResolving
      ? (0.55 + m.resolveFlash * 0.4) * dimFactor
      : (0.2 + m.progress * 0.14) * dimFactor;
    const strokeOpacity = (m.isResolving ? 0.95 : 0.85) * dimFactor;
    const strokeColor = m.isResolving ? '#fffbeb' : aoeBaseColor;

    const handleMechPointerDown = (e: React.PointerEvent) => {
      if (mode !== 'edit' || e.button !== 0) return;
      e.stopPropagation();

      const currentIds = selection?.kind === 'mechanic' ? selection.ids : [];
      const alreadySelected = currentIds.includes(ev.id);

      if (e.ctrlKey || e.metaKey) {
        if (alreadySelected) {
          const nextIds = currentIds.filter((id) => id !== ev.id);
          onSelect(nextIds.length > 0 ? { kind: 'mechanic', ids: nextIds } : null);
        } else {
          onSelect({ kind: 'mechanic', ids: [...currentIds, ev.id] });
        }
        return;
      }

      let targetIds: string[];
      let collapseToId: string | undefined;
      if (alreadySelected && currentIds.length > 1) {
        targetIds = currentIds;
        collapseToId = ev.id;
      } else {
        targetIds = [ev.id];
        if (!alreadySelected || currentIds.length !== 1) {
          onSelect({ kind: 'mechanic', ids: [ev.id] });
        }
      }

      const targetIdSet = new Set(targetIds);
      const items: MovableMechanicSnapshot[] = [];
      for (const mech of plan.mechanics) {
        if (!targetIdSet.has(mech.id)) continue;
        const snap = getMovableSnapshot(mech);
        if (snap) items.push(snap);
      }

      if (items.length > 0) {
        const world = clientToWorld(e.clientX, e.clientY, false);
        capturePointer(e.pointerId);
        setDragState({
          kind: 'mechanics',
          startX: world.x,
          startY: world.y,
          items,
          moved: false,
          collapseToId,
        });
      } else if (collapseToId) {
        onSelect({ kind: 'mechanic', ids: [collapseToId] });
      }
    };

    switch (ev.type) {
      case 'aoe_circle': {
        const pos = resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
        const draggable = !ev.targetActorId;
        return (
          <g
            key={ev.id}
            style={{ cursor: mode === 'edit' ? (draggable ? 'grab' : 'pointer') : 'default' }}
            onPointerDown={handleMechPointerDown}
          >
            <circle
              cx={pos.x}
              cy={pos.y}
              r={ev.radius}
              fill={m.isResolving ? (ev.color ?? '#fed7aa') : aoeBaseColor}
              fillOpacity={fillOpacity}
              stroke={isSelected ? '#38bdf8' : strokeColor}
              strokeWidth={isSelected ? 0.35 : 0.22}
              strokeOpacity={strokeOpacity}
            />
            {!m.isResolving && (
              <circle
                cx={pos.x}
                cy={pos.y}
                r={Math.max(0.2, ev.radius * m.progress)}
                fill="none"
                stroke={aoeBaseColor}
                strokeWidth={0.14}
                strokeOpacity={0.45 * dimFactor}
              />
            )}
          </g>
        );
      }

      case 'aoe_donut': {
        const pos = resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
        const draggable = !ev.targetActorId;
        const path = describeDonutPath(pos.x, pos.y, ev.innerRadius, ev.outerRadius);
        return (
          <g
            key={ev.id}
            style={{ cursor: mode === 'edit' ? (draggable ? 'grab' : 'pointer') : 'default' }}
            onPointerDown={handleMechPointerDown}
          >
            <path
              d={path}
              fillRule="evenodd"
              fill={m.isResolving ? (ev.color ?? '#fed7aa') : aoeBaseColor}
              fillOpacity={fillOpacity}
              stroke={isSelected ? '#38bdf8' : strokeColor}
              strokeWidth={isSelected ? 0.35 : 0.22}
              strokeOpacity={strokeOpacity}
            />
          </g>
        );
      }

      case 'aoe_cone': {
        const pos = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
        const sourceFacing =
          ev.useSourceFacing && ev.sourceActorId && frame.actors[ev.sourceActorId]
            ? frame.actors[ev.sourceActorId].facing
            : 0;
        const centerAngle = (sourceFacing + (ev.angle ?? 0)) % 360;
        const d = describeConePath(pos.x, pos.y, ev.radius, centerAngle, ev.spreadAngle);
        const innerD = describeConePath(
          pos.x,
          pos.y,
          Math.max(0.5, ev.radius * m.progress),
          centerAngle,
          ev.spreadAngle
        );
        const draggable = !ev.sourceActorId;
        return (
          <g
            key={ev.id}
            clipPath="url(#arena-clip-loose)"
            style={{ cursor: mode === 'edit' ? (draggable ? 'grab' : 'pointer') : 'default' }}
            onPointerDown={handleMechPointerDown}
          >
            <path
              d={d}
              fill={m.isResolving ? (ev.color ?? '#fed7aa') : aoeBaseColor}
              fillOpacity={fillOpacity}
              stroke={isSelected ? '#38bdf8' : strokeColor}
              strokeWidth={isSelected ? 0.35 : 0.22}
              strokeOpacity={strokeOpacity}
            />
            {!m.isResolving && (
              <path
                d={innerD}
                fill="none"
                stroke={aoeBaseColor}
                strokeWidth={0.15}
                strokeOpacity={0.45 * dimFactor}
              />
            )}
          </g>
        );
      }

      case 'aoe_line': {
        const origin = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
        let angle = ev.angle ?? 0;
        if (ev.targetActorId && frame.actors[ev.targetActorId]) {
          const tgt = frame.actors[ev.targetActorId];
          angle = angleBetweenPoints(origin.x, origin.y, tgt.x, tgt.y);
        }
        const draggable = !ev.sourceActorId;
        return (
          <g
            key={ev.id}
            transform={`translate(${origin.x}, ${origin.y}) rotate(${angle})`}
            style={{ cursor: mode === 'edit' ? (draggable ? 'grab' : 'pointer') : 'default' }}
            onPointerDown={handleMechPointerDown}
          >
            <rect
              x={-ev.width / 2}
              y={-ev.length}
              width={ev.width}
              height={ev.length}
              fill={m.isResolving ? (ev.color ?? '#fed7aa') : aoeBaseColor}
              fillOpacity={fillOpacity}
              stroke={isSelected ? '#38bdf8' : strokeColor}
              strokeWidth={isSelected ? 0.35 : 0.2}
              strokeOpacity={strokeOpacity}
            />
            {!m.isResolving && (
              <rect
                x={-ev.width / 2}
                y={-ev.length * m.progress}
                width={ev.width}
                height={ev.length * m.progress}
                fill={aoeBaseColor}
                fillOpacity={0.14 * dimFactor}
              />
            )}
          </g>
        );
      }

      case 'aoe_cross': {
        const pos = resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
        const angle = ev.angle ?? 0;
        const draggable = !ev.targetActorId;
        return (
          <g
            key={ev.id}
            transform={`translate(${pos.x}, ${pos.y}) rotate(${angle})`}
            style={{ cursor: mode === 'edit' ? (draggable ? 'grab' : 'pointer') : 'default' }}
            onPointerDown={handleMechPointerDown}
          >
            <rect
              x={-ev.width / 2}
              y={-ev.length / 2}
              width={ev.width}
              height={ev.length}
              fill={m.isResolving ? (ev.color ?? '#fed7aa') : aoeBaseColor}
              fillOpacity={fillOpacity}
              stroke={isSelected ? '#38bdf8' : strokeColor}
              strokeWidth={isSelected ? 0.32 : 0.18}
              strokeOpacity={strokeOpacity}
            />
            <rect
              x={-ev.length / 2}
              y={-ev.width / 2}
              width={ev.length}
              height={ev.width}
              fill={m.isResolving ? (ev.color ?? '#fed7aa') : aoeBaseColor}
              fillOpacity={fillOpacity}
              stroke={isSelected ? '#38bdf8' : strokeColor}
              strokeWidth={isSelected ? 0.32 : 0.18}
              strokeOpacity={strokeOpacity}
            />
          </g>
        );
      }

      case 'stack': {
        const pos = resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
        const stackColor = ev.color ?? '#facc15';
        const pulse = 0.88 + 0.12 * Math.sin(frame.time * 7);
        const draggable = !ev.targetActorId;
        return (
          <g
            key={ev.id}
            transform={`translate(${pos.x}, ${pos.y})`}
            opacity={dimFactor}
            style={{ cursor: mode === 'edit' ? (draggable ? 'grab' : 'pointer') : 'default' }}
            onPointerDown={handleMechPointerDown}
          >
            <circle
              r={ev.radius}
              fill={m.isResolving ? '#fef08a' : stackColor}
              fillOpacity={m.isResolving ? 0.45 + m.resolveFlash * 0.4 : 0.16}
              stroke={isSelected ? '#38bdf8' : stackColor}
              strokeWidth={isSelected ? 0.35 : 0.24}
              strokeDasharray="0.9 0.5"
            />
            {/* 4 inward FF14 stack arrows */}
            {[0, 90, 180, 270].map((rot) => (
              <g key={rot} transform={`rotate(${rot}) translate(0, ${-ev.radius * 0.62 * pulse})`}>
                <polygon
                  points="0,1.25 -0.85,-0.25 0.85,-0.25"
                  fill={stackColor}
                  stroke="#713f12"
                  strokeWidth={0.14}
                />
              </g>
            ))}
          </g>
        );
      }

      case 'tower': {
        const required = ev.requiredCount ?? 1;
        // Count how many players are currently soaking the tower
        const playersInside = Object.values(frame.actors).filter(
          (a) =>
            a.def.kind === 'player' &&
            a.visible &&
            Math.hypot(a.x - ev.x, a.y - ev.y) <= ev.radius + 0.3
        ).length;
        const soaked = playersInside >= required;
        const towerColor = m.isResolving
          ? '#fde68a'
          : soaked
            ? '#38bdf8'
            : ev.color ?? '#f59e0b';

        return (
          <g
            key={ev.id}
            transform={`translate(${ev.x}, ${ev.y})`}
            opacity={dimFactor}
            style={{ cursor: mode === 'edit' ? 'grab' : 'default' }}
            onPointerDown={handleMechPointerDown}
          >
            <circle
              r={ev.radius}
              fill={towerColor}
              fillOpacity={m.isResolving ? 0.65 : soaked ? 0.24 : 0.2}
              stroke={isSelected ? '#38bdf8' : towerColor}
              strokeWidth={isSelected ? 0.38 : 0.28}
            />
            <circle
              r={ev.radius * (1 - m.progress * 0.72)}
              fill="none"
              stroke={towerColor}
              strokeWidth={0.18}
              strokeOpacity={0.85}
            />
            {/* Center pillar glow */}
            <circle r={0.75} fill={towerColor} fillOpacity={0.85} />
            <text
              transform={counterRotate}
              y={0.34}
              textAnchor="middle"
              fontSize={1.0}
              fontWeight="bold"
              fill="#0f172a"
            >
              {playersInside}/{required}
            </text>
          </g>
        );
      }

      case 'tether': {
        const p1 = resolvePos(ev.fromActorId, ev.fromX ?? 0, ev.fromY ?? 0);
        const p2 = resolvePos(ev.toActorId, ev.toX ?? 0, ev.toY ?? 0);
        const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const safeDist = ev.safeDistance ?? 14;
        const isSafe = ev.style === 'stretch' && dist >= safeDist;
        const lineColor = m.isResolving
          ? '#ffffff'
          : ev.style === 'stretch'
            ? isSafe
              ? '#34d399'
              : ev.color ?? '#c084fc'
            : ev.color ?? '#f43f5e';

        const draggable = !ev.fromActorId || !ev.toActorId;

        return (
          <g
            key={ev.id}
            opacity={dimFactor}
            style={{ cursor: mode === 'edit' ? (draggable ? 'grab' : 'pointer') : 'default' }}
            onPointerDown={handleMechPointerDown}
          >
            {/* Outer glow */}
            <line
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              stroke={lineColor}
              strokeWidth={isSafe ? 0.55 : 0.85}
              strokeOpacity={0.28}
              strokeLinecap="round"
            />
            {/* Core tether line */}
            <line
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              stroke={isSelected ? '#38bdf8' : lineColor}
              strokeWidth={isSafe ? 0.24 : 0.36}
              strokeDasharray={ev.style === 'dashed' ? '0.9 0.6' : undefined}
              strokeLinecap="round"
            />
            {ev.style === 'stretch' && (
              <g
                transform={`translate(${(p1.x + p2.x) / 2}, ${(p1.y + p2.y) / 2})${
                  counterRotate ? ` ${counterRotate}` : ''
                }`}
              >
                <rect
                  x={-2.1}
                  y={-0.85}
                  width={4.2}
                  height={1.7}
                  rx={0.5}
                  fill="#0f172a"
                  fillOpacity={0.85}
                  stroke={lineColor}
                  strokeWidth={0.14}
                />
                <text
                  y={0.38}
                  textAnchor="middle"
                  fontSize={0.95}
                  fontWeight="bold"
                  fill={lineColor}
                >
                  {isSafe ? 'OK' : `${dist.toFixed(0)}m`}
                </text>
              </g>
            )}
          </g>
        );
      }

      case 'knockback': {
        const pos = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
        const kbColor = ev.color ?? '#38bdf8';
        const wave = (frame.time * 1.4) % 1;
        const draggable = !ev.sourceActorId;

        if (ev.direction === 'linear') {
          const ang = ev.angle ?? 180;
          return (
            <g
              key={ev.id}
              transform={`translate(${pos.x}, ${pos.y}) rotate(${ang})`}
              opacity={dimFactor}
              style={{ cursor: mode === 'edit' ? (draggable ? 'grab' : 'pointer') : 'default' }}
              onPointerDown={handleMechPointerDown}
            >
              {[-6, 0, 6].map((offsetX) => (
                <g key={offsetX} transform={`translate(${offsetX}, ${-wave * 4})`}>
                  <polyline
                    points="-1.3,1.2 0,-0.4 1.3,1.2"
                    fill="none"
                    stroke={isSelected ? '#38bdf8' : kbColor}
                    strokeWidth={isSelected ? 0.45 : 0.35}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <polyline
                    points="-1.3,3.2 0,1.6 1.3,3.2"
                    fill="none"
                    stroke={isSelected ? '#38bdf8' : kbColor}
                    strokeWidth={isSelected ? 0.45 : 0.35}
                    strokeOpacity={0.65}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              ))}
            </g>
          );
        }

        // Radial knockback
        return (
          <g
            key={ev.id}
            transform={`translate(${pos.x}, ${pos.y})`}
            opacity={dimFactor}
            style={{ cursor: mode === 'edit' ? (draggable ? 'grab' : 'pointer') : 'default' }}
            onPointerDown={handleMechPointerDown}
          >
            {/* Expanding pulse ring */}
            <circle
              r={1.5 + wave * Math.min(ev.distance, 10)}
              fill="none"
              stroke={kbColor}
              strokeWidth={0.28}
              strokeOpacity={1 - wave}
            />
            {/* Distance guide ring */}
            <circle
              r={ev.distance}
              fill="none"
              stroke={isSelected ? '#38bdf8' : kbColor}
              strokeWidth={isSelected ? 0.32 : 0.18}
              strokeDasharray="0.8 0.8"
              strokeOpacity={isSelected ? 0.9 : 0.55}
            />
            {/* 8 outward chevrons */}
            {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
              <g key={a} transform={`rotate(${a}) translate(0, ${-3.2 - wave * 2.4})`}>
                <polyline
                  points="-0.9,0.9 0,-0.2 0.9,0.9"
                  fill="none"
                  stroke={kbColor}
                  strokeWidth={0.32}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            ))}
          </g>
        );
      }

      default:
        return null;
    }
  };

  const renderTrajectories = () => {
    if (!showTrajectories) return null;

    const elements: React.ReactNode[] = [];

    // 1. If a specific actor is focused, draw their full timeline trajectory with numbered nodes
    if (focusActorId && frame.actors[focusActorId]) {
      const pts = getActorFullPath(plan, focusActorId, frame.time);
      const color = getActorColor(frame.actors[focusActorId].def);
      if (pts.length > 1) {
        const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
        elements.push(
          <g key="focus-full-path">
            <path
              d={d}
              fill="none"
              stroke={color}
              strokeWidth={0.32}
              strokeDasharray="0.9 0.5"
              strokeOpacity={0.75}
            />
            {pts.map((p, idx) => (
              <g
                key={`wp-${idx}`}
                transform={`translate(${p.x}, ${p.y})${counterRotate ? ` ${counterRotate}` : ''}`}
              >
                <circle r={0.55} fill="#0f172a" stroke={color} strokeWidth={0.18} />
                <text
                  y={0.25}
                  textAnchor="middle"
                  fontSize={0.65}
                  fontWeight="bold"
                  fill="#f8fafc"
                >
                  {idx + 1}
                </text>
              </g>
            ))}
          </g>
        );
      }
    }

    // 2. For all moving players in the current step segment, show subtle next-target arrows
    for (const actor of Object.values(frame.actors)) {
      if (!actor.visible || actor.def.kind !== 'player') continue;
      if (!actor.isMoving || actor.nextX === undefined || actor.nextY === undefined) continue;
      const isFocused = !focusActorId || focusActorId === actor.def.id;
      const color = getActorColor(actor.def);
      const dist = Math.hypot(actor.nextX - actor.x, actor.nextY - actor.y);
      if (dist < 0.4) continue;

      elements.push(
        <line
          key={`seg-${actor.def.id}`}
          x1={actor.x}
          y1={actor.y}
          x2={actor.nextX}
          y2={actor.nextY}
          stroke={color}
          strokeWidth={isFocused ? 0.25 : 0.14}
          strokeDasharray="0.55 0.4"
          strokeOpacity={isFocused ? 0.7 : 0.2}
          markerEnd={isFocused ? 'url(#arrow-head)' : undefined}
        />
      );
    }

    return <g>{elements}</g>;
  };

  const renderBoss = (actor: EvaluatedActor) => {
    const bossR = actor.def.radius ?? 4.0;
    const color = getActorColor(actor.def);
    const isSelected = selection?.kind === 'actor' && selection.id === actor.def.id;
    // FF14 target circle: front arc (270 degrees, gap at rear 135..225)
    const frontArc = describeArcPath(0, 0, bossR, 225, 135);
    const rearLeftTick = polarToCartesian(0, 0, bossR, 225);
    const rearRightTick = polarToCartesian(0, 0, bossR, 135);
    const sideLeft = polarToCartesian(0, 0, bossR, 270);
    const sideRight = polarToCartesian(0, 0, bossR, 90);

    return (
      <g
        key={actor.def.id}
        transform={`translate(${actor.x}, ${actor.y})`}
        style={{ cursor: mode === 'edit' ? 'grab' : 'default' }}
        onPointerDown={(e) => {
          if (mode !== 'edit' || e.button !== 0) return;
          e.stopPropagation();
          onSelect({ kind: 'actor', id: actor.def.id });
          setDragState({ kind: 'actor', id: actor.def.id });
        }}
      >
        <g transform={`rotate(${actor.facing})`}>
          {/* Soft boss area */}
          <circle r={bossR} fill={color} fillOpacity={0.1} />

          {/* Target ring with rear 90-deg positional gap */}
          <path
            d={frontArc}
            fill="none"
            stroke={isSelected ? '#38bdf8' : color}
            strokeWidth={isSelected ? 0.42 : 0.3}
            strokeLinecap="round"
          />

          {/* Rear positional indicator (subtle dashed arc) */}
          <path
            d={describeArcPath(0, 0, bossR, 138, 222)}
            fill="none"
            stroke={color}
            strokeWidth={0.14}
            strokeDasharray="0.45 0.45"
            strokeOpacity={0.45}
          />

          {/* Flank / Rear boundary ticks */}
          {[rearLeftTick, rearRightTick, sideLeft, sideRight].map((pt, idx) => (
            <circle key={idx} cx={pt.x} cy={pt.y} r={0.22} fill={color} fillOpacity={0.8} />
          ))}

          {/* Front facing arrowhead */}
          <polygon
            points={`0,${-bossR - 1.35} -0.95,${-bossR + 0.15} 0.95,${-bossR + 0.15}`}
            fill={isSelected ? '#38bdf8' : color}
            stroke="#0f172a"
            strokeWidth={0.15}
          />

          {/* Rotate handle in edit mode */}
          {mode === 'edit' && (
            <circle
              cx={0}
              cy={-bossR - 1.8}
              r={0.65}
              fill="#38bdf8"
              stroke="#0f172a"
              strokeWidth={0.18}
              style={{ cursor: 'crosshair' }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                onSelect({ kind: 'actor', id: actor.def.id });
                setDragState({ kind: 'actor_rotate', id: actor.def.id });
              }}
            />
          )}
        </g>

        {/* Center boss core */}
        <circle
          r={Math.min(1.6, bossR * 0.42)}
          fill="#1e1b4b"
          stroke={color}
          strokeWidth={0.22}
        />
        <text
          transform={counterRotate}
          y={0.35}
          textAnchor="middle"
          fontSize={1.05}
          fontWeight="700"
          fill="#f3e8ff"
          style={{ pointerEvents: 'none', userSelect: 'none' }}
        >
          BOSS
        </text>
      </g>
    );
  };

  const renderPlayer = (actor: EvaluatedActor) => {
    const pr = actor.def.radius ?? 1.05;
    const color = getActorColor(actor.def);
    const isFocused = !focusActorId || focusActorId === actor.def.id;
    const isHighlighted = focusActorId === actor.def.id;
    const isSelected = selection?.kind === 'actor' && selection.id === actor.def.id;
    const label = showJobNames && actor.def.job ? actor.def.job : actor.def.name;
    const debuffs = frame.debuffsByActor[actor.def.id] ?? [];
    const headMarkers = frame.headMarkersByActor[actor.def.id] ?? [];

    return (
      <g
        key={actor.def.id}
        transform={`translate(${actor.x}, ${actor.y})`}
        opacity={isFocused ? 1 : 0.28}
        style={{ cursor: mode === 'edit' ? 'grab' : 'pointer' }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          if (mode === 'view') {
            capturePointer(e.pointerId);
            setDragState({
              kind: 'pan',
              button: 0,
              startClientX: e.clientX,
              startClientY: e.clientY,
              startPanX: viewport.panX,
              startPanY: viewport.panY,
              moved: false,
              clickTarget: { kind: 'actor', id: actor.def.id },
            });
            return;
          }
          onSelect({ kind: 'actor', id: actor.def.id });
          setDragState({ kind: 'actor', id: actor.def.id });
        }}
      >
        <g transform={counterRotate}>
          {/* Highlight glow ring */}
          {(isHighlighted || isSelected) && (
            <circle
              r={pr + 0.55}
              fill="none"
              stroke={isSelected ? '#38bdf8' : '#fde047'}
              strokeWidth={0.28}
              strokeDasharray={isSelected ? '0.6 0.35' : undefined}
            />
          )}

          {/* Drop shadow */}
          <circle cy={0.18} r={pr} fill="rgba(0,0,0,0.45)" />

          {/* Player token */}
          <circle
            r={pr}
            fill={color}
            stroke="#f8fafc"
            strokeWidth={isHighlighted ? 0.24 : 0.16}
          />

          {/* Role / Job label */}
          <text
            y={0.34}
            textAnchor="middle"
            fontSize={label.length >= 3 ? 0.78 : 0.92}
            fontWeight="800"
            fill="#ffffff"
            style={{ pointerEvents: 'none', userSelect: 'none' }}
          >
            {label}
          </text>

          {/* Head markers above player */}
          {headMarkers.map((hm, idx) => (
            <g key={hm.id} transform={`translate(${idx * 1.4}, ${-pr - 1.15})`}>
              <polygon
                points="0,-0.85 0.75,0 0,0.85 -0.75,0"
                fill={hm.markerColor}
                stroke="#0f172a"
                strokeWidth={0.15}
              />
              <text
                y={0.28}
                textAnchor="middle"
                fontSize={0.82}
                fontWeight="900"
                fill="#0f172a"
                style={{ pointerEvents: 'none', userSelect: 'none' }}
              >
                {hm.markerText}
              </text>
            </g>
          ))}

          {/* Debuffs below player */}
          {debuffs.length > 0 && (
            <g transform={`translate(${-((debuffs.length - 1) * 1.15)}, ${pr + 1.05})`}>
              {debuffs.map((db, idx) => (
                <g key={db.id} transform={`translate(${idx * 2.3}, 0)`}>
                  <rect
                    x={-1.05}
                    y={-0.75}
                    width={2.1}
                    height={1.5}
                    rx={0.3}
                    fill="#0f172a"
                    stroke={db.iconColor}
                    strokeWidth={0.16}
                  />
                  <text
                    x={-0.38}
                    y={0.28}
                    textAnchor="middle"
                    fontSize={0.72}
                    fontWeight="800"
                    fill={db.iconColor}
                    style={{ pointerEvents: 'none', userSelect: 'none' }}
                  >
                    {db.shortLabel}
                  </text>
                  <text
                    x={0.5}
                    y={0.28}
                    textAnchor="middle"
                    fontSize={0.68}
                    fontWeight="700"
                    fill="#f8fafc"
                    style={{ pointerEvents: 'none', userSelect: 'none' }}
                  >
                    {Math.ceil(db.remainingSec)}
                  </text>
                </g>
              ))}
            </g>
          )}
        </g>
      </g>
    );
  };

  const renderSelectedMechanicHandles = () => {
    if (mode !== 'edit' || selection?.kind !== 'mechanic' || selection.ids.length !== 1) return null;
    const active = frame.activeMechanics.find((m) => m.event.id === selection.ids[0]);
    if (!active) return null;
    const ev = active.event;

    const startHandleDrag = (e: React.PointerEvent, handle: MechanicHandleKind) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      capturePointer(e.pointerId);
      setDragState({ kind: 'mechanic_handle', id: ev.id, handle });
    };

    const renderSizeHandle = (
      key: string,
      x: number,
      y: number,
      handle: MechanicHandleKind,
      title: string,
      variant: 'primary' | 'secondary' = 'primary'
    ) => (
      <g
        key={key}
        transform={`translate(${x}, ${y})`}
        style={{ cursor: 'pointer' }}
        onPointerDown={(e) => startHandleDrag(e, handle)}
      >
        <title>{title}</title>
        <circle r={1.25} fill="transparent" />
        {variant === 'primary' ? (
          <rect
            x={-0.55}
            y={-0.55}
            width={1.1}
            height={1.1}
            rx={0.22}
            fill="#f8fafc"
            stroke="#0284c7"
            strokeWidth={0.22}
          />
        ) : (
          <rect
            x={-0.5}
            y={-0.5}
            width={1.0}
            height={1.0}
            rx={0.18}
            transform="rotate(45)"
            fill="#fef3c7"
            stroke="#d97706"
            strokeWidth={0.22}
          />
        )}
      </g>
    );

    const renderRotateHandle = (
      key: string,
      x: number,
      y: number,
      handle: MechanicHandleKind,
      title: string
    ) => (
      <g
        key={key}
        transform={`translate(${x}, ${y})`}
        style={{ cursor: 'crosshair' }}
        onPointerDown={(e) => startHandleDrag(e, handle)}
      >
        <title>{title}</title>
        <circle r={1.3} fill="transparent" />
        <circle r={0.62} fill="#0ea5e9" stroke="#f8fafc" strokeWidth={0.2} />
        <circle r={0.18} fill="#f8fafc" />
      </g>
    );

    switch (ev.type) {
      case 'aoe_circle':
      case 'stack':
      case 'tower': {
        const pos =
          ev.type === 'tower'
            ? { x: ev.x, y: ev.y }
            : resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
        const visR = Math.min(ev.radius, r + 2.5);
        return (
          <g>
            {[0, 90, 180, 270].map((deg) => {
              const p = polarToCartesian(pos.x, pos.y, visR, deg);
              return renderSizeHandle(
                `cr-${deg}`,
                p.x,
                p.y,
                'circle_radius',
                'ドラッグして半径を変更 (Shiftで0.5m刻み)',
                'primary'
              );
            })}
          </g>
        );
      }

      case 'aoe_donut': {
        const pos = resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
        const visIn = Math.min(ev.innerRadius, r + 2);
        const visOut = Math.min(ev.outerRadius, r + 2.5);
        return (
          <g>
            {[90, 270].map((deg) => {
              const p = polarToCartesian(pos.x, pos.y, visIn, deg);
              return renderSizeHandle(
                `di-${deg}`,
                p.x,
                p.y,
                'donut_inner',
                'ドラッグして内半径を変更 (Shiftで0.5m刻み)',
                'secondary'
              );
            })}
            {[0, 180].map((deg) => {
              const p = polarToCartesian(pos.x, pos.y, visOut, deg);
              return renderSizeHandle(
                `do-${deg}`,
                p.x,
                p.y,
                'donut_outer',
                'ドラッグして外半径を変更 (Shiftで0.5m刻み)',
                'primary'
              );
            })}
          </g>
        );
      }

      case 'aoe_cone': {
        const pos = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
        const sourceFacing =
          ev.useSourceFacing && ev.sourceActorId && frame.actors[ev.sourceActorId]
            ? frame.actors[ev.sourceActorId].facing
            : 0;
        const centerAngle = normalizeAngle(sourceFacing + (ev.angle ?? 0));
        const visR = Math.min(ev.radius, r + 2);
        const radiusPt = polarToCartesian(pos.x, pos.y, visR, centerAngle);
        const rotatePt = polarToCartesian(pos.x, pos.y, Math.max(2.5, visR * 0.5), centerAngle);
        const leftPt = polarToCartesian(
          pos.x,
          pos.y,
          Math.max(2.5, visR * 0.72),
          centerAngle - ev.spreadAngle / 2
        );
        const rightPt = polarToCartesian(
          pos.x,
          pos.y,
          Math.max(2.5, visR * 0.72),
          centerAngle + ev.spreadAngle / 2
        );

        return (
          <g>
            <line
              x1={pos.x}
              y1={pos.y}
              x2={radiusPt.x}
              y2={radiusPt.y}
              stroke="#38bdf8"
              strokeWidth={0.14}
              strokeDasharray="0.45 0.35"
              strokeOpacity={0.75}
              style={{ pointerEvents: 'none' }}
            />
            {renderRotateHandle(
              'cone-angle',
              rotatePt.x,
              rotatePt.y,
              'cone_angle',
              'ドラッグして扇の向きを変更 (Shiftで1°刻み)'
            )}
            {renderSizeHandle(
              'cone-spread-l',
              leftPt.x,
              leftPt.y,
              'cone_spread',
              'ドラッグして扇の開き角を変更 (Shiftで1°刻み)',
              'secondary'
            )}
            {renderSizeHandle(
              'cone-spread-r',
              rightPt.x,
              rightPt.y,
              'cone_spread',
              'ドラッグして扇の開き角を変更 (Shiftで1°刻み)',
              'secondary'
            )}
            {renderSizeHandle(
              'cone-radius',
              radiusPt.x,
              radiusPt.y,
              'cone_radius',
              'ドラッグして扇の距離を変更 (Shiftで0.5m刻み)',
              'primary'
            )}
          </g>
        );
      }

      case 'aoe_line': {
        const origin = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
        const hasTargetActor = Boolean(ev.targetActorId && frame.actors[ev.targetActorId]);
        const angle = hasTargetActor
          ? angleBetweenPoints(
              origin.x,
              origin.y,
              frame.actors[ev.targetActorId!].x,
              frame.actors[ev.targetActorId!].y
            )
          : ev.angle ?? 0;
        const rad = degToRadFF14(angle);
        const fwdX = Math.cos(rad);
        const fwdY = Math.sin(rad);
        const rightX = -Math.sin(rad);
        const rightY = Math.cos(rad);
        const toWorld = (lx: number, ly: number) => ({
          x: origin.x + rightX * lx + fwdX * ly,
          y: origin.y + rightY * lx + fwdY * ly,
        });

        const visLen = Math.min(ev.length, r * 1.45);
        const lenPt = toWorld(0, visLen);
        const widthL = toWorld(-ev.width / 2, visLen * 0.5);
        const widthR = toWorld(ev.width / 2, visLen * 0.5);
        const rotPt = toWorld(0, Math.max(2.5, visLen * 0.75));

        return (
          <g>
            <line
              x1={origin.x}
              y1={origin.y}
              x2={lenPt.x}
              y2={lenPt.y}
              stroke="#38bdf8"
              strokeWidth={0.14}
              strokeDasharray="0.45 0.35"
              strokeOpacity={0.75}
              style={{ pointerEvents: 'none' }}
            />
            {renderSizeHandle(
              'line-width-l',
              widthL.x,
              widthL.y,
              'line_width',
              'ドラッグして直線の幅を変更 (Shiftで0.5m刻み)',
              'secondary'
            )}
            {renderSizeHandle(
              'line-width-r',
              widthR.x,
              widthR.y,
              'line_width',
              'ドラッグして直線の幅を変更 (Shiftで0.5m刻み)',
              'secondary'
            )}
            {renderSizeHandle(
              'line-length',
              lenPt.x,
              lenPt.y,
              'line_length',
              'ドラッグして直線の長さを変更 (Shiftで0.5m刻み)',
              'primary'
            )}
            {!hasTargetActor &&
              renderRotateHandle(
                'line-angle',
                rotPt.x,
                rotPt.y,
                'line_angle',
                'ドラッグして直線の角度を変更 (Shiftで1°刻み)'
              )}
          </g>
        );
      }

      case 'aoe_cross': {
        const pos = resolvePos(ev.targetActorId, ev.x ?? 0, ev.y ?? 0);
        const angle = ev.angle ?? 0;
        const rad = degToRadFF14(angle);
        const fwdX = Math.cos(rad);
        const fwdY = Math.sin(rad);
        const rightX = -Math.sin(rad);
        const rightY = Math.cos(rad);
        const toWorld = (lx: number, ly: number) => ({
          x: pos.x + rightX * lx + fwdX * ly,
          y: pos.y + rightY * lx + fwdY * ly,
        });

        const visHalfLen = Math.min(ev.length / 2, r + 1.5);
        const lenPt = toWorld(0, visHalfLen);
        const widthL = toWorld(-ev.width / 2, visHalfLen * 0.55);
        const widthR = toWorld(ev.width / 2, visHalfLen * 0.55);
        const rotPt = toWorld(Math.max(2.5, visHalfLen * 0.65), 0);

        return (
          <g>
            <line
              x1={pos.x}
              y1={pos.y}
              x2={rotPt.x}
              y2={rotPt.y}
              stroke="#38bdf8"
              strokeWidth={0.14}
              strokeDasharray="0.45 0.35"
              strokeOpacity={0.75}
              style={{ pointerEvents: 'none' }}
            />
            {renderSizeHandle(
              'cross-width-l',
              widthL.x,
              widthL.y,
              'cross_width',
              'ドラッグして十字の幅を変更 (Shiftで0.5m刻み)',
              'secondary'
            )}
            {renderSizeHandle(
              'cross-width-r',
              widthR.x,
              widthR.y,
              'cross_width',
              'ドラッグして十字の幅を変更 (Shiftで0.5m刻み)',
              'secondary'
            )}
            {renderSizeHandle(
              'cross-length',
              lenPt.x,
              lenPt.y,
              'cross_length',
              'ドラッグして十字の長さを変更 (Shiftで0.5m刻み)',
              'primary'
            )}
            {renderRotateHandle(
              'cross-angle',
              rotPt.x,
              rotPt.y,
              'cross_angle',
              'ドラッグして十字の角度を変更 (Shiftで1°刻み)'
            )}
          </g>
        );
      }

      case 'knockback': {
        const pos = resolvePos(ev.sourceActorId, ev.x ?? 0, ev.y ?? 0);
        if (ev.direction === 'linear') {
          const rotPt = polarToCartesian(pos.x, pos.y, 7, ev.angle ?? 180);
          return (
            <g>
              <line
                x1={pos.x}
                y1={pos.y}
                x2={rotPt.x}
                y2={rotPt.y}
                stroke="#38bdf8"
                strokeWidth={0.14}
                strokeDasharray="0.45 0.35"
                style={{ pointerEvents: 'none' }}
              />
              {renderRotateHandle(
                'kb-angle',
                rotPt.x,
                rotPt.y,
                'kb_angle',
                'ドラッグしてノックバック方向を変更 (Shiftで1°刻み)'
              )}
            </g>
          );
        }
        const visDist = Math.min(ev.distance, r + 2);
        return (
          <g>
            {[90, 270].map((deg) => {
              const p = polarToCartesian(pos.x, pos.y, visDist, deg);
              return renderSizeHandle(
                `kb-dist-${deg}`,
                p.x,
                p.y,
                'kb_distance',
                'ドラッグしてノックバック距離を変更 (Shiftで0.5m刻み)',
                'primary'
              );
            })}
          </g>
        );
      }

      case 'tether': {
        return (
          <g>
            {!ev.fromActorId &&
              renderSizeHandle(
                'tether-from',
                ev.fromX ?? 0,
                ev.fromY ?? 0,
                'tether_from',
                'ドラッグして線の始点を移動',
                'primary'
              )}
            {!ev.toActorId &&
              renderSizeHandle(
                'tether-to',
                ev.toX ?? 0,
                ev.toY ?? 0,
                'tether_to',
                'ドラッグして線の終点を移動',
                'secondary'
              )}
          </g>
        );
      }

      default:
        return null;
    }
  };

  const renderAnnotations = () => {
    const list = (plan.annotations ?? []).filter((a) => isAnnotationVisibleAt(a, frame.time));
    if (list.length === 0) return null;

    return (
      <g>
        {list.map((ann) => {
          const isSelected = mode === 'edit' && selection?.kind === 'annotation' && selection.id === ann.id;
          const opacity = ann.opacity ?? 1;

          const handlePointerDown = (e: React.PointerEvent) => {
            if (mode !== 'edit' || e.button !== 0 || placementTool !== null) return;
            e.stopPropagation();
            const world = clientToWorld(e.clientX, e.clientY, false);
            capturePointer(e.pointerId);
            onSelect({ kind: 'annotation', id: ann.id });
            setDragState({
              kind: 'annotation',
              id: ann.id,
              offsetX: world.x - ann.x,
              offsetY: world.y - ann.y,
            });
          };

          if (ann.kind === 'shape') {
            const w = Math.max(0.8, ann.width);
            const h = Math.max(0.8, ann.height);
            const hw = w / 2;
            const hh = h / 2;
            const strokeW = Math.max(0.12, ann.strokeWidth ?? 0.35);
            const fillColor = ann.fillColor ?? ann.color;
            const fillOpacity = ann.fillOpacity ?? 0.18;
            const dash = ann.dashed ? `${strokeW * 2.4} ${strokeW * 1.8}` : undefined;

            let shapeEl: React.ReactNode = null;
            switch (ann.shape) {
              case 'circle':
                shapeEl = (
                  <ellipse
                    cx={0}
                    cy={0}
                    rx={hw}
                    ry={hh}
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={ann.color}
                    strokeWidth={strokeW}
                    strokeDasharray={dash}
                  />
                );
                break;
              case 'square':
                shapeEl = (
                  <rect
                    x={-hw}
                    y={-hh}
                    width={w}
                    height={h}
                    rx={0.25}
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={ann.color}
                    strokeWidth={strokeW}
                    strokeDasharray={dash}
                  />
                );
                break;
              case 'triangle':
                shapeEl = (
                  <polygon
                    points={`0,${-hh} ${hw},${hh} ${-hw},${hh}`}
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={ann.color}
                    strokeWidth={strokeW}
                    strokeLinejoin="round"
                    strokeDasharray={dash}
                  />
                );
                break;
              case 'diamond':
                shapeEl = (
                  <polygon
                    points={`0,${-hh} ${hw},0 0,${hh} ${-hw},0`}
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={ann.color}
                    strokeWidth={strokeW}
                    strokeLinejoin="round"
                    strokeDasharray={dash}
                  />
                );
                break;
              case 'cross':
                shapeEl = (
                  <g>
                    <rect
                      x={-hw}
                      y={-hh}
                      width={w}
                      height={h}
                      fill="transparent"
                    />
                    <line
                      x1={-hw}
                      y1={-hh}
                      x2={hw}
                      y2={hh}
                      stroke={ann.color}
                      strokeWidth={Math.max(0.3, strokeW * 1.4)}
                      strokeLinecap="round"
                      strokeDasharray={dash}
                    />
                    <line
                      x1={hw}
                      y1={-hh}
                      x2={-hw}
                      y2={hh}
                      stroke={ann.color}
                      strokeWidth={Math.max(0.3, strokeW * 1.4)}
                      strokeLinecap="round"
                      strokeDasharray={dash}
                    />
                  </g>
                );
                break;
              case 'line':
                shapeEl = (
                  <g>
                    <line
                      x1={0}
                      y1={hh}
                      x2={0}
                      y2={-hh}
                      stroke="transparent"
                      strokeWidth={Math.max(1.4, strokeW * 3)}
                    />
                    <line
                      x1={0}
                      y1={hh}
                      x2={0}
                      y2={-hh}
                      stroke={ann.color}
                      strokeWidth={strokeW}
                      strokeLinecap="round"
                      strokeDasharray={dash}
                    />
                  </g>
                );
                break;
              case 'arrow': {
                const headLen = Math.min(h * 0.45, Math.max(w * 0.85, 1.3));
                const headHalfW = Math.max(0.55, hw);
                const shaftHalfW = Math.max(0.16, Math.min(headHalfW * 0.44, w * 0.2));
                const neckY = -hh + headLen;
                const pts = [
                  `0,${-hh}`,
                  `${headHalfW},${neckY}`,
                  `${shaftHalfW},${neckY}`,
                  `${shaftHalfW},${hh}`,
                  `${-shaftHalfW},${hh}`,
                  `${-shaftHalfW},${neckY}`,
                  `${-headHalfW},${neckY}`,
                ].join(' ');
                shapeEl = (
                  <polygon
                    points={pts}
                    fill={fillColor}
                    fillOpacity={fillOpacity}
                    stroke={ann.color}
                    strokeWidth={strokeW * 0.75}
                    strokeLinejoin="round"
                    strokeDasharray={dash}
                  />
                );
                break;
              }
            }

            return (
              <g
                key={ann.id}
                transform={`translate(${ann.x}, ${ann.y}) rotate(${ann.rotation})`}
                opacity={opacity}
                style={{
                  cursor: mode === 'edit' && placementTool === null ? 'move' : 'default',
                  pointerEvents: mode === 'edit' ? 'auto' : 'none',
                }}
                onPointerDown={handlePointerDown}
              >
                {shapeEl}
                {isSelected && (
                  <rect
                    x={-hw - 0.3}
                    y={-hh - 0.3}
                    width={w + 0.6}
                    height={h + 0.6}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth={0.14}
                    strokeDasharray="0.45 0.35"
                    style={{ pointerEvents: 'none' }}
                  />
                )}
              </g>
            );
          }

          // Text annotation
          const box = estimateTextBox(ann);
          const hw = box.width / 2;
          const hh = box.height / 2;
          const bgOpacity = ann.backgroundOpacity ?? 0;

          return (
            <g
              key={ann.id}
              transform={`translate(${ann.x}, ${ann.y}) rotate(${ann.rotation})`}
              opacity={opacity}
              style={{
                cursor: mode === 'edit' && placementTool === null ? 'move' : 'default',
                pointerEvents: mode === 'edit' ? 'auto' : 'none',
              }}
              onPointerDown={handlePointerDown}
            >
              <rect
                x={-hw}
                y={-hh}
                width={box.width}
                height={box.height}
                rx={0.45}
                fill={ann.backgroundColor ?? '#0f172a'}
                fillOpacity={bgOpacity}
                stroke={isSelected ? '#38bdf8' : 'none'}
                strokeWidth={isSelected ? 0.16 : 0}
                strokeDasharray={isSelected ? '0.45 0.35' : undefined}
              />
              {box.lines.map((line, idx) => {
                const offsetY = (idx - (box.lines.length - 1) / 2) * box.lineHeight;
                return (
                  <text
                    key={idx}
                    x={0}
                    y={offsetY}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontFamily={ann.fontFamily}
                    fontSize={box.svgFontSize}
                    fontWeight={ann.fontWeight ?? 'bold'}
                    fill={ann.color}
                    stroke={bgOpacity < 0.3 ? '#020617' : 'none'}
                    strokeWidth={bgOpacity < 0.3 ? box.svgFontSize * 0.14 : 0}
                    paintOrder="stroke"
                    style={{ pointerEvents: 'none', userSelect: 'none' }}
                  >
                    {line}
                  </text>
                );
              })}
            </g>
          );
        })}
      </g>
    );
  };

  const renderSelectedAnnotationHandles = () => {
    if (mode !== 'edit' || selection?.kind !== 'annotation') return null;
    const ann = (plan.annotations ?? []).find((a) => a.id === selection.id);
    if (!ann || !isAnnotationVisibleAt(ann, frame.time)) return null;

    const toWorld = (lx: number, ly: number) => {
      const rad = (ann.rotation * Math.PI) / 180;
      return {
        x: ann.x + lx * Math.cos(rad) - ly * Math.sin(rad),
        y: ann.y + lx * Math.sin(rad) + ly * Math.cos(rad),
      };
    };

    const startRotate = (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      capturePointer(e.pointerId);
      setDragState({ kind: 'annotation_rotate', id: ann.id });
    };

    const startResize = (
      e: React.PointerEvent,
      resizeMode: 'corner' | 'width' | 'height' | 'text_size'
    ) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      capturePointer(e.pointerId);
      const world = clientToWorld(e.clientX, e.clientY, false);
      setDragState({
        kind: 'annotation_resize',
        id: ann.id,
        mode: resizeMode,
        startDist: Math.hypot(world.x - ann.x, world.y - ann.y),
        startFontSize: ann.kind === 'text' ? ann.fontSize : 18,
      });
    };

    const renderHandleBox = (
      key: string,
      pt: { x: number; y: number },
      resizeMode: 'corner' | 'width' | 'height' | 'text_size',
      title: string,
      variant: 'primary' | 'secondary' = 'primary'
    ) => (
      <g
        key={key}
        transform={`translate(${pt.x}, ${pt.y})`}
        style={{ cursor: 'pointer' }}
        onPointerDown={(e) => startResize(e, resizeMode)}
      >
        <title>{title}</title>
        <circle r={1.25} fill="transparent" />
        {variant === 'primary' ? (
          <rect
            x={-0.55}
            y={-0.55}
            width={1.1}
            height={1.1}
            rx={0.22}
            fill="#f8fafc"
            stroke="#0284c7"
            strokeWidth={0.22}
          />
        ) : (
          <rect
            x={-0.5}
            y={-0.5}
            width={1.0}
            height={1.0}
            rx={0.18}
            transform="rotate(45)"
            fill="#fef3c7"
            stroke="#d97706"
            strokeWidth={0.22}
          />
        )}
      </g>
    );

    const hw = ann.kind === 'shape' ? Math.max(0.8, ann.width) / 2 : estimateTextBox(ann).width / 2;
    const hh = ann.kind === 'shape' ? Math.max(0.8, ann.height) / 2 : estimateTextBox(ann).height / 2;
    const topCenter = toWorld(0, -hh);
    const rotPt = toWorld(0, -hh - 2.0);

    return (
      <g>
        {/* Rotation stem & handle */}
        <line
          x1={topCenter.x}
          y1={topCenter.y}
          x2={rotPt.x}
          y2={rotPt.y}
          stroke="#38bdf8"
          strokeWidth={0.14}
          strokeDasharray="0.4 0.3"
          style={{ pointerEvents: 'none' }}
        />
        <g
          transform={`translate(${rotPt.x}, ${rotPt.y})`}
          style={{ cursor: 'crosshair' }}
          onPointerDown={startRotate}
        >
          <title>ドラッグして回転 (Shiftで1°刻み)</title>
          <circle r={1.3} fill="transparent" />
          <circle r={0.62} fill="#0ea5e9" stroke="#f8fafc" strokeWidth={0.2} />
          <circle r={0.18} fill="#f8fafc" />
        </g>

        {ann.kind === 'shape' ? (
          ann.shape === 'arrow' || ann.shape === 'line' ? (
            <>
              {renderHandleBox(
                'ann-h-top',
                toWorld(0, -hh),
                'height',
                'ドラッグして長さを変更 (Shiftで0.5m刻み)',
                'primary'
              )}
              {renderHandleBox(
                'ann-h-bot',
                toWorld(0, hh),
                'height',
                'ドラッグして長さを変更 (Shiftで0.5m刻み)',
                'primary'
              )}
              {ann.shape === 'arrow' && (
                <>
                  {renderHandleBox(
                    'ann-w-r',
                    toWorld(hw, 0),
                    'width',
                    'ドラッグして幅を変更 (Shiftで0.5m刻み)',
                    'secondary'
                  )}
                  {renderHandleBox(
                    'ann-w-l',
                    toWorld(-hw, 0),
                    'width',
                    'ドラッグして幅を変更 (Shiftで0.5m刻み)',
                    'secondary'
                  )}
                </>
              )}
            </>
          ) : (
            <>
              {[
                { key: 'tl', lx: -hw, ly: -hh },
                { key: 'tr', lx: hw, ly: -hh },
                { key: 'br', lx: hw, ly: hh },
                { key: 'bl', lx: -hw, ly: hh },
              ].map((c) =>
                renderHandleBox(
                  `ann-c-${c.key}`,
                  toWorld(c.lx, c.ly),
                  'corner',
                  'ドラッグしてサイズ変更 (Shiftで縦横1:1)',
                  'primary'
                )
              )}
              {renderHandleBox(
                'ann-w-r',
                toWorld(hw, 0),
                'width',
                'ドラッグして幅を変更 (Shiftで0.5m刻み)',
                'secondary'
              )}
              {renderHandleBox(
                'ann-h-b',
                toWorld(0, hh),
                'height',
                'ドラッグして高さを変更 (Shiftで0.5m刻み)',
                'secondary'
              )}
            </>
          )
        ) : (
          <>
            {renderHandleBox(
              'ann-txt-br',
              toWorld(hw, hh),
              'text_size',
              'ドラッグしてフォントサイズを変更',
              'primary'
            )}
            {renderHandleBox(
              'ann-txt-tr',
              toWorld(hw, -hh),
              'text_size',
              'ドラッグしてフォントサイズを変更',
              'primary'
            )}
          </>
        )}
      </g>
    );
  };

  const bossActors = Object.values(frame.actors).filter((a) => a.visible && a.def.kind === 'boss');
  const playerActors = Object.values(frame.actors).filter((a) => a.visible && a.def.kind === 'player');

  const isPanning = dragState?.kind === 'pan' && dragState.moved;
  const svgCursorClass =
    mode === 'edit' && placementTool !== null
      ? 'cursor-crosshair'
      : isPanning
        ? 'cursor-grabbing'
        : mode === 'view' || viewport.zoom > 1.01
          ? 'cursor-grab'
          : 'cursor-default';

  return (
    <svg
      ref={svgRef}
      viewBox={`${vbMinX} ${vbMinY} ${vbWidth} ${vbHeight}`}
      preserveAspectRatio="xMidYMid meet"
      className={`h-full w-full select-none touch-none ${svgCursorClass}`}
      onPointerDownCapture={(e) => {
        if (e.pointerType === 'touch') {
          activeTouchPointersRef.current.set(e.pointerId, {
            clientX: e.clientX,
            clientY: e.clientY,
          });
          if (activeTouchPointersRef.current.size >= 2) {
            e.stopPropagation();
            for (const pid of activeTouchPointersRef.current.keys()) {
              capturePointer(pid);
            }
            if (dragState && dragState.kind !== 'pan') {
              onDragEnd?.();
            }
            setDragState(null);
            setDragHud(null);
            beginPinchIfReady();
            return;
          }
        }
        if (mode === 'edit' && placementTool !== null && e.button === 0) {
          e.stopPropagation();
          const world = clientToWorld(e.clientX, e.clientY, false);
          const limit = r + pad - 0.5;
          const x = clamp(round1(world.x), -limit, limit);
          const y = clamp(round1(world.y), -limit, limit);
          onPlaceAnnotation(x, y, placementTool);
        }
      }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={(e) => {
        if (e.pointerType === 'touch' || pinchStateRef.current) return;
        if (!dragState || dragState.kind !== 'pan') {
          handlePointerUp(e);
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button === 0 || e.button === 1 || e.button === 2) {
          if (e.button === 1) {
            e.preventDefault();
          }
          capturePointer(e.pointerId);
          setDragState({
            kind: 'pan',
            button: e.button,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startPanX: viewport.panX,
            startPanY: viewport.panY,
            moved: false,
          });
        }
      }}
    >
      <defs>
        <radialGradient id="arena-bg-grad" cx="50%" cy="50%" r="60%">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#0f172a" />
        </radialGradient>
        <clipPath id="arena-clip">
          {plan.arena.shape === 'circle' ? (
            <circle cx={0} cy={0} r={r} />
          ) : (
            <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={0.4} />
          )}
        </clipPath>
        <clipPath id="arena-clip-loose">
          {plan.arena.shape === 'circle' ? (
            <circle cx={0} cy={0} r={r + 1.5} />
          ) : (
            <rect x={-(r + 1.5)} y={-(r + 1.5)} width={(r + 1.5) * 2} height={(r + 1.5) * 2} />
          )}
        </clipPath>
        <marker
          id="arrow-head"
          viewBox="0 0 10 10"
          refX="7"
          refY="5"
          markerWidth="4.5"
          markerHeight="4.5"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#e2e8f0" />
        </marker>
      </defs>

      <g ref={worldGroupRef} transform={rotation !== 0 ? `rotate(${rotation})` : undefined}>
      {/* Outer arena decorative frame */}
      {plan.arena.shape === 'circle' ? (
        <>
          <circle
            cx={0}
            cy={0}
            r={r + 0.55}
            fill="none"
            stroke="rgba(245, 158, 11, 0.25)"
            strokeWidth={0.22}
          />
          <circle
            cx={0}
            cy={0}
            r={r}
            fill="url(#arena-bg-grad)"
            stroke="#475569"
            strokeWidth={0.32}
          />
        </>
      ) : (
        <>
          <rect
            x={-(r + 0.55)}
            y={-(r + 0.55)}
            width={(r + 0.55) * 2}
            height={(r + 0.55) * 2}
            rx={0.8}
            fill="none"
            stroke="rgba(245, 158, 11, 0.25)"
            strokeWidth={0.22}
          />
          <rect
            x={-r}
            y={-r}
            width={r * 2}
            height={r * 2}
            rx={0.4}
            fill="url(#arena-bg-grad)"
            stroke="#475569"
            strokeWidth={0.32}
          />
        </>
      )}

      {/* Optional background floor image */}
      {plan.arena.backgroundImage && (
        <image
          href={plan.arena.backgroundImage}
          x={-r}
          y={-r}
          width={r * 2}
          height={r * 2}
          preserveAspectRatio="xMidYMid slice"
          opacity={plan.arena.backgroundOpacity ?? 0.4}
          clipPath="url(#arena-clip)"
        />
      )}

      {/* Floor pattern */}
      {renderArenaPattern()}

      {/* Cardinal compass labels (N/E/S/W) */}
      <g style={{ pointerEvents: 'none', userSelect: 'none' }}>
        <g transform={`translate(0, ${-(r + 2.05)})${counterRotate ? ` ${counterRotate}` : ''}`}>
          <text
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={1.8}
            fontWeight="800"
            fill="#f59e0b"
          >
            N
          </text>
        </g>
        <g transform={`translate(${r + 2.05}, 0)${counterRotate ? ` ${counterRotate}` : ''}`}>
          <text
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={1.45}
            fontWeight="700"
            fill="#64748b"
          >
            E
          </text>
        </g>
        <g transform={`translate(0, ${r + 2.05})${counterRotate ? ` ${counterRotate}` : ''}`}>
          <text
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={1.45}
            fontWeight="700"
            fill="#64748b"
          >
            S
          </text>
        </g>
        <g transform={`translate(${-(r + 2.05)}, 0)${counterRotate ? ` ${counterRotate}` : ''}`}>
          <text
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={1.45}
            fontWeight="700"
            fill="#64748b"
          >
            W
          </text>
        </g>
      </g>

      {/* Field markers (A-D, 1-4) */}
      <g>
        {plan.arena.markers.map((mk) => {
          const isSelected = selection?.kind === 'marker' && selection.id === mk.id;
          return (
            <g
              key={mk.id}
              transform={`translate(${mk.x}, ${mk.y})`}
              style={{ cursor: mode === 'edit' ? 'grab' : 'default' }}
              onPointerDown={(e) => {
                if (mode !== 'edit' || e.button !== 0) return;
                e.stopPropagation();
                onSelect({ kind: 'marker', id: mk.id });
                setDragState({ kind: 'marker', id: mk.id });
              }}
            >
              {mk.shape === 'circle' ? (
                <circle
                  r={1.45}
                  fill={mk.color}
                  fillOpacity={0.14}
                  stroke={isSelected ? '#38bdf8' : mk.color}
                  strokeWidth={isSelected ? 0.3 : 0.2}
                  strokeOpacity={0.78}
                />
              ) : (
                <rect
                  x={-1.35}
                  y={-1.35}
                  width={2.7}
                  height={2.7}
                  rx={0.28}
                  fill={mk.color}
                  fillOpacity={0.14}
                  stroke={isSelected ? '#38bdf8' : mk.color}
                  strokeWidth={isSelected ? 0.3 : 0.2}
                  strokeOpacity={0.78}
                />
              )}
              <text
                transform={counterRotate}
                dominantBaseline="central"
                y={0.04}
                textAnchor="middle"
                fontSize={1.35}
                fontWeight="800"
                fill={mk.color}
                fillOpacity={0.92}
                style={{ pointerEvents: 'none', userSelect: 'none' }}
              >
                {mk.label}
              </text>
            </g>
          );
        })}
      </g>

      {/* Active Mechanics Layer (AoEs, Towers, Stacks, Tethers, Knockback) */}
      <g>{frame.activeMechanics.map(renderMechanic)}</g>

      {/* Boss Layer */}
      <g>{bossActors.map(renderBoss)}</g>

      {/* Trajectories Layer */}
      {renderTrajectories()}

      {/* Players Layer */}
      <g>{playerActors.map(renderPlayer)}</g>

      {/* Shapes & Text Annotations Layer */}
      {renderAnnotations()}

      {/* Selected Mechanic Interactive Handles (Top-most, Unclipped) */}
      {renderSelectedMechanicHandles()}

      {/* Selected Annotation Interactive Handles */}
      {renderSelectedAnnotationHandles()}

      {/* Live Drag Value HUD */}
      {dragHud && (
        <g
          transform={`translate(${dragHud.x}, ${dragHud.y})${
            counterRotate ? ` ${counterRotate}` : ''
          } translate(0, -1.9)`}
          style={{ pointerEvents: 'none', userSelect: 'none' }}
        >
          <rect
            x={-Math.max(2.6, dragHud.text.length * 0.42 + 0.8)}
            y={-1.05}
            width={Math.max(5.2, dragHud.text.length * 0.84 + 1.6)}
            height={1.85}
            rx={0.5}
            fill="#0f172a"
            fillOpacity={0.92}
            stroke="#38bdf8"
            strokeWidth={0.14}
          />
          <text
            y={0.22}
            textAnchor="middle"
            fontSize={0.95}
            fontWeight="700"
            fill="#e0f2fe"
          >
            {dragHud.text}
          </text>
        </g>
      )}
      </g>
    </svg>
  );
};
