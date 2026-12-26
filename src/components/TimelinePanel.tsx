import React, { useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { getSortedSteps } from '../engine/interpolate';
import { StrategyPlan, TimelineStep } from '../types/strategy';

interface TimelinePanelProps {
  plan: StrategyPlan;
  currentTime: number;
  isPlaying: boolean;
  playbackRate: number;
  loop: boolean;
  mode: 'view' | 'edit';
  activeStepId: string | null;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onChangeRate: (rate: number) => void;
  onToggleLoop: () => void;
  onSelectStep: (step: TimelineStep) => void;
  onMoveStepTime?: (stepId: string, time: number) => void;
  onDragEnd?: () => void;
  onAddStepAtCurrentTime: () => void;
  onDuplicateActiveStep: () => void;
  onDeleteActiveStep: () => void;
}

const RATES = [0.25, 0.5, 1, 1.5];

export const TimelinePanel: React.FC<TimelinePanelProps> = ({
  plan,
  currentTime,
  isPlaying,
  playbackRate,
  loop,
  mode,
  activeStepId,
  onTogglePlay,
  onSeek,
  onChangeRate,
  onToggleLoop,
  onSelectStep,
  onMoveStepTime,
  onDragEnd,
  onAddStepAtCurrentTime,
  onDuplicateActiveStep,
  onDeleteActiveStep,
}) => {
  const sortedSteps = getSortedSteps(plan.steps);
  const duration = Math.max(1, plan.duration);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    stepId: string;
    pointerId: number;
    startX: number;
    moved: boolean;
  } | null>(null);
  const [draggingStepId, setDraggingStepId] = useState<string | null>(null);

  const clientXToTime = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(pct * duration * 10) / 10;
  };

  const jumpPrevStep = () => {
    const prev = [...sortedSteps].reverse().find((s) => s.time < currentTime - 0.15);
    if (prev) {
      onSelectStep(prev);
    } else if (sortedSteps[0]) {
      onSelectStep(sortedSteps[0]);
    }
  };

  const jumpNextStep = () => {
    const next = sortedSteps.find((s) => s.time > currentTime + 0.15);
    if (next) {
      onSelectStep(next);
    }
  };

  const cycleRate = () => {
    const idx = RATES.indexOf(playbackRate);
    const next = RATES[(idx + 1) % RATES.length];
    onChangeRate(next);
  };

  // Summary track bars: casts and non-debuff primary mechanics
  const castBands = plan.mechanics.filter((m) => m.type === 'cast');
  const gimmickBands = plan.mechanics
    .filter((m) => m.type !== 'cast' && m.type !== 'debuff' && m.type !== 'head_marker')
    .slice(0, 12);

  return (
    <div className="shrink-0 border-t border-slate-800 bg-slate-900/95 px-3.5 py-2 select-none lg:px-4 lg:py-2.5">
      {/* Top controls row */}
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5 lg:mb-2 lg:gap-2">
        <div className="flex items-center gap-1 lg:gap-1.5">
          <button
            onClick={() => onSeek(0)}
            title="先頭に戻る"
            className="rounded-md p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <button
            onClick={jumpPrevStep}
            title="前のステップへ"
            className="rounded-md p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            onClick={onTogglePlay}
            title={isPlaying ? '一時停止 (Space)' : '再生 (Space)'}
            className="flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1.5 text-xs font-bold text-slate-950 shadow transition hover:bg-amber-400 lg:gap-1.5 lg:px-3"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isPlaying ? (
              <>
                <span className="sm:hidden">停止</span>
                <span className="hidden sm:inline">一時停止</span>
              </>
            ) : (
              '再生'
            )}
          </button>
          <button
            onClick={jumpNextStep}
            title="次のステップへ"
            className="rounded-md p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          <div className="ml-1 font-mono text-xs text-slate-200 lg:ml-2">
            <span className="font-bold text-amber-300">{currentTime.toFixed(1)}s</span>
            <span className="text-slate-500"> / {duration.toFixed(1)}s</span>
          </div>
        </div>

        {/* Center: Step editing quick actions when in edit mode */}
        {mode === 'edit' && (
          <div className="flex items-center gap-1.5">
            <button
              onClick={onAddStepAtCurrentTime}
              className="flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/25"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="sm:hidden">ステップ追加</span>
              <span className="hidden sm:inline">現在時刻にステップ追加</span>
            </button>
            <button
              onClick={onDuplicateActiveStep}
              disabled={!activeStepId}
              className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
              title="選択中ステップを複製"
            >
              <Copy className="h-3.5 w-3.5" />
              複製
            </button>
            <button
              onClick={onDeleteActiveStep}
              disabled={plan.steps.length <= 1 || !activeStepId}
              className="flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-40"
              title="選択中ステップを削除"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Right: Speed & Loop */}
        <div className="flex items-center gap-1.5">
          {/* Compact mobile speed cycle button (< sm) */}
          <button
            type="button"
            onClick={cycleRate}
            title="再生速度を切替"
            aria-label={`再生速度 ${playbackRate}倍（タップで切替）`}
            className="flex min-w-[2.75rem] items-center justify-center rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px] font-bold text-amber-300 transition hover:bg-slate-800 sm:hidden"
          >
            {playbackRate}x
          </button>

          {/* Desktop/Tablet full speed bar (sm+) */}
          <div className="hidden items-center rounded-md border border-slate-800 bg-slate-950 p-0.5 sm:flex">
            {RATES.map((rate) => (
              <button
                key={rate}
                onClick={() => onChangeRate(rate)}
                className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold transition ${
                  playbackRate === rate
                    ? 'bg-slate-700 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>
          <button
            onClick={onToggleLoop}
            title="ループ再生"
            className={`rounded-md border p-1.5 transition ${
              loop
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Interactive Scrubber + Step Markers + Event Bands */}
      <div className="relative pt-5 pb-1">
        {/* Vertical scene-cut divider lines for easing === 'none' steps */}
        {sortedSteps.map((step, idx) => {
          if (idx === 0 || step.easing !== 'none') return null;
          const pct = Math.max(0, Math.min(100, (step.time / duration) * 100));
          return (
            <div
              key={`cut-line-${step.id}`}
              style={{ left: `${pct}%` }}
              className="pointer-events-none absolute top-5 bottom-1 z-10 border-l border-dashed border-cyan-400/60"
            />
          );
        })}

        {/* Step pins row above scrubber */}
        <div ref={trackRef} className="pointer-events-none absolute top-0 right-0 left-0 h-5">
          {sortedSteps.map((step, idx) => {
            const pct = Math.max(0, Math.min(100, (step.time / duration) * 100));
            const isActive = step.id === activeStepId;
            const isDragging = draggingStepId === step.id;
            const isCut = idx > 0 && step.easing === 'none';
            const canDrag = mode === 'edit' && Boolean(onMoveStepTime);
            const cutLabel = isCut ? '［補間なし / 区切り］' : '';
            return (
              <button
                key={step.id}
                type="button"
                onPointerDown={(e) => {
                  if (!canDrag || e.button !== 0) return;
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  dragRef.current = {
                    stepId: step.id,
                    pointerId: e.pointerId,
                    startX: e.clientX,
                    moved: false,
                  };
                }}
                onPointerMove={(e) => {
                  const drag = dragRef.current;
                  if (!drag || drag.stepId !== step.id || drag.pointerId !== e.pointerId) return;
                  if (!drag.moved && Math.abs(e.clientX - drag.startX) >= 3) {
                    drag.moved = true;
                    setDraggingStepId(step.id);
                  }
                  if (drag.moved && onMoveStepTime) {
                    onMoveStepTime(step.id, clientXToTime(e.clientX));
                  }
                }}
                onPointerUp={(e) => {
                  const drag = dragRef.current;
                  if (!drag || drag.stepId !== step.id || drag.pointerId !== e.pointerId) return;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                  const wasMoved = drag.moved;
                  dragRef.current = null;
                  setDraggingStepId(null);
                  if (wasMoved) {
                    onDragEnd?.();
                  } else {
                    onSelectStep(step);
                  }
                }}
                onPointerCancel={(e) => {
                  const drag = dragRef.current;
                  if (!drag || drag.stepId !== step.id || drag.pointerId !== e.pointerId) return;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                  const wasMoved = drag.moved;
                  dragRef.current = null;
                  setDraggingStepId(null);
                  if (wasMoved) {
                    onDragEnd?.();
                  }
                }}
                onClick={() => {
                  if (!canDrag) {
                    onSelectStep(step);
                  }
                }}
                style={{ left: `${pct}%` }}
                title={
                  canDrag
                    ? `${step.time.toFixed(1)}s: ${step.title}${cutLabel}（ドラッグで時刻移動）`
                    : `${step.time.toFixed(1)}s: ${step.title}${cutLabel}`
                }
                className={`pointer-events-auto absolute top-0 -translate-x-1/2 rounded px-2 py-0.5 text-[10px] font-bold transition lg:px-1.5 ${
                  canDrag
                    ? isDragging
                      ? 'touch-none cursor-grabbing'
                      : 'touch-none cursor-grab'
                    : 'cursor-pointer'
                } ${
                  isDragging
                    ? 'z-30 scale-110 bg-amber-300 text-slate-950 ring-2 ring-sky-400 shadow-lg'
                    : isActive
                      ? isCut
                        ? 'z-20 bg-amber-400 text-slate-950 ring-2 ring-cyan-400 shadow'
                        : 'z-20 bg-amber-400 text-slate-950 shadow'
                      : isCut
                        ? 'z-10 bg-cyan-950/90 text-cyan-200 ring-1 ring-cyan-400/70 hover:bg-cyan-900 hover:text-white'
                        : 'z-10 bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
                }`}
              >
                {idx + 1}
                {isDragging && (
                  <span className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-slate-950/95 px-1 py-0.5 font-mono text-[9px] text-amber-300 ring-1 ring-amber-400/50">
                    {step.time.toFixed(1)}s
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Main range slider */}
        <input
          type="range"
          min={0}
          max={duration}
          step={0.05}
          value={Math.min(duration, currentTime)}
          onChange={(e) => onSeek(parseFloat(e.target.value))}
          className="h-2.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-amber-400 lg:h-2"
        />

        {/* Mini timeline bands (Cast + Mechanics) */}
        <div className="mt-1.5 space-y-1">
          {castBands.length > 0 && (
            <div className="relative h-3 w-full overflow-hidden rounded bg-slate-950/90">
              {castBands.map((c) => {
                const left = (c.startTime / duration) * 100;
                const width = Math.max(1, ((c.endTime - c.startTime) / duration) * 100);
                return (
                  <div
                    key={c.id}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    title={c.type === 'cast' ? `${c.castName} (${c.startTime}s–${c.endTime}s)` : ''}
                    className="absolute top-0 bottom-0 truncate rounded-sm border border-amber-400/40 bg-amber-500/30 px-1 text-[9px] leading-3 font-medium text-amber-200"
                  >
                    {c.type === 'cast' ? c.castName : ''}
                  </div>
                );
              })}
            </div>
          )}

          {gimmickBands.length > 0 && (
            <div className="relative h-2 w-full overflow-hidden rounded bg-slate-950/80">
              {gimmickBands.map((m) => {
                const left = (m.startTime / duration) * 100;
                const width = Math.max(0.8, ((m.endTime - m.startTime) / duration) * 100);
                const bg =
                  m.type === 'stack'
                    ? 'bg-yellow-400/50'
                    : m.type === 'tower'
                      ? 'bg-sky-400/50'
                      : m.type === 'tether'
                        ? 'bg-purple-400/55'
                        : m.type === 'knockback'
                          ? 'bg-cyan-400/55'
                          : 'bg-orange-500/45';
                return (
                  <div
                    key={m.id}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    title={`${m.label ?? m.type} (${m.startTime}s–${m.endTime}s)`}
                    className={`absolute top-0 bottom-0 rounded-sm ${bg}`}
                  />
                );
              })}
              {/* Current playhead indicator on bands */}
              <div
                style={{ left: `${(currentTime / duration) * 100}%` }}
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-white"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
