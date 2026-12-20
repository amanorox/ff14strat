import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Edit3,
  Eye,
  FilePlus2,
  Footprints,
  Maximize2,
  Redo2,
  RotateCcw,
  Shield,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ArenaCanvas,
  DEFAULT_VIEWPORT,
  MAX_ZOOM,
  MIN_ZOOM,
  SelectionTarget,
  ViewportState,
} from './components/ArenaCanvas';
import { CastBarOverlay } from './components/CastBarOverlay';
import { EditSidebar } from './components/EditSidebar';
import { TimelinePanel } from './components/TimelinePanel';
import { ViewSidebar } from './components/ViewSidebar';
import { createEmptyStrategy, SAMPLE_STRATEGY } from './data/sampleStrategy';
import { evaluateFrame, getSortedSteps } from './engine/interpolate';
import { validateStrategyJson } from './engine/validation';
import { getActorColor, MechanicEvent, StrategyPlan, TimelineStep } from './types/strategy';

const STORAGE_KEY = 'ff14strategy_plan_v1';
const MAX_HISTORY = 60;

interface PlanHistory {
  past: StrategyPlan[];
  present: StrategyPlan;
  future: StrategyPlan[];
}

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
  const [history, setHistory] = useState<PlanHistory>(() => ({
    past: [],
    present: loadInitialPlan(),
    future: [],
  }));
  const plan = history.present;
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  const [mode, setMode] = useState<'view' | 'edit'>('view');
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [loop, setLoop] = useState<boolean>(true);
  const [focusActorId, setFocusActorId] = useState<string | null>(null);
  const [showJobNames, setShowJobNames] = useState<boolean>(false);
  const [showTrajectories, setShowTrajectories] = useState<boolean>(true);
  const [selection, setSelection] = useState<SelectionTarget>(null);
  const [viewport, setViewport] = useState<ViewportState>(DEFAULT_VIEWPORT);
  const [clipboardMechanics, setClipboardMechanics] = useState<MechanicEvent[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const dragActiveRef = useRef<boolean>(false);
  const pasteCountRef = useRef<number>(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  const updatePlan = useCallback(
    (nextOrUpdater: StrategyPlan | ((prev: StrategyPlan) => StrategyPlan)) => {
      setHistory((h) => {
        const next =
          typeof nextOrUpdater === 'function' ? nextOrUpdater(h.present) : nextOrUpdater;
        if (next === h.present) return h;
        return {
          past: [...h.past, h.present].slice(-MAX_HISTORY),
          present: next,
          future: [],
        };
      });
    },
    []
  );

  const updatePlanContinuous = useCallback(
    (updater: (prev: StrategyPlan) => StrategyPlan) => {
      const shouldRecord = !dragActiveRef.current;
      dragActiveRef.current = true;
      setHistory((h) => {
        const next = updater(h.present);
        if (next === h.present) return h;
        if (shouldRecord) {
          return {
            past: [...h.past, h.present].slice(-MAX_HISTORY),
            present: next,
            future: [],
          };
        }
        return { ...h, present: next };
      });
    },
    []
  );

  const handleDragEnd = useCallback(() => {
    dragActiveRef.current = false;
  }, []);

  const handleUndo = useCallback(() => {
    if (history.past.length === 0) return;
    dragActiveRef.current = false;
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      return {
        past: h.past.slice(0, -1),
        present: previous,
        future: [h.present, ...h.future].slice(0, MAX_HISTORY),
      };
    });
    showToast('元に戻しました (Ctrl+Z)');
  }, [history.past.length, showToast]);

  const handleRedo = useCallback(() => {
    if (history.future.length === 0) return;
    dragActiveRef.current = false;
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      return {
        past: [...h.past, h.present].slice(-MAX_HISTORY),
        present: next,
        future: h.future.slice(1),
      };
    });
    showToast('やり直しました (Ctrl+Y)');
  }, [history.future.length, showToast]);

  const handleCopyMechanic = useCallback(() => {
    if (selection?.kind !== 'mechanic' || selection.ids.length === 0) return;
    const idSet = new Set(selection.ids);
    const mechs = plan.mechanics.filter((m) => idSet.has(m.id));
    if (mechs.length === 0) return;
    setClipboardMechanics(JSON.parse(JSON.stringify(mechs)) as MechanicEvent[]);
    pasteCountRef.current = 0;
    if (mechs.length === 1) {
      showToast(`ギミック「${mechs[0].label || mechs[0].type}」をコピーしました`);
    } else {
      showToast(`${mechs.length}個のギミックをコピーしました`);
    }
  }, [plan.mechanics, selection, showToast]);

  const handleCutMechanic = useCallback(() => {
    if (selection?.kind !== 'mechanic' || selection.ids.length === 0) return;
    const idSet = new Set(selection.ids);
    const mechs = plan.mechanics.filter((m) => idSet.has(m.id));
    if (mechs.length === 0) return;
    setClipboardMechanics(JSON.parse(JSON.stringify(mechs)) as MechanicEvent[]);
    pasteCountRef.current = 0;
    updatePlan((prev) => ({
      ...prev,
      mechanics: prev.mechanics.filter((m) => !idSet.has(m.id)),
    }));
    setSelection(null);
    if (mechs.length === 1) {
      showToast(`ギミック「${mechs[0].label || mechs[0].type}」を切り取りました`);
    } else {
      showToast(`${mechs.length}個のギミックを切り取りました`);
    }
  }, [plan.mechanics, selection, showToast, updatePlan]);

  const handleDeleteSelectedMechanics = useCallback(() => {
    if (selection?.kind !== 'mechanic' || selection.ids.length === 0) return;
    const idSet = new Set(selection.ids);
    const mechs = plan.mechanics.filter((m) => idSet.has(m.id));
    if (mechs.length === 0) return;
    updatePlan((prev) => ({
      ...prev,
      mechanics: prev.mechanics.filter((m) => !idSet.has(m.id)),
    }));
    setSelection(null);
    if (mechs.length === 1) {
      showToast(`ギミック「${mechs[0].label || mechs[0].type}」を削除しました`);
    } else {
      showToast(`${mechs.length}個のギミックを削除しました`);
    }
  }, [plan.mechanics, selection, showToast, updatePlan]);

  const handleDeleteSelectedMarker = useCallback(() => {
    if (selection?.kind !== 'marker') return;
    const marker = plan.arena.markers.find((m) => m.id === selection.id);
    if (!marker) return;
    updatePlan((prev) => ({
      ...prev,
      arena: {
        ...prev.arena,
        markers: prev.arena.markers.filter((m) => m.id !== marker.id),
      },
    }));
    setSelection(null);
    showToast(`マーカー「${marker.label}」を削除しました`);
  }, [plan.arena.markers, selection, showToast, updatePlan]);

  const handleDeleteSelectedActor = useCallback(() => {
    if (selection?.kind !== 'actor') return;
    const actor = plan.actors.find((a) => a.id === selection.id);
    if (!actor) return;
    updatePlan((prev) => ({
      ...prev,
      actors: prev.actors.filter((a) => a.id !== actor.id),
      steps: prev.steps.map((s) => {
        const nextActors = { ...s.actors };
        delete nextActors[actor.id];
        let nextRoleNotes = s.roleNotes;
        if (s.roleNotes && actor.id in s.roleNotes) {
          nextRoleNotes = { ...s.roleNotes };
          delete nextRoleNotes[actor.id];
        }
        return {
          ...s,
          actors: nextActors,
          roleNotes: nextRoleNotes,
        };
      }),
    }));
    setSelection(null);
    showToast(`キャラクター「${actor.name}」を削除しました`);
  }, [plan.actors, selection, showToast, updatePlan]);

  const handlePasteMechanic = useCallback(() => {
    if (clipboardMechanics.length === 0) return;
    const minStart = Math.min(...clipboardMechanics.map((m) => m.startTime));
    const maxEnd = Math.max(...clipboardMechanics.map((m) => m.endTime));
    const inSameTimeWindow = currentTime >= minStart && currentTime <= maxEnd;
    const limit = plan.arena.radius + 4;
    const clampCoord = (v: number) =>
      Math.max(-limit, Math.min(limit, Math.round(v * 10) / 10));

    let offset = 0;
    let timeDelta = 0;
    if (inSameTimeWindow) {
      pasteCountRef.current += 1;
      offset = pasteCountRef.current * 2;
    } else {
      const newBaseStart = Math.round(currentTime * 10) / 10;
      timeDelta = newBaseStart - minStart;
    }

    const nowBase = Date.now().toString(36);
    const pastedList: MechanicEvent[] = clipboardMechanics.map((src, idx) => {
      const pasted: MechanicEvent = JSON.parse(JSON.stringify(src));
      pasted.id = `${src.type}-${nowBase}-${idx}-${Math.random().toString(36).slice(2, 5)}`;

      if (inSameTimeWindow) {
        if (pasted.type === 'tower') {
          pasted.x = clampCoord(pasted.x + offset);
          pasted.y = clampCoord(pasted.y + offset);
        } else if (
          pasted.type === 'aoe_circle' ||
          pasted.type === 'aoe_donut' ||
          pasted.type === 'aoe_cross' ||
          pasted.type === 'stack'
        ) {
          if (!pasted.targetActorId) {
            pasted.x = clampCoord((pasted.x ?? 0) + offset);
            pasted.y = clampCoord((pasted.y ?? 0) + offset);
          }
        } else if (
          pasted.type === 'aoe_cone' ||
          pasted.type === 'aoe_line' ||
          pasted.type === 'knockback'
        ) {
          if (!pasted.sourceActorId) {
            pasted.x = clampCoord((pasted.x ?? 0) + offset);
            pasted.y = clampCoord((pasted.y ?? 0) + offset);
          }
        } else if (pasted.type === 'tether') {
          if (!pasted.fromActorId) {
            pasted.fromX = clampCoord((pasted.fromX ?? 0) + offset);
            pasted.fromY = clampCoord((pasted.fromY ?? 0) + offset);
          }
          if (!pasted.toActorId) {
            pasted.toX = clampCoord((pasted.toX ?? 0) + offset);
            pasted.toY = clampCoord((pasted.toY ?? 0) + offset);
          }
        }
      } else {
        pasted.startTime = Math.round((src.startTime + timeDelta) * 10) / 10;
        pasted.endTime = Math.round((src.endTime + timeDelta) * 10) / 10;
        if (src.resolveTime !== undefined) {
          pasted.resolveTime = Math.round((src.resolveTime + timeDelta) * 10) / 10;
        }
      }
      return pasted;
    });

    updatePlan((prev) => ({
      ...prev,
      mechanics: [...prev.mechanics, ...pastedList],
    }));
    setSelection({ kind: 'mechanic', ids: pastedList.map((m) => m.id) });
    if (pastedList.length === 1) {
      showToast(`ギミック「${pastedList[0].label || pastedList[0].type}」を貼り付けました`);
    } else {
      showToast(`${pastedList.length}個のギミックを貼り付けました`);
    }
  }, [clipboardMechanics, currentTime, plan.arena.radius, showToast, updatePlan]);

  // Clear focusActorId if that actor was deleted
  useEffect(() => {
    if (focusActorId && !plan.actors.some((a) => a.id === focusActorId)) {
      setFocusActorId(null);
    }
  }, [focusActorId, plan.actors]);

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

  // Keyboard shortcuts (Space, ArrowLeft/Right, Delete, Ctrl+Z/Y, Ctrl+C/X/V in edit mode)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      const isMod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mode === 'edit' && !isMod && !e.altKey && e.key === 'Delete') {
        if (selection?.kind === 'mechanic' && selection.ids.length > 0) {
          e.preventDefault();
          handleDeleteSelectedMechanics();
          return;
        }
        if (selection?.kind === 'marker') {
          e.preventDefault();
          handleDeleteSelectedMarker();
          return;
        }
        if (selection?.kind === 'actor') {
          e.preventDefault();
          handleDeleteSelectedActor();
          return;
        }
      }

      if (isMod && mode === 'edit') {
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if ((key === 'z' && e.shiftKey) || key === 'y') {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (
          key === 'c' &&
          selection?.kind === 'mechanic' &&
          selection.ids.length > 0 &&
          !window.getSelection()?.toString()
        ) {
          e.preventDefault();
          handleCopyMechanic();
          return;
        }
        if (
          key === 'x' &&
          selection?.kind === 'mechanic' &&
          selection.ids.length > 0 &&
          !window.getSelection()?.toString()
        ) {
          e.preventDefault();
          handleCutMechanic();
          return;
        }
        if (key === 'v' && clipboardMechanics.length > 0) {
          e.preventDefault();
          handlePasteMechanic();
          return;
        }
      }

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
  }, [
    plan.duration,
    mode,
    selection,
    clipboardMechanics.length,
    handleUndo,
    handleRedo,
    handleCopyMechanic,
    handleCutMechanic,
    handlePasteMechanic,
    handleDeleteSelectedMechanics,
    handleDeleteSelectedMarker,
    handleDeleteSelectedActor,
  ]);

  const frame = useMemo(() => evaluateFrame(plan, currentTime), [plan, currentTime]);
  const activeStep = frame.currentStep;

  const handleSelectStep = (step: TimelineStep) => {
    setIsPlaying(false);
    setCurrentTime(step.time);
  };

  const handleMoveStepTime = (stepId: string, time: number) => {
    const clamped = Math.max(0, Math.min(plan.duration, Math.round(time * 10) / 10));
    setIsPlaying(false);
    setCurrentTime(clamped);
    updatePlanContinuous((prev) => ({
      ...prev,
      steps: getSortedSteps(
        prev.steps.map((s) => (s.id === stepId ? { ...s, time: clamped } : s))
      ),
    }));
  };

  // Dragging an actor in Edit mode updates the activeStep's actor pose
  const handleMoveActor = (actorId: string, x: number, y: number) => {
    if (!activeStep) return;
    updatePlanContinuous((prev) => ({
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
    updatePlanContinuous((prev) => ({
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
    updatePlanContinuous((prev) => ({
      ...prev,
      arena: {
        ...prev.arena,
        markers: prev.arena.markers.map((mk) => (mk.id === markerId ? { ...mk, x, y } : mk)),
      },
    }));
  };

  const handleUpdateMechanic = (mechanicId: string, patch: Partial<MechanicEvent>) => {
    updatePlanContinuous((prev) => ({
      ...prev,
      mechanics: prev.mechanics.map((m) =>
        m.id === mechanicId ? ({ ...m, ...patch } as MechanicEvent) : m
      ),
    }));
  };

  const handleUpdateMechanics = (
    updates: Array<{ id: string; patch: Partial<MechanicEvent> }>
  ) => {
    if (updates.length === 0) return;
    const patchMap = new Map(updates.map((u) => [u.id, u.patch]));
    updatePlanContinuous((prev) => ({
      ...prev,
      mechanics: prev.mechanics.map((m) => {
        const patch = patchMap.get(m.id);
        return patch ? ({ ...m, ...patch } as MechanicEvent) : m;
      }),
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
    updatePlan((prev) => ({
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
    updatePlan((prev) => ({
      ...prev,
      steps: getSortedSteps([...prev.steps, dup]),
    }));
    setCurrentTime(nextTime);
    showToast('ステップを複製しました');
  };

  const handleDeleteActiveStep = () => {
    if (!activeStep || plan.steps.length <= 1) return;
    const remaining = plan.steps.filter((s) => s.id !== activeStep.id);
    updatePlan((prev) => ({ ...prev, steps: remaining }));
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

  const handleResetViewport = useCallback(() => {
    setViewport(DEFAULT_VIEWPORT);
  }, []);

  const handleZoomStep = useCallback((factor: number) => {
    setViewport((prev) => {
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.zoom * factor));
      return { ...prev, zoom: nextZoom };
    });
  }, []);

  const handleImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const res = validateStrategyJson(reader.result);
      if (!res.valid || !res.plan) {
        showToast(`読込エラー: ${res.errors[0]}`);
        return;
      }
      updatePlan(res.plan);
      setCurrentTime(0);
      setIsPlaying(false);
      setSelection(null);
      setViewport(DEFAULT_VIEWPORT);
      showToast(`「${res.plan.title}」を読み込みました`);
    };
    reader.readAsText(file);
  };

  const handleCreateNew = () => {
    const ok = window.confirm(
      '現在のステップ・ギミック・フィールド設定をすべて消去して新規作成しますか？\n（残しておきたい場合は、先に「保存」からJSONを書き出してください）'
    );
    if (!ok) return;
    updatePlan(createEmptyStrategy());
    setCurrentTime(0);
    setIsPlaying(false);
    setFocusActorId(null);
    setSelection(null);
    setViewport(DEFAULT_VIEWPORT);
    setMode('edit');
    showToast('すべて消去して新規作成しました');
  };

  const handleResetToSample = () => {
    updatePlan(SAMPLE_STRATEGY);
    setCurrentTime(0);
    setIsPlaying(false);
    setFocusActorId(null);
    setSelection(null);
    setViewport(DEFAULT_VIEWPORT);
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

          {mode === 'edit' && (
            <div className="ml-1 flex items-center gap-1 border-l border-slate-700 pl-2">
              <button
                onClick={handleUndo}
                disabled={!canUndo}
                title="元に戻す (Ctrl+Z)"
                className="flex items-center justify-center rounded-md border border-slate-700 bg-slate-800 p-1.5 text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={handleRedo}
                disabled={!canRedo}
                title="やり直す (Ctrl+Y / Ctrl+Shift+Z)"
                className="flex items-center justify-center rounded-md border border-slate-700 bg-slate-800 p-1.5 text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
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
          <div className="relative min-h-0 flex-1 overflow-hidden bg-[radial-gradient(circle_at_center,_#172033_0%,_#020617_75%)]">
            {/* Main 2D SVG Arena */}
            <div className="h-full w-full">
              <ArenaCanvas
                plan={plan}
                frame={frame}
                mode={mode}
                focusActorId={focusActorId}
                showJobNames={showJobNames}
                showTrajectories={showTrajectories}
                selection={selection}
                viewport={viewport}
                onViewportChange={setViewport}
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
                onUpdateMechanic={handleUpdateMechanic}
                onUpdateMechanics={handleUpdateMechanics}
                onDragEnd={handleDragEnd}
              />
            </div>

            {/* Boss Cast Bar Overlay */}
            <CastBarOverlay frame={frame} />

            {/* Edit mode badge */}
            {mode === 'edit' && (
              <div className="pointer-events-none absolute top-3 left-3 z-10 rounded-md border border-sky-400/40 bg-sky-950/85 px-2.5 py-1 text-[11px] font-semibold text-sky-200 backdrop-blur-sm">
                編集モード: クリック選択（Ctrl+クリックでギミック複数選択 / Deleteで削除 / ドラッグで移動）
              </div>
            )}

            {/* Zoom & Pan Controls Overlay */}
            <div
              className="absolute top-3 right-3 z-10 flex items-center gap-0.5 rounded-lg border border-slate-700/80 bg-slate-950/85 p-1 shadow-lg backdrop-blur-sm"
              title="ホイールで拡大縮小 / ドラッグ（背景・中ボタン・右ボタン）で画面移動"
            >
              <button
                type="button"
                onClick={() => handleZoomStep(1 / 1.25)}
                disabled={viewport.zoom <= MIN_ZOOM + 0.001}
                title="縮小 (ホイール下)"
                className="flex h-6 w-6 items-center justify-center rounded text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleResetViewport}
                title="クリックで表示位置と倍率を100%にリセット"
                className={`min-w-[3.2rem] rounded px-1.5 py-0.5 font-mono text-[11px] font-bold transition ${
                  Math.abs(viewport.zoom - 1) > 0.01 ||
                  Math.abs(viewport.panX) > 0.05 ||
                  Math.abs(viewport.panY) > 0.05
                    ? 'text-amber-300 hover:bg-slate-800'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {Math.round(viewport.zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => handleZoomStep(1.25)}
                disabled={viewport.zoom >= MAX_ZOOM - 0.001}
                title="拡大 (ホイール上)"
                className="flex h-6 w-6 items-center justify-center rounded text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              {(Math.abs(viewport.zoom - 1) > 0.01 ||
                Math.abs(viewport.panX) > 0.05 ||
                Math.abs(viewport.panY) > 0.05) && (
                <button
                  type="button"
                  onClick={handleResetViewport}
                  title="表示位置と倍率をリセット"
                  className="ml-0.5 flex h-6 w-6 items-center justify-center rounded border-l border-slate-800 pl-0.5 text-amber-300 transition hover:bg-slate-800 hover:text-amber-200"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              )}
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
            onMoveStepTime={handleMoveStepTime}
            onDragEnd={handleDragEnd}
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
            onUpdatePlan={updatePlan}
            onExportJson={handleExportJson}
            onImportFile={handleImportFile}
            onCopyMechanic={handleCopyMechanic}
            onCutMechanic={handleCutMechanic}
            onPasteMechanic={handlePasteMechanic}
            onDeleteSelectedMechanics={handleDeleteSelectedMechanics}
            canPasteMechanic={clipboardMechanics.length > 0}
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
