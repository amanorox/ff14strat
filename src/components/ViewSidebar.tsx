import React, { useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Clock, Crosshair, Sparkles } from 'lucide-react';
import { EvaluatedFrame, getSortedSteps } from '../engine/interpolate';
import { getActorColor, StrategyPlan, TimelineStep } from '../types/strategy';

interface ViewSidebarProps {
  plan: StrategyPlan;
  frame: EvaluatedFrame;
  focusActorId: string | null;
  onFocusActor: (actorId: string | null) => void;
  onSelectStep: (step: TimelineStep) => void;
  mobileCollapsed?: boolean;
  onToggleMobileCollapsed?: () => void;
}

export const ViewSidebar: React.FC<ViewSidebarProps> = ({
  plan,
  frame,
  focusActorId,
  onFocusActor,
  onSelectStep,
  mobileCollapsed = false,
  onToggleMobileCollapsed,
}) => {
  const [mobileTab, setMobileTab] = useState<'narration' | 'chapters'>('narration');
  const sortedSteps = getSortedSteps(plan.steps);
  const currentStep = frame.currentStep;
  const players = plan.actors.filter((a) => a.kind === 'player');

  const handleSelectMobileTab = (tab: 'narration' | 'chapters') => {
    setMobileTab(tab);
    if (mobileCollapsed && onToggleMobileCollapsed) {
      onToggleMobileCollapsed();
    }
  };

  const renderRoleNotes = (hintLabel: string) => {
    if (!currentStep?.roleNotes || Object.keys(currentStep.roleNotes).length === 0) {
      return null;
    }
    return (
      <div>
        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-400 uppercase">
          <BookOpen className="h-3.5 w-3.5" />
          {hintLabel}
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
    );
  };

  const renderChapters = (showHeading: boolean) => (
    <div>
      {showHeading && (
        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-400 uppercase">
          <Clock className="h-3.5 w-3.5" />
          タイムライン・チャプター
        </h3>
      )}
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
  );

  return (
    <aside
      className={`flex w-full shrink-0 flex-col border-t border-slate-800 bg-slate-900/95 lg:h-full lg:max-h-none lg:min-h-0 lg:w-80 lg:border-t-0 lg:border-l lg:bg-slate-900/80 xl:w-96 ${
        mobileCollapsed ? 'h-auto' : 'h-[34dvh] max-h-[320px] min-h-[180px]'
      }`}
    >
      {/* Mobile-only Tab & Collapse Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/70 px-2.5 py-1.5 lg:hidden">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => handleSelectMobileTab('narration')}
            className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-bold transition ${
              !mobileCollapsed && mobileTab === 'narration'
                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            解説
          </button>
          <button
            type="button"
            onClick={() => handleSelectMobileTab('chapters')}
            className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-bold transition ${
              !mobileCollapsed && mobileTab === 'chapters'
                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            チャプター
            <span className="ml-0.5 rounded bg-slate-800 px-1 font-mono text-[10px] text-slate-300">
              {sortedSteps.length}
            </span>
          </button>
        </div>

        {onToggleMobileCollapsed && (
          <button
            type="button"
            onClick={onToggleMobileCollapsed}
            aria-label={mobileCollapsed ? '解説パネルを開く' : '解説パネルを折りたたむ'}
            className="flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            {mobileCollapsed ? (
              <>
                <ChevronUp className="h-3.5 w-3.5 text-amber-300" />
                開く
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                閉じる
              </>
            )}
          </button>
        )}
      </div>

      {/* Mobile-only Tab Content */}
      {!mobileCollapsed && (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 lg:hidden">
          {mobileTab === 'narration' ? (
            <div className="space-y-3">
              <div>
                <div className="mb-0.5 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-white">
                    {currentStep?.title ?? plan.title}
                  </h2>
                  {currentStep && (
                    <span className="shrink-0 font-mono text-[11px] text-slate-400">
                      {currentStep.time.toFixed(1)}s
                    </span>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-slate-300">
                  {currentStep?.description ||
                    plan.description ||
                    'ステップ解説がここに表示されます。'}
                </p>

                {focusActorId && currentStep?.roleNotes?.[focusActorId] && (
                  <div className="mt-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5">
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

              {renderRoleNotes('ロール別ポイント（タップで強調）')}
            </div>
          ) : (
            renderChapters(false)
          )}
        </div>
      )}

      {/* Desktop Sidebar Layout (unchanged at lg+) */}
      <div className="hidden min-h-0 flex-1 flex-col lg:flex">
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
          {renderRoleNotes('ロール別ポイント（クリックで強調）')}
          {renderChapters(true)}
        </div>
      </div>
    </aside>
  );
};
