import React, { useRef, useState } from 'react';
import {
  EvaluatedActor,
  EvaluatedFrame,
  EvaluatedMechanic,
  getActorFullPath,
  isMechanicRelatedToActor,
} from '../engine/interpolate';
import { getActorColor, StrategyPlan } from '../types/strategy';
import {
  angleBetweenPoints,
  describeArcPath,
  describeConePath,
  describeDonutPath,
  polarToCartesian,
} from '../utils/svgGeometry';

export type SelectionTarget =
  | { kind: 'actor'; id: string }
  | { kind: 'mechanic'; id: string }
  | { kind: 'marker'; id: string }
  | null;

interface ArenaCanvasProps {
  plan: StrategyPlan;
  frame: EvaluatedFrame;
  mode: 'view' | 'edit';
  focusActorId: string | null;
  showJobNames: boolean;
  showTrajectories: boolean;
  selection: SelectionTarget;
  onSelect: (target: SelectionTarget) => void;
  onMoveActor: (actorId: string, x: number, y: number) => void;
  onRotateActor: (actorId: string, facing: number) => void;
  onMoveMarker: (markerId: string, x: number, y: number) => void;
  onMoveMechanic: (mechanicId: string, x: number, y: number) => void;
}

type DragState =
  | { kind: 'actor'; id: string }
  | { kind: 'actor_rotate'; id: string }
  | { kind: 'marker'; id: string }
  | { kind: 'mechanic'; id: string }
  | null;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export const ArenaCanvas: React.FC<ArenaCanvasProps> = ({
  plan,
  frame,
  mode,
  focusActorId,
  showJobNames,
  showTrajectories,
  selection,
  onSelect,
  onMoveActor,
  onRotateActor,
  onMoveMarker,
  onMoveMechanic,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragState, setDragState] = useState<DragState>(null);

  const r = plan.arena.radius;
  const pad = r * 0.24;
  const viewMin = -(r + pad);
  const viewSize = (r + pad) * 2;

  const clientToWorld = (clientX: number, clientY: number): { x: number; y: number } => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const world = pt.matrixTransform(ctm.inverse());
    return {
      x: Math.max(-(r + 4), Math.min(r + 4, world.x)),
      y: Math.max(-(r + 4), Math.min(r + 4, world.y)),
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragState || mode !== 'edit') return;
    const { x, y } = clientToWorld(e.clientX, e.clientY);
    if (dragState.kind === 'actor') {
      onMoveActor(dragState.id, round1(x), round1(y));
    } else if (dragState.kind === 'actor_rotate') {
      const actor = frame.actors[dragState.id];
      if (actor) {
        const angle = Math.round(angleBetweenPoints(actor.x, actor.y, x, y) / 5) * 5;
        onRotateActor(dragState.id, angle % 360);
      }
    } else if (dragState.kind === 'marker') {
      onMoveMarker(dragState.id, round1(x), round1(y));
    } else if (dragState.kind === 'mechanic') {
      onMoveMechanic(dragState.id, round1(x), round1(y));
    }
  };

  const handlePointerUp = () => {
    setDragState(null);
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
    const isSelected = selection?.kind === 'mechanic' && selection.id === ev.id;
    const aoeBaseColor = ev.color ?? '#f97316';
    const fillOpacity = m.isResolving
      ? (0.55 + m.resolveFlash * 0.4) * dimFactor
      : (0.2 + m.progress * 0.14) * dimFactor;
    const strokeOpacity = (m.isResolving ? 0.95 : 0.85) * dimFactor;
    const strokeColor = m.isResolving ? '#fffbeb' : aoeBaseColor;

    const handleMechPointerDown = (e: React.PointerEvent, draggable: boolean) => {
      if (mode !== 'edit') return;
      e.stopPropagation();
      onSelect({ kind: 'mechanic', id: ev.id });
      if (draggable) {
        setDragState({ kind: 'mechanic', id: ev.id });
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
            onPointerDown={(e) => handleMechPointerDown(e, draggable)}
          >
            <circle
              cx={pos.x}
              cy={pos.y}
              r={ev.radius}
              fill={m.isResolving ? '#fed7aa' : aoeBaseColor}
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
            onPointerDown={(e) => handleMechPointerDown(e, draggable)}
          >
            <path
              d={path}
              fillRule="evenodd"
              fill={m.isResolving ? '#fed7aa' : aoeBaseColor}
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
            onPointerDown={(e) => handleMechPointerDown(e, draggable)}
          >
            <path
              d={d}
              fill={m.isResolving ? '#fed7aa' : aoeBaseColor}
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
            onPointerDown={(e) => handleMechPointerDown(e, draggable)}
          >
            <rect
              x={-ev.width / 2}
              y={-ev.length}
              width={ev.width}
              height={ev.length}
              fill={m.isResolving ? '#fed7aa' : aoeBaseColor}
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
            onPointerDown={(e) => handleMechPointerDown(e, draggable)}
          >
            <rect
              x={-ev.width / 2}
              y={-ev.length / 2}
              width={ev.width}
              height={ev.length}
              fill={m.isResolving ? '#fed7aa' : aoeBaseColor}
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
              fill={m.isResolving ? '#fed7aa' : aoeBaseColor}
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
            onPointerDown={(e) => handleMechPointerDown(e, draggable)}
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
            onPointerDown={(e) => handleMechPointerDown(e, true)}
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
              : '#c084fc'
            : ev.color ?? '#f43f5e';

        return (
          <g
            key={ev.id}
            opacity={dimFactor}
            style={{ cursor: mode === 'edit' ? 'pointer' : 'default' }}
            onPointerDown={(e) => handleMechPointerDown(e, false)}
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
              <g transform={`translate(${(p1.x + p2.x) / 2}, ${(p1.y + p2.y) / 2})`}>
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
              onPointerDown={(e) => handleMechPointerDown(e, draggable)}
            >
              {[-6, 0, 6].map((offsetX) => (
                <g key={offsetX} transform={`translate(${offsetX}, ${-wave * 4})`}>
                  <polyline
                    points="-1.3,1.2 0,-0.4 1.3,1.2"
                    fill="none"
                    stroke={kbColor}
                    strokeWidth={0.35}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <polyline
                    points="-1.3,3.2 0,1.6 1.3,3.2"
                    fill="none"
                    stroke={kbColor}
                    strokeWidth={0.35}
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
            onPointerDown={(e) => handleMechPointerDown(e, draggable)}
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
              stroke={isSelected ? '#fde047' : kbColor}
              strokeWidth={0.18}
              strokeDasharray="0.8 0.8"
              strokeOpacity={0.55}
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
      const pts = getActorFullPath(plan, focusActorId);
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
              <g key={`wp-${idx}`} transform={`translate(${p.x}, ${p.y})`}>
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
          if (mode !== 'edit') return;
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
          e.stopPropagation();
          onSelect({ kind: 'actor', id: actor.def.id });
          if (mode === 'edit') {
            setDragState({ kind: 'actor', id: actor.def.id });
          }
        }}
      >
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
    );
  };

  const bossActors = Object.values(frame.actors).filter((a) => a.visible && a.def.kind === 'boss');
  const playerActors = Object.values(frame.actors).filter((a) => a.visible && a.def.kind === 'player');

  return (
    <svg
      ref={svgRef}
      viewBox={`${viewMin} ${viewMin} ${viewSize} ${viewSize}`}
      className="h-full w-full select-none touch-none"
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onPointerDown={() => {
        if (mode === 'edit') onSelect(null);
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
        <text x={0} y={-(r + 1.55)} textAnchor="middle" fontSize={1.8} fontWeight="800" fill="#f59e0b">
          N
        </text>
        <text x={r + 1.95} y={0.55} textAnchor="middle" fontSize={1.45} fontWeight="700" fill="#64748b">
          E
        </text>
        <text x={0} y={r + 2.55} textAnchor="middle" fontSize={1.45} fontWeight="700" fill="#64748b">
          S
        </text>
        <text x={-(r + 1.95)} y={0.55} textAnchor="middle" fontSize={1.45} fontWeight="700" fill="#64748b">
          W
        </text>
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
                if (mode !== 'edit') return;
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
                y={0.48}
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
    </svg>
  );
};
