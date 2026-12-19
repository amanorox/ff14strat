import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Edit3,
  Eye,
  FilePlus2,
  Footprints,
  RotateCcw,
  Shield,
  Upload,
} from 'lucide-react';
import { ArenaCanvas, SelectionTarget } from './components/ArenaCanvas';
import { CastBarOverlay } from './components/CastBarOverlay';
import { EditSidebar } from './components/EditSidebar';
import { TimelinePanel } from './components/TimelinePanel';
import { ViewSidebar } from './components/ViewSidebar';
import { createEmptyStrategy, SAMPLE_STRATEGY } from './data/sampleStrategy';
import { evaluateFrame, getSortedSteps } from './engine/interpolate';
import { validateStrategyJson } from './engine/validation';
import { getActorColor, StrategyPlan, TimelineStep } from './types/strategy';

const STORAGE_KEY = 'ff14strategy_plan_v1';

function loadInitialPlan(): StrategyPlan {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const res = validateStrategyJson(saved);
      if (res.valid && res.plan) return res.plan;
    }
  } catch {
    // fallback to sample
  }
  return SAMPLE_STRATEGY;
}

export function App() {
  const [plan, setPlan] = useState<StrategyPlan>(loadInitialPlan);
  const [mode, setMode] = useState<'view' | 'edit'>('view');
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [loop, setLoop] = useState<boolean>(true);
  const [focusActorId, setFocusActorId] = useState<string | null>(null);
  const [showJobNames, setShowJobNames] = useState<boolean>(false);
  const [showTrajectories, setShowTrajectories] = useState<boolean>(true);
  const [selection, setSelection] = useState<SelectionTarget>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  // Persist edits automatically to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
    } catch {
      // ignore quota errors
    }
  }, [plan]);

  // Smooth requestAnimationFrame playback loop
  const lastTsRef = useRef<number | null>(null);
  useEffect(() => {
    if (!isPlaying) {
      lastTsRef.current = null;
      return;
    }
    let rafId = 0;
    const tick = (ts: number) => {
      if (lastTsRef.current === null) {
        lastTsRef.current = ts;
      }
      const dt = ((ts - lastTsRef.current) / 1000) * playbackRate;
      lastTsRef.current = ts;

      setCurrentTime((prev) => {
        const next = prev + dt;
        if (next >= plan.duration) {
          if (loop) {
            return next % plan.duration;
          }
          setIsPlaying(false);
          return plan.duration;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, playbackRate, loop, plan.duration]);

  // Keyboard shortcuts (Space = play/pause, Left/Right = step 0.5s)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentTime((t) => Math.min(plan.duration, Math.round((t + 0.5) * 10) / 10));
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentTime((t) => Math.max(0, Math.round((t - 0.5) * 10) / 10));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [plan.duration]);

  const frame = useMemo(() => evaluateFrame(plan, currentTime), [plan, currentTime]);
  const activeStep = frame.currentStep;

  const handleSelectStep = (step: TimelineStep) => {
    setIsPlaying(false);
    setCurrentTime(step.time);
  };

  // Dragging an actor in Edit mode updates the activeStep's actor pose
  const handleMoveActor = (actorId: string, x: number, y: number) => {
    if (!activeStep) return;
    setPlan((prev) => ({
      ...prev,
      steps: prev.steps.map((s) => {
        if (s.id !== activeStep.id) return s;
        const currentPose = s.actors[actorId] ?? {
          x: frame.actors[actorId]?.x ?? 0,
          y: frame.actors[actorId]?.y ?? 0,
          facing: frame.actors[actorId]?.facing ?? 0,
        };
        return {
          ...s,
          actors: {
            ...s.actors,
            [actorId]: { ...currentPose, x, y },
          },
        };
      }),
    }));
  };

  const handleRotateActor = (actorId: string, facing: number) => {
    if (!activeStep) return;
    setPlan((prev) => ({
      ...prev,
      steps: prev.steps.map((s) => {
        if (s.id !== activeStep.id) return s;
        const currentPose = s.actors[actorId] ?? {
          x: frame.actors[actorId]?.x ?? 0,
          y: frame.actors[actorId]?.y ?? 0,
        };
        return {
          ...s,
          actors: {
            ...s.actors,
            [actorId]: { ...currentPose, facing },
          },
        };
      }),
    }));
  };

  const handleMoveMarker = (markerId: string, x: number, y: number) => {
    setPlan((prev) => ({
      ...prev,
      arena: {
        ...prev.arena,
        markers: prev.arena.markers.map((mk) => (mk.id === markerId ? { ...mk, x, y } : mk)),
      },
    }));
  };

  const handleMoveMechanic = (mechanicId: string, x: number, y: number) => {
    setPlan((prev) => ({
      ...prev,
      mechanics: prev.mechanics.map((m) =>
        m.id === mechanicId ? ({ ...m, x, y } as typeof m) : m
      ),
    }));
  };

  const handleAddStepAtCurrentTime = () => {
    const t = Math.round(currentTime * 10) / 10;
    const actorsSnapshot: TimelineStep['actors'] = {};
    for (const [id, ev] of Object.entries(frame.actors)) {
      actorsSnapshot[id] = {
        x: Math.round(ev.x * 10) / 10,
        y: Math.round(ev.y * 10) / 10,
        facing: Math.round(ev.facing),
        visible: ev.visible,
      };
    }
    const newStep: TimelineStep = {
      id: `step-${Date.now().toString(36)}`,
      time: t,
      title: `新規ステップ (${t.toFixed(1)}s)`,
      description: '',
      easing: 'easeInOut',
      actors: actorsSnapshot,
    };
    setPlan((prev) => ({
      ...prev,
      steps: getSortedSteps([...prev.steps, newStep]),
    }));
    showToast(`${t.toFixed(1)}s にステップを追加しました`);
  };

  const handleDuplicateActiveStep = () => {
    if (!activeStep) return;
    const nextTime = Math.min(plan.duration, Math.round((activeStep.time + 2) * 10) / 10);
    const dup: TimelineStep = {
      ...JSON.parse(JSON.stringify(activeStep)),
      id: `step-${Date.now().toString(36)}`,
      time: nextTime,
      title: `${activeStep.title} (複製)`,
    };
    setPlan((prev) => ({
      ...prev,
      steps: getSortedSteps([...prev.steps, dup]),
    }));
    setCurrentTime(nextTime);
    showToast('ステップを複製しました');
  };

  const handleDeleteActiveStep = () => {
    if (!activeStep || plan.steps.length <= 1) return;
    const remaining = plan.steps.filter((s) => s.id !== activeStep.id);
    setPlan((prev) => ({ ...prev, steps: remaining }));
    setCurrentTime(remaining[0].time);
    showToast('ステップを削除しました');
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${plan.title.replace(/[\\/:*?"<>|]/g, '_') || 'ff14-strategy'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('JSONファイルを書き出しました');
  };

  const handleImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const res = validateStrategyJson(reader.result);
      if (!res.valid || !res.plan) {
        showToast(`読込エラー: ${res.errors[0]}`);
        return;
      }
      setPlan(res.plan);
      setCurrentTime(0);
      setIsPlaying(false);
      setSelection(null);
      showToast(`「${res.plan.title}」を読み込みました`);
    };
    reader.readAsText(file);
  };

  const handleCreateNew = () => {
    const ok = window.confirm(
      '現在のステップ・ギミック・フィールド設定をすべて消去して新規作成しますか？\n（残しておきたい場合は、先に「保存」からJSONを書き出してください）'
    );
    if (!ok) return;
    setPlan(createEmptyStrategy());
    setCurrentTime(0);
    setIsPlaying(false);
    setFocusActorId(null);
    setSelection(null);
    setMode('edit');
    showToast('すべて消去して新規作成しました');
  };

  const handleResetToSample = () => {
    setPlan(SAMPLE_STRATEGY);
    setCurrentTime(0);
    setIsPlaying(false);
    setFocusActorId(null);
    setSelection(null);
    showToast('サンプルギミックに戻しました');
  };

  const players = plan.actors.filter((a) => a.kind === 'player');

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Top Header Bar */}
      <header className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-amber-400 to-orange-600 text-xs font-black text-slate-950 shadow">
            14
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-xs font-bold text-white sm:text-sm">{plan.title}</h1>
            <div className="hidden text-[10px] text-slate-400 xl:block">
              FF14 Strategy Movie Studio
            </div>
          </div>
        </div>

        {/* Center: View / Edit Mode Switch + Display toggles */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
            <button
              onClick={() => {
                setMode('view');
                setSelection(null);
              }}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-bold transition ${
                mode === 'view'
                  ? 'bg-amber-500 text-slate-950 shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              再生
            </button>
            <button
              onClick={() => {
                setMode('edit');
                setIsPlaying(false);
              }}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-bold transition ${
                mode === 'edit'
                  ? 'bg-sky-500 text-slate-950 shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Edit3 className="h-3.5 w-3.5" />
              編集
            </button>
          </div>

          <button
            onClick={() => setShowJobNames((v) => !v)}
            title="ロール名(MT/D1)とジョブ名(PLD/SAM)を切替"
            className={`flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition ${
              showJobNames
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            {showJobNames ? 'ジョブ' : 'ロール'}
          </button>

          <button
            onClick={() => setShowTrajectories((v) => !v)}
            title="移動軌跡の表示切替"
            className={`flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition ${
              showTrajectories
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            <Footprints className="h-3.5 w-3.5" />
            軌跡
          </button>
        </div>

        {/* Right: New / JSON Import / Export / Sample Reset */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            onClick={handleCreateNew}
            title="すべて消去して新規作成"
            className="flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            新規作成
          </button>
          <label className="flex cursor-pointer items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700">
            <Upload className="h-3.5 w-3.5" />
            読込
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImportFile(f);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
          <button
            onClick={handleExportJson}
            className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            保存
          </button>
          <button
            onClick={handleResetToSample}
            title="サンプルデータに戻す"
            className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 p-1.5 text-xs text-slate-400 transition hover:border-slate-700 hover:text-slate-200"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Role Focus Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-800/80 bg-slate-950/90 px-4 py-1.5">
        <span className="mr-1 shrink-0 text-[11px] font-semibold text-slate-400">
          ロール強調:
        </span>
        <button
          onClick={() => setFocusActorId(null)}
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold transition ${
            focusActorId === null
              ? 'bg-slate-200 text-slate-950'
              : 'bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-white'
          }`}
        >
          全員
        </button>
        {players.map((actor) => {
          const isFocused = focusActorId === actor.id;
          const color = getActorColor(actor);
          return (
            <button
              key={actor.id}
              onClick={() => setFocusActorId(isFocused ? null : actor.id)}
              style={{
                borderColor: isFocused ? '#fde047' : `${color}66`,
                backgroundColor: isFocused ? color : `${color}22`,
              }}
              className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-bold transition ${
                isFocused ? 'text-white shadow' : 'text-slate-200 hover:brightness-125'
              }`}
            >
              {showJobNames && actor.job ? `${actor.name} (${actor.job})` : actor.name}
            </button>
          );
        })}
      </div>

      {/* Main Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Arena Viewport + Timeline */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative flex min-h-0 flex-1 items-center justify-center bg-[radial-gradient(circle_at_center,_#172033_0%,_#020617_75%)] px-3 pt-14 pb-12">
            {/* Boss Cast Bar Overlay */}
            <CastBarOverlay frame={frame} />

            {/* Edit mode badge */}
            {mode === 'edit' && (
              <div className="pointer-events-none absolute top-3 left-3 z-10 rounded-md border border-sky-400/40 bg-sky-950/85 px-2.5 py-1 text-[11px] font-semibold text-sky-200 backdrop-blur-sm">
                編集モード: ステップ「{activeStep?.title ?? '-'}」をドラッグ編集可能
              </div>
            )}

            {/* Main 2D SVG Arena */}
            <div className="aspect-square h-full max-h-full w-auto max-w-full">
              <ArenaCanvas
                plan={plan}
                frame={frame}
                mode={mode}
                focusActorId={focusActorId}
                showJobNames={showJobNames}
                showTrajectories={showTrajectories}
                selection={selection}
                onSelect={(target) => {
                  if (mode === 'view' && target?.kind === 'actor') {
                    const def = plan.actors.find((a) => a.id === target.id);
                    if (def?.kind === 'player') {
                      setFocusActorId((prev) => (prev === target.id ? null : target.id));
                    }
                    return;
                  }
                  setSelection(target);
                }}
                onMoveActor={handleMoveActor}
                onRotateActor={handleRotateActor}
                onMoveMarker={handleMoveMarker}
                onMoveMechanic={handleMoveMechanic}
              />
            </div>

            {/* Bottom step subtitle overlay inside canvas for quick reading */}
            {frame.currentStep && (
              <div className="pointer-events-none absolute right-4 bottom-2 left-4 flex justify-center">
                <div className="max-w-2xl rounded-lg border border-slate-700/70 bg-slate-950/85 px-4 py-1.5 text-center shadow-lg backdrop-blur-sm">
                  <span className="mr-2 text-xs font-bold text-amber-300">
                    {frame.currentStep.title}
                  </span>
                  {focusActorId && frame.currentStep.roleNotes?.[focusActorId] ? (
                    <span className="text-xs text-amber-100">
                      [{focusActorId}] {frame.currentStep.roleNotes[focusActorId]}
                    </span>
                  ) : (
                    frame.currentStep.description && (
                      <span className="text-xs text-slate-300">
                        {frame.currentStep.description}
                      </span>
                    )
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Bottom Timeline Bar */}
          <TimelinePanel
            plan={plan}
            currentTime={currentTime}
            isPlaying={isPlaying}
            playbackRate={playbackRate}
            loop={loop}
            mode={mode}
            activeStepId={activeStep?.id ?? null}
            onTogglePlay={() => setIsPlaying((p) => !p)}
            onSeek={(t) => {
              setIsPlaying(false);
              setCurrentTime(t);
            }}
            onChangeRate={setPlaybackRate}
            onToggleLoop={() => setLoop((l) => !l)}
            onSelectStep={handleSelectStep}
            onAddStepAtCurrentTime={handleAddStepAtCurrentTime}
            onDuplicateActiveStep={handleDuplicateActiveStep}
            onDeleteActiveStep={handleDeleteActiveStep}
          />
        </div>

        {/* Right Sidebar: View narration OR Edit inspector */}
        {mode === 'view' ? (
          <ViewSidebar
            plan={plan}
            frame={frame}
            focusActorId={focusActorId}
            onFocusActor={setFocusActorId}
            onSelectStep={handleSelectStep}
          />
        ) : (
          <EditSidebar
            plan={plan}
            currentTime={currentTime}
            activeStep={activeStep}
            selection={selection}
            onSelect={setSelection}
            onSeek={(t) => {
              setIsPlaying(false);
              setCurrentTime(t);
            }}
            onUpdatePlan={setPlan}
            onExportJson={handleExportJson}
            onImportFile={handleImportFile}
          />
        )}
      </div>

      {/* Toast Notification */}
      {toast && (
        <div className="pointer-events-none fixed right-6 bottom-6 z-50 rounded-lg border border-amber-400/50 bg-slate-900 px-4 py-2 text-xs font-semibold text-amber-200 shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
