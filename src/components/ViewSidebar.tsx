import React from 'react';
import { BookOpen, Clock, Crosshair, Sparkles } from 'lucide-react';
import { EvaluatedFrame, getSortedSteps } from '../engine/interpolate';
import { getActorColor, StrategyPlan, TimelineStep } from '../types/strategy';

interface ViewSidebarProps {
  plan: StrategyPlan;
  frame: EvaluatedFrame;
  focusActorId: string | null;
  onFocusActor: (actorId: string | null) => void;
  onSelectStep: (step: TimelineStep) => void;
}

export const ViewSidebar: React.FC<ViewSidebarProps> = ({
  plan,
  frame,
  focusActorId,
  onFocusActor,
  onSelectStep,
}) => {
  const sortedSteps = getSortedSteps(plan.steps);
  const currentStep = frame.currentStep;
  const players = plan.actors.filter((a) => a.kind === 'player');

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900/80 xl:w-96">
      {/* Current step narration */}
      <div className="border-b border-slate-800 p-4">
        <div className="mb-1 flex items-center justify-between">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold tracking-wider text-amber-400 uppercase">
            <Sparkles className="h-3.5 w-3.5" />
            現在の解説
          </span>
          {currentStep && (
            <span className="font-mono text-xs text-slate-400">
              {currentStep.time.toFixed(1)}s
            </span>
          )}
        </div>
        <h2 className="text-base font-bold text-white">
          {currentStep?.title ?? plan.title}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
          {currentStep?.description || plan.description || 'ステップ解説がここに表示されます。'}
        </p>

        {/* Focused role note callout */}
        {focusActorId && currentStep?.roleNotes?.[focusActorId] && (
          <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5">
            <div className="mb-0.5 flex items-center gap-1.5 text-xs font-bold text-amber-300">
              <Crosshair className="h-3.5 w-3.5" />
              {focusActorId} の動き
            </div>
            <p className="text-xs leading-relaxed text-amber-100">
              {currentStep.roleNotes[focusActorId]}
            </p>
          </div>
        )}
      </div>

      {/* Scrollable content: Role Notes + Step Chapters */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* Role notes for current step */}
        {currentStep?.roleNotes && Object.keys(currentStep.roleNotes).length > 0 && (
          <div>
            <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-400 uppercase">
              <BookOpen className="h-3.5 w-3.5" />
              ロール別ポイント（クリックで強調）
            </h3>
            <div className="space-y-1.5">
              {players.map((actor) => {
                const note = currentStep.roleNotes?.[actor.id];
                if (!note) return null;
                const isFocused = focusActorId === actor.id;
                const color = getActorColor(actor);
                return (
                  <button
                    key={actor.id}
                    onClick={() => onFocusActor(isFocused ? null : actor.id)}
                    className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                      isFocused
                        ? 'border-amber-400/60 bg-amber-500/15'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700 hover:bg-slate-800/60'
                    }`}
                  >
                    <span
                      className="mt-0.5 inline-flex h-5 w-8 shrink-0 items-center justify-center rounded text-[10px] font-extrabold text-white"
                      style={{ backgroundColor: color }}
                    >
                      {actor.name}
                    </span>
                    <span className="text-xs leading-snug text-slate-200">{note}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Chapter / Steps list */}
        <div>
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-400 uppercase">
            <Clock className="h-3.5 w-3.5" />
            タイムライン・チャプター
          </h3>
          <div className="space-y-1">
            {sortedSteps.map((step, idx) => {
              const isCurrent = currentStep?.id === step.id;
              const isCut = idx > 0 && step.easing === 'none';
              return (
                <React.Fragment key={step.id}>
                  {isCut && (
                    <div className="my-1.5 flex items-center gap-2 px-1">
                      <div className="h-px flex-1 border-t border-dashed border-cyan-500/40" />
                      <span className="text-[9px] font-bold tracking-wider text-cyan-300/90">
                        区切り（補間なし）
                      </span>
                      <div className="h-px flex-1 border-t border-dashed border-cyan-500/40" />
                    </div>
                  )}
                  <button
                    onClick={() => onSelectStep(step)}
                    className={`flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition ${
                      isCurrent
                        ? 'border-amber-500/50 bg-amber-500/15 text-white'
                        : isCut
                          ? 'border-cyan-500/25 bg-cyan-950/25 text-slate-200 hover:border-cyan-400/50 hover:bg-cyan-950/45'
                          : 'border-transparent bg-slate-950/50 text-slate-300 hover:border-slate-800 hover:bg-slate-800/60'
                    }`}
                  >
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                        isCurrent
                          ? 'bg-amber-400 text-slate-950'
                          : isCut
                            ? 'bg-cyan-900/90 text-cyan-200 ring-1 ring-cyan-400/50'
                            : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold">{step.title}</div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-slate-400">
                      {step.time.toFixed(1)}s
                    </span>
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </div>
    </aside>
  );
};
