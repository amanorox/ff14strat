import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, RotateCw } from 'lucide-react';

interface RotationControlProps {
  rotation: number;
  onChange: (nextRotation: number) => void;
}

function normalizeDeg(deg: number): number {
  const n = ((deg % 360) + 360) % 360;
  return Math.abs(n - 360) < 0.001 || Math.abs(n) < 0.001 ? 0 : Math.round(n);
}

const CARDINAL_PRESETS = [
  { label: '北上', deg: 0 },
  { label: '東上', deg: 270 },
  { label: '南上', deg: 180 },
  { label: '西上', deg: 90 },
] as const;

const DIAL_TICKS = Array.from({ length: 24 }, (_, i) => i * 15);

export const RotationControl: React.FC<RotationControlProps> = ({ rotation, onChange }) => {
  const [expanded, setExpanded] = useState(false);
  const [draggingDial, setDraggingDial] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const miniDragRef = useRef<{ moved: boolean; startX: number; startY: number } | null>(null);

  const normalized = normalizeDeg(rotation);
  const isRotated = normalized !== 0;

  // Close popover when clicking outside
  useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [expanded]);

  const computeAngleFromPointer = (
    el: Element,
    clientX: number,
    clientY: number,
    shiftKey: boolean
  ): number => {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    // 0 deg = 12 o'clock (North), increasing clockwise
    const rad = Math.atan2(clientX - cx, -(clientY - cy));
    let deg = (rad * 180) / Math.PI;
    if (shiftKey) {
      deg = Math.round(deg / 15) * 15;
    } else {
      deg = Math.round(deg);
    }
    return normalizeDeg(deg);
  };

  const handleDialPointerDown = (
    e: React.PointerEvent<SVGSVGElement>,
    isMini: boolean
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingDial(true);
    if (isMini) {
      miniDragRef.current = { moved: false, startX: e.clientX, startY: e.clientY };
    } else {
      onChange(computeAngleFromPointer(e.currentTarget, e.clientX, e.clientY, e.shiftKey));
    }
  };

  const handleDialPointerMove = (
    e: React.PointerEvent<SVGSVGElement>,
    isMini: boolean
  ) => {
    if (!draggingDial) return;
    if (isMini && miniDragRef.current) {
      const dist = Math.hypot(
        e.clientX - miniDragRef.current.startX,
        e.clientY - miniDragRef.current.startY
      );
      if (!miniDragRef.current.moved && dist < 4) return;
      miniDragRef.current.moved = true;
    }
    onChange(computeAngleFromPointer(e.currentTarget, e.clientX, e.clientY, e.shiftKey));
  };

  const handleDialPointerUp = (
    e: React.PointerEvent<SVGSVGElement>,
    isMini: boolean
  ) => {
    if (!draggingDial) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    setDraggingDial(false);
    if (isMini && miniDragRef.current && !miniDragRef.current.moved) {
      setExpanded((v) => !v);
    }
    miniDragRef.current = null;
  };

  const handleStep = (delta: number) => {
    onChange(normalizeDeg(normalized + delta));
  };

  return (
    <div ref={containerRef} className="flex flex-col items-end gap-1.5">
      {/* Compact Rotation Bar */}
      <div
        className="flex items-center gap-0.5 rounded-lg border border-slate-700/80 bg-slate-950/85 p-1 shadow-lg backdrop-blur-sm"
        title="フィールドを360°回転（コンパスをドラッグして自由回転 / クリックで詳細パネル）"
      >
        <button
          type="button"
          onClick={() => handleStep(-45)}
          title="反時計回りに45°回転"
          className="flex h-6 w-6 items-center justify-center rounded text-slate-300 transition hover:bg-slate-800 hover:text-white"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>

        {/* Mini Interactive Compass Dial */}
        <svg
          viewBox="-14 -14 28 28"
          className={`h-6 w-6 shrink-0 touch-none select-none ${
            draggingDial ? 'cursor-grabbing' : 'cursor-grab'
          }`}
          onPointerDown={(e) => handleDialPointerDown(e, true)}
          onPointerMove={(e) => handleDialPointerMove(e, true)}
          onPointerUp={(e) => handleDialPointerUp(e, true)}
          onPointerCancel={(e) => handleDialPointerUp(e, true)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onChange(0);
          }}
        >
          <circle
            r={12}
            fill="#0f172a"
            stroke={isRotated ? '#f59e0b' : '#475569'}
            strokeWidth={1.5}
          />
          <g transform={`rotate(${normalized})`}>
            {/* North needle (amber) */}
            <polygon points="0,-10 -3.2,0 3.2,0" fill="#f59e0b" />
            {/* South needle (slate) */}
            <polygon points="0,10 -2.6,0 2.6,0" fill="#475569" />
            <circle r={1.8} fill="#f8fafc" />
          </g>
        </svg>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          title="クリックして360°回転パネルを開閉"
          className={`flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold transition ${
            isRotated
              ? 'text-amber-300 hover:bg-slate-800'
              : 'text-slate-300 hover:bg-slate-800 hover:text-white'
          }`}
        >
          <span className="min-w-[2.2rem] text-right">{normalized}°</span>
          {expanded ? (
            <ChevronUp className="h-3 w-3 opacity-70" />
          ) : (
            <ChevronDown className="h-3 w-3 opacity-70" />
          )}
        </button>

        <button
          type="button"
          onClick={() => handleStep(45)}
          title="時計回りに45°回転"
          className="flex h-6 w-6 items-center justify-center rounded text-slate-300 transition hover:bg-slate-800 hover:text-white"
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Expanded 360° Compass Wheel & Slider Popover */}
      {expanded && (
        <div className="w-52 rounded-xl border border-slate-700/90 bg-slate-950/95 p-3 shadow-2xl backdrop-blur-md">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-200">フィールド回転 (360°)</span>
            <button
              type="button"
              onClick={() => onChange(0)}
              disabled={!isRotated}
              className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              北上リセット
            </button>
          </div>

          {/* Interactive 360° Compass Dial */}
          <div className="mb-2.5 flex justify-center">
            <svg
              viewBox="-60 -60 120 120"
              className={`h-28 w-28 touch-none select-none ${
                draggingDial ? 'cursor-grabbing' : 'cursor-grab'
              }`}
              onPointerDown={(e) => handleDialPointerDown(e, false)}
              onPointerMove={(e) => handleDialPointerMove(e, false)}
              onPointerUp={(e) => handleDialPointerUp(e, false)}
              onPointerCancel={(e) => handleDialPointerUp(e, false)}
              onDoubleClick={() => onChange(0)}
            >
              {/* Dial background */}
              <circle r={54} fill="#0f172a" stroke="#334155" strokeWidth={1.5} />
              <circle
                r={38}
                fill="none"
                stroke="#1e293b"
                strokeWidth={1}
                strokeDasharray="3 3"
              />

              {/* Tick marks every 15° */}
              {DIAL_TICKS.map((deg) => {
                const isMajor = deg % 90 === 0;
                const isMid = deg % 45 === 0;
                const innerR = isMajor ? 45 : isMid ? 47 : 49.5;
                return (
                  <line
                    key={deg}
                    x1={0}
                    y1={-52}
                    x2={0}
                    y2={-innerR}
                    transform={`rotate(${deg})`}
                    stroke={isMajor ? '#94a3b8' : isMid ? '#64748b' : '#334155'}
                    strokeWidth={isMajor ? 1.8 : 1.1}
                    strokeLinecap="round"
                  />
                );
              })}

              {/* Rotating Arena Compass Indicator */}
              <g transform={`rotate(${normalized})`}>
                {/* North pointer */}
                <polygon points="0,-36 -6,-4 6,-4" fill="#f59e0b" fillOpacity={0.9} />
                {/* South tail */}
                <polygon points="0,32 -4.5,4 4.5,4" fill="#475569" fillOpacity={0.8} />
                {/* Draggable N handle knob */}
                <g transform={`translate(0, -43) rotate(${-normalized})`}>
                  <circle r={8.5} fill="#f59e0b" stroke="#0f172a" strokeWidth={1.8} />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={9.5}
                    fontWeight="900"
                    fill="#020617"
                    style={{ pointerEvents: 'none' }}
                  >
                    N
                  </text>
                </g>
              </g>

              {/* Center hub showing angle */}
              <circle r={15} fill="#020617" stroke="#475569" strokeWidth={1.4} />
              <text
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={10.5}
                fontWeight="800"
                fill={isRotated ? '#fcd34d' : '#e2e8f0'}
                style={{ pointerEvents: 'none' }}
              >
                {normalized}°
              </text>
            </svg>
          </div>

          {/* 0° - 360° Slider + Numeric Input */}
          <div className="mb-2.5 flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={359}
              step={1}
              value={normalized}
              onChange={(e) => onChange(normalizeDeg(Number(e.target.value)))}
              aria-label="回転角度"
              className="h-1.5 flex-1 cursor-pointer accent-amber-400"
            />
            <div className="flex items-center rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5">
              <input
                type="number"
                min={0}
                max={359}
                value={normalized}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isNaN(val)) onChange(normalizeDeg(val));
                }}
                aria-label="回転角度（数値）"
                className="w-9 bg-transparent text-right font-mono text-[11px] font-bold text-slate-100 outline-none"
              />
              <span className="ml-0.5 text-[10px] text-slate-400">°</span>
            </div>
          </div>

          {/* Cardinal Presets (N / E / S / W up) */}
          <div className="grid grid-cols-4 gap-1">
            {CARDINAL_PRESETS.map((preset) => {
              const active = normalized === preset.deg;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onChange(preset.deg)}
                  className={`rounded border px-1 py-1 text-[11px] font-bold transition ${
                    active
                      ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                      : 'border-slate-700/80 bg-slate-900 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <p className="mt-2 text-center text-[10px] text-slate-500">
            ドラッグで360°回転（Shiftで15°刻み）
          </p>
        </div>
      )}
    </div>
  );
};
