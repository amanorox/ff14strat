import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Circle,
  Diamond,
  Download,
  Edit3,
  Eye,
  FilePlus2,
  Film,
  Footprints,
  Globe,
  Loader2,
  Maximize2,
  Menu,
  Minus,
  MousePointer2,
  Redo2,
  RotateCcw,
  Save,
  Shield,
  Sparkles,
  Square,
  Triangle,
  Type,
  Undo2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AiGenerateModal } from './components/AiGenerateModal';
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
import { RotationControl } from './components/RotationControl';
import { TimelinePanel } from './components/TimelinePanel';
import { VideoExportModal } from './components/VideoExportModal';
import { ViewSidebar } from './components/ViewSidebar';
import { createEmptyStrategy, SAMPLE_STRATEGY } from './data/sampleStrategy';
import { evaluateFrame, getSortedSteps } from './engine/interpolate';
import { validateStrategyJson } from './engine/validation';
import { AiGenerationMode } from './utils/aiClient';
import {
  CanvasAnnotation,
  getActorColor,
  MechanicEvent,
  StrategyPlan,
  TimelineStep,
} from './types/strategy';
import {
  createDefaultShapeAnnotation,
  createDefaultTextAnnotation,
  PlacementTool,
} from './utils/annotations';
import {
  fetchRemoteStrategy,
  getDataUrlParam,
  removeDataUrlParam,
} from './utils/remoteStrategy';
import { isVideoExportSupported } from './utils/videoExport';
import { useWebMcp } from './hooks/useWebMcp';

const STORAGE_KEY = 'ff14strategy_plan_v1';
const MAX_HISTORY = 60;
const GITHUB_REPO_URL = 'https://github.com/amanorox/ff14strat';

type RemoteDataState =
  | { status: 'idle' }
  | { status: 'loading'; url: string }
  | { status: 'loaded'; url: string }
  | { status: 'error'; url: string; message: string };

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
  const [placementTool, setPlacementTool] = useState<PlacementTool>(null);
  const [viewport, setViewport] = useState<ViewportState>(DEFAULT_VIEWPORT);
  const [clipboardMechanics, setClipboardMechanics] = useState<MechanicEvent[]>([]);
  const [clipboardAnnotation, setClipboardAnnotation] = useState<CanvasAnnotation | null>(null);
  const [isExportingVideo, setIsExportingVideo] = useState<boolean>(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [mobilePanelCollapsed, setMobilePanelCollapsed] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);
  const [remoteState, setRemoteState] = useState<RemoteDataState>(() => {
    const dataUrl = getDataUrlParam();
    return dataUrl ? { status: 'loading', url: dataUrl } : { status: 'idle' };
  });

  const isRemoteViewing = remoteState.status === 'loading' || remoteState.status === 'loaded';

  const toastTimerRef = useRef<number | null>(null);
  const dragActiveRef = useRef<boolean>(false);
  const pasteCountRef = useRef<number>(0);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileMenuOpen]);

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
    setClipboardAnnotation(null);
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
    setClipboardAnnotation(null);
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

  const handleDeleteSelectedAnnotation = useCallback(() => {
    if (selection?.kind !== 'annotation') return;
    const ann = (plan.annotations ?? []).find((a) => a.id === selection.id);
    if (!ann) return;
    updatePlan((prev) => ({
      ...prev,
      annotations: (prev.annotations ?? []).filter((a) => a.id !== ann.id),
    }));
    setSelection(null);
    showToast(ann.kind === 'text' ? 'テキストを削除しました' : 'シェイプを削除しました');
  }, [plan.annotations, selection, showToast, updatePlan]);

  const handleCopyAnnotation = useCallback(() => {
    if (selection?.kind !== 'annotation') return;
    const ann = (plan.annotations ?? []).find((a) => a.id === selection.id);
    if (!ann) return;
    setClipboardAnnotation(JSON.parse(JSON.stringify(ann)) as CanvasAnnotation);
    setClipboardMechanics([]);
    pasteCountRef.current = 0;
    showToast(ann.kind === 'text' ? 'テキストをコピーしました' : 'シェイプをコピーしました');
  }, [plan.annotations, selection, showToast]);

  const handleCutAnnotation = useCallback(() => {
    if (selection?.kind !== 'annotation') return;
    const ann = (plan.annotations ?? []).find((a) => a.id === selection.id);
    if (!ann) return;
    setClipboardAnnotation(JSON.parse(JSON.stringify(ann)) as CanvasAnnotation);
    setClipboardMechanics([]);
    pasteCountRef.current = 0;
    updatePlan((prev) => ({
      ...prev,
      annotations: (prev.annotations ?? []).filter((a) => a.id !== ann.id),
    }));
    setSelection(null);
    showToast(ann.kind === 'text' ? 'テキストを切り取りました' : 'シェイプを切り取りました');
  }, [plan.annotations, selection, showToast, updatePlan]);

  const handlePasteAnnotation = useCallback(() => {
    if (!clipboardAnnotation) return;
    pasteCountRef.current += 1;
    const offset = pasteCountRef.current * 1.5;
    const limit = plan.arena.radius + plan.arena.radius * 0.42 - 1;
    const clampCoord = (v: number) =>
      Math.max(-limit, Math.min(limit, Math.round(v * 10) / 10));
    const pasted: CanvasAnnotation = {
      ...(JSON.parse(JSON.stringify(clipboardAnnotation)) as CanvasAnnotation),
      id: `${clipboardAnnotation.kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      x: clampCoord(clipboardAnnotation.x + offset),
      y: clampCoord(clipboardAnnotation.y + offset),
    };
    updatePlan((prev) => ({
      ...prev,
      annotations: [...(prev.annotations ?? []), pasted],
    }));
    setSelection({ kind: 'annotation', id: pasted.id });
    showToast(pasted.kind === 'text' ? 'テキストを貼り付けました' : 'シェイプを貼り付けました');
  }, [clipboardAnnotation, plan.arena.radius, showToast, updatePlan]);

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

  // Load strategy JSON from `?data=<url>` query parameter in view-only (non-persisting) mode
  useEffect(() => {
    const dataUrl = getDataUrlParam();
    if (!dataUrl) return;

    const controller = new AbortController();
    setRemoteState({ status: 'loading', url: dataUrl });

    fetchRemoteStrategy(dataUrl, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        if (!res.ok) {
          setRemoteState({
            status: 'error',
            url: res.resolvedUrl ?? dataUrl,
            message: res.error,
          });
          showToast(`外部JSON読込エラー: ${res.error}`);
          return;
        }
        setHistory({
          past: [],
          present: res.plan,
          future: [],
        });
        setMode('view');
        setCurrentTime(0);
        setIsPlaying(false);
        setFocusActorId(null);
        setSelection(null);
        setPlacementTool(null);
        setViewport(DEFAULT_VIEWPORT);
        setRemoteState({ status: 'loaded', url: res.resolvedUrl });
        showToast(`外部URLから「${res.plan.title}」を読み込みました（閲覧中）`);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : '不明なエラーが発生しました。';
        setRemoteState({ status: 'error', url: dataUrl, message: msg });
        showToast(`外部JSON読込エラー: ${msg}`);
      });

    return () => {
      controller.abort();
    };
  }, [showToast]);

  // Persist edits automatically to localStorage (paused while viewing remote `?data=` JSON)
  useEffect(() => {
    if (isRemoteViewing) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
    } catch {
      // ignore quota errors
    }
  }, [plan, isRemoteViewing]);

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
      if (isExportingVideo || isAiModalOpen) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      const isMod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mode === 'edit' && e.key === 'Escape' && placementTool !== null) {
        e.preventDefault();
        setPlacementTool(null);
        return;
      }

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
        if (selection?.kind === 'annotation') {
          e.preventDefault();
          handleDeleteSelectedAnnotation();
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
        if (key === 'c' && !window.getSelection()?.toString()) {
          if (selection?.kind === 'mechanic' && selection.ids.length > 0) {
            e.preventDefault();
            handleCopyMechanic();
            return;
          }
          if (selection?.kind === 'annotation') {
            e.preventDefault();
            handleCopyAnnotation();
            return;
          }
        }
        if (key === 'x' && !window.getSelection()?.toString()) {
          if (selection?.kind === 'mechanic' && selection.ids.length > 0) {
            e.preventDefault();
            handleCutMechanic();
            return;
          }
          if (selection?.kind === 'annotation') {
            e.preventDefault();
            handleCutAnnotation();
            return;
          }
        }
        if (key === 'v') {
          if (clipboardAnnotation) {
            e.preventDefault();
            handlePasteAnnotation();
            return;
          }
          if (clipboardMechanics.length > 0) {
            e.preventDefault();
            handlePasteMechanic();
            return;
          }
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
    isExportingVideo,
    isAiModalOpen,
    plan.duration,
    mode,
    selection,
    placementTool,
    clipboardMechanics.length,
    clipboardAnnotation,
    handleUndo,
    handleRedo,
    handleCopyMechanic,
    handleCutMechanic,
    handlePasteMechanic,
    handleCopyAnnotation,
    handleCutAnnotation,
    handlePasteAnnotation,
    handleDeleteSelectedMechanics,
    handleDeleteSelectedMarker,
    handleDeleteSelectedActor,
    handleDeleteSelectedAnnotation,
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

  const handlePlaceAnnotation = useCallback(
    (x: number, y: number, tool: NonNullable<PlacementTool>) => {
      const created: CanvasAnnotation =
        tool.kind === 'text'
          ? createDefaultTextAnnotation(x, y)
          : createDefaultShapeAnnotation(tool.shape, x, y);
      updatePlan((prev) => ({
        ...prev,
        annotations: [...(prev.annotations ?? []), created],
      }));
      setSelection({ kind: 'annotation', id: created.id });
      setPlacementTool(null);
      showToast(
        tool.kind === 'text'
          ? `テキストを配置しました (${x.toFixed(1)}, ${y.toFixed(1)})`
          : `シェイプを配置しました (${x.toFixed(1)}, ${y.toFixed(1)})`
      );
    },
    [showToast, updatePlan]
  );

  const handleUpdateAnnotation = useCallback(
    (annotationId: string, patch: Partial<CanvasAnnotation>) => {
      updatePlanContinuous((prev) => ({
        ...prev,
        annotations: (prev.annotations ?? []).map((a) =>
          a.id === annotationId ? ({ ...a, ...patch } as CanvasAnnotation) : a
        ),
      }));
    },
    [updatePlanContinuous]
  );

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

  const handleStartVideoExport = () => {
    if (!isVideoExportSupported()) {
      showToast('お使いのブラウザは動画書き出しに対応していません');
      return;
    }
    setIsPlaying(false);
    setIsExportingVideo(true);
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

  const handleSaveRemoteToLocal = () => {
    removeDataUrlParam();
    setRemoteState({ status: 'idle' });
    showToast('外部JSONをローカル保存に取り込みました');
  };

  const handleExitRemoteView = () => {
    removeDataUrlParam();
    const localPlan = loadInitialPlan();
    setHistory({
      past: [],
      present: localPlan,
      future: [],
    });
    setCurrentTime(0);
    setIsPlaying(false);
    setFocusActorId(null);
    setSelection(null);
    setPlacementTool(null);
    setViewport(DEFAULT_VIEWPORT);
    setRemoteState({ status: 'idle' });
    showToast('ローカル保存データに戻りました');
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
      if (remoteState.status !== 'idle') {
        removeDataUrlParam();
        setRemoteState({ status: 'idle' });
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
    if (remoteState.status !== 'idle') {
      removeDataUrlParam();
      setRemoteState({ status: 'idle' });
    }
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
    if (remoteState.status !== 'idle') {
      removeDataUrlParam();
      setRemoteState({ status: 'idle' });
    }
    updatePlan(SAMPLE_STRATEGY);
    setCurrentTime(0);
    setIsPlaying(false);
    setFocusActorId(null);
    setSelection(null);
    setViewport(DEFAULT_VIEWPORT);
    showToast('サンプルギミックに戻しました');
  };

  const handleOpenAiModal = () => {
    setIsPlaying(false);
    setIsAiModalOpen(true);
  };

  const handleApplyAiPlan = (generatedPlan: StrategyPlan, appliedMode: AiGenerationMode) => {
    if (remoteState.status !== 'idle') {
      removeDataUrlParam();
      setRemoteState({ status: 'idle' });
    }
    updatePlan(generatedPlan);
    setCurrentTime(0);
    setIsPlaying(false);
    setSelection(null);
    setPlacementTool(null);
    if (appliedMode === 'new') {
      setFocusActorId(null);
      setViewport(DEFAULT_VIEWPORT);
    }
    setIsAiModalOpen(false);
    showToast(
      appliedMode === 'new'
        ? `AIで「${generatedPlan.title}」を作成して適用しました（Ctrl+Zで元に戻せます）`
        : `AIの修正を「${generatedPlan.title}」に適用しました（Ctrl+Zで元に戻せます）`
    );
  };

  const handleApplyWebMcpPlan = useCallback(
    (nextPlan: StrategyPlan, options?: { resetViewport?: boolean }) => {
      if (remoteState.status !== 'idle') {
        removeDataUrlParam();
        setRemoteState({ status: 'idle' });
      }
      updatePlan(nextPlan);
      setCurrentTime(0);
      setIsPlaying(false);
      setSelection(null);
      setPlacementTool(null);
      if (options?.resetViewport ?? true) {
        setFocusActorId(null);
        setViewport(DEFAULT_VIEWPORT);
      }
    },
    [remoteState.status, updatePlan]
  );

  useWebMcp({
    plan,
    mode,
    currentTime,
    isPlaying,
    playbackRate,
    loop,
    focusActorId,
    showJobNames,
    showTrajectories,
    viewport,
    canUndo,
    canRedo,
    isRemoteViewing,
    applyFullPlan: handleApplyWebMcpPlan,
    updatePlan,
    setMode,
    setCurrentTime,
    setIsPlaying,
    setPlaybackRate,
    setLoop,
    setFocusActorId,
    setShowJobNames,
    setShowTrajectories,
    setSelection,
    setViewport,
    handleUndo,
    handleRedo,
    showToast,
  });

  const players = plan.actors.filter((a) => a.kind === 'player');
  const isViewportModified =
    Math.abs(viewport.zoom - 1) > 0.01 ||
    Math.abs(viewport.panX) > 0.05 ||
    Math.abs(viewport.panY) > 0.05 ||
    Math.abs(viewport.rotation) > 0.01;

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Top Header Bar */}
      <header className="relative z-30 flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-2.5 py-1.5 lg:px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 lg:gap-2.5">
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

        {/* Desktop Center: View / Edit Mode Switch + Display toggles (unchanged at lg+) */}
        <div className="hidden shrink-0 items-center gap-1.5 lg:flex">
          <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
            <button
              onClick={() => {
                setMode('view');
                setSelection(null);
                setPlacementTool(null);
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

        {/* Desktop Right: AI Generate / New / JSON Import / Export / Sample Reset (unchanged at lg+) */}
        <div className="hidden shrink-0 items-center gap-1.5 lg:flex">
          <button
            onClick={handleOpenAiModal}
            title="AIを使って攻略データを自動作成・修正"
            className="flex items-center gap-1 rounded-md border border-violet-500/50 bg-violet-500/20 px-2 py-1 text-xs font-semibold text-violet-100 transition hover:bg-violet-500/30"
          >
            <Sparkles className="h-3.5 w-3.5 text-violet-300" />
            AI生成
          </button>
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
            onClick={handleStartVideoExport}
            disabled={isExportingVideo}
            title="タイムラインを動画(WebM)として書き出す"
            className="flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Film className="h-3.5 w-3.5" />
            動画
          </button>
          <button
            onClick={handleResetToSample}
            title="サンプルデータに戻す"
            className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 p-1.5 text-xs text-slate-400 transition hover:border-slate-700 hover:text-slate-200"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="GitHubリポジトリを開く"
            aria-label="GitHubリポジトリを開く"
            className="flex items-center justify-center rounded-md border border-slate-700 bg-slate-800 p-1.5 text-slate-300 transition hover:bg-slate-700 hover:text-white"
          >
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              className="h-3.5 w-3.5"
            >
              <path d="M12 0.297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
            </svg>
          </a>
        </div>

        {/* Mobile Quick Toggles & Menu Button (< lg) */}
        <div ref={mobileMenuRef} className="relative flex shrink-0 items-center gap-1 lg:hidden">
          {mode === 'edit' ? (
            <>
              <button
                type="button"
                onClick={handleUndo}
                disabled={!canUndo}
                aria-label="元に戻す"
                className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 bg-slate-800 text-slate-200 transition hover:bg-slate-700 disabled:opacity-35"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('view');
                  setSelection(null);
                  setPlacementTool(null);
                }}
                className="flex items-center gap-1 rounded-md bg-amber-500 px-2 py-1 text-[11px] font-bold text-slate-950 shadow"
              >
                <Eye className="h-3.5 w-3.5" />
                再生へ
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setShowJobNames((v) => !v)}
                aria-label="ロール名とジョブ名を切替"
                className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  showJobNames
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-slate-700 bg-slate-800 text-slate-300'
                }`}
              >
                <Shield className="h-3.5 w-3.5" />
                {showJobNames ? 'ジョブ' : 'ロール'}
              </button>
              <button
                type="button"
                onClick={() => setShowTrajectories((v) => !v)}
                aria-label="移動軌跡の表示切替"
                className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  showTrajectories
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-slate-700 bg-slate-800 text-slate-300'
                }`}
              >
                <Footprints className="h-3.5 w-3.5" />
                軌跡
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="メニューを開く"
            aria-expanded={mobileMenuOpen}
            className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
              mobileMenuOpen
                ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>

          <input
            ref={mobileFileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportFile(f);
              e.target.value = '';
            }}
            className="hidden"
          />

          {/* Mobile Menu Popover */}
          {mobileMenuOpen && (
            <div className="absolute top-full right-0 z-40 mt-1.5 w-64 rounded-xl border border-slate-700/90 bg-slate-900/98 p-2 text-xs shadow-2xl backdrop-blur-md">
              {/* Mode Switch */}
              <div className="mb-2 border-b border-slate-800 pb-2">
                <div className="mb-1.5 px-1 text-[10px] font-bold tracking-wider text-slate-400">
                  表示モード
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-slate-950 p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('view');
                      setSelection(null);
                      setPlacementTool(null);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-xs font-bold transition ${
                      mode === 'view'
                        ? 'bg-amber-500 text-slate-950 shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    再生
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('edit');
                      setIsPlaying(false);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-xs font-bold transition ${
                      mode === 'edit'
                        ? 'bg-sky-500 text-slate-950 shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    編集
                  </button>
                </div>
                <p className="mt-1 px-1 text-[10px] text-slate-500">
                  ※詳細な編集操作はPC画面での利用を推奨します
                </p>
                {mode === 'edit' && (
                  <div className="mt-1.5 grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        handleUndo();
                        setMobileMenuOpen(false);
                      }}
                      disabled={!canUndo}
                      className="flex items-center justify-center gap-1 rounded-md border border-slate-700 bg-slate-800 py-1.5 text-[11px] font-medium text-slate-200 disabled:opacity-35"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      元に戻す
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleRedo();
                        setMobileMenuOpen(false);
                      }}
                      disabled={!canRedo}
                      className="flex items-center justify-center gap-1 rounded-md border border-slate-700 bg-slate-800 py-1.5 text-[11px] font-medium text-slate-200 disabled:opacity-35"
                    >
                      <Redo2 className="h-3.5 w-3.5" />
                      やり直す
                    </button>
                  </div>
                )}
              </div>

              {/* Quick View Actions */}
              {isViewportModified && (
                <div className="mb-2 border-b border-slate-800 pb-2">
                  <button
                    type="button"
                    onClick={() => {
                      handleResetViewport();
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-amber-300 transition hover:bg-slate-800"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    拡大・位置・回転をリセット
                  </button>
                </div>
              )}

              {/* File & Data Actions */}
              <div className="space-y-0.5 border-b border-slate-800 pb-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleOpenAiModal();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-semibold text-violet-200 transition hover:bg-violet-500/15"
                >
                  <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                  AIで自動作成・修正
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    mobileFileInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-slate-200 transition hover:bg-slate-800"
                >
                  <Upload className="h-3.5 w-3.5 text-slate-400" />
                  JSONファイルを読込
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleExportJson();
                    setMobileMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-slate-200 transition hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5 text-slate-400" />
                  JSONファイルを保存
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleStartVideoExport();
                  }}
                  disabled={isExportingVideo}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-amber-200 transition hover:bg-slate-800 disabled:opacity-45"
                >
                  <Film className="h-3.5 w-3.5 text-amber-400" />
                  動画書き出し (WebM)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleResetToSample();
                    setMobileMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-slate-300 transition hover:bg-slate-800"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-slate-400" />
                  サンプルデータに戻す
                </button>
              </div>

              {/* Danger & External Link */}
              <div className="mt-1.5 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleCreateNew();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-rose-300 transition hover:bg-rose-500/15"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  すべて消去して新規作成
                </button>
                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                    className="h-3.5 w-3.5"
                  >
                    <path d="M12 0.297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
                  </svg>
                  GitHubリポジトリを開く
                </a>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Remote ?data= Status Banner */}
      {remoteState.status === 'loading' && (
        <div className="flex items-center gap-2 border-b border-sky-500/30 bg-sky-950/60 px-2.5 py-1.5 text-xs text-sky-200 lg:px-4">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
          <span className="shrink-0 font-semibold">外部JSONを読み込み中...</span>
          <span className="min-w-0 truncate text-sky-300/80" title={remoteState.url}>
            {remoteState.url}
          </span>
        </div>
      )}

      {remoteState.status === 'loaded' && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-amber-500/30 bg-amber-950/45 px-2.5 py-1.5 text-xs text-amber-100 lg:gap-2 lg:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 lg:gap-2">
            <Globe className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[11px] font-bold text-amber-300">
              外部JSON閲覧中
            </span>
            <span
              className="hidden min-w-0 truncate text-amber-200/85 sm:inline"
              title={remoteState.url}
            >
              {remoteState.url}
            </span>
            <span className="hidden shrink-0 text-[11px] text-amber-200/70 lg:inline">
              （自動保存OFF・ローカル保存データは保持されます）
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleSaveRemoteToLocal}
              title="表示中の外部JSONを自分のローカル保存データとして取り込む"
              className="flex items-center gap-1 rounded border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-100 transition hover:bg-amber-500/30"
            >
              <Save className="h-3 w-3" />
              <span className="sm:hidden">保存</span>
              <span className="hidden sm:inline">ローカルに保存</span>
            </button>
            <button
              type="button"
              onClick={handleExitRemoteView}
              title="外部JSONの閲覧を終了してローカル保存データへ戻る"
              className="flex items-center gap-1 rounded border border-slate-600 bg-slate-800/90 px-2 py-0.5 text-[11px] font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              <RotateCcw className="h-3 w-3" />
              <span className="sm:hidden">戻る</span>
              <span className="hidden sm:inline">ローカルデータに戻る</span>
            </button>
          </div>
        </div>
      )}

      {remoteState.status === 'error' && (
        <div className="flex items-center justify-between gap-2 border-b border-rose-500/40 bg-rose-950/60 px-2.5 py-1.5 text-xs text-rose-200 lg:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span className="truncate" title={`${remoteState.message} (${remoteState.url})`}>
              <strong className="font-semibold">外部JSON読込エラー:</strong> {remoteState.message}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setRemoteState({ status: 'idle' })}
            title="閉じる"
            aria-label="エラー通知を閉じる"
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-rose-300 transition hover:bg-rose-900/80 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Role Focus Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-800/80 bg-slate-950/90 px-2.5 py-1.5 lg:px-4">
        <span className="mr-0.5 shrink-0 text-[11px] font-semibold text-slate-400 lg:mr-1">
          ロール強調:
        </span>
        <button
          onClick={() => setFocusActorId(null)}
          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold transition lg:py-0.5 ${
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
              className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-bold transition lg:py-0.5 ${
                isFocused ? 'text-white shadow' : 'text-slate-200 hover:brightness-125'
              }`}
            >
              {showJobNames && actor.job ? `${actor.name} (${actor.job})` : actor.name}
            </button>
          );
        })}
      </div>

      {/* Main Workspace: vertical stack on mobile (< lg), horizontal split on PC (lg+) */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Top (mobile) / Left (desktop): Arena Viewport + Timeline */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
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
                placementTool={placementTool}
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
                onPlaceAnnotation={handlePlaceAnnotation}
                onMoveActor={handleMoveActor}
                onRotateActor={handleRotateActor}
                onMoveMarker={handleMoveMarker}
                onUpdateMechanic={handleUpdateMechanic}
                onUpdateMechanics={handleUpdateMechanics}
                onUpdateAnnotation={handleUpdateAnnotation}
                onDragEnd={handleDragEnd}
              />
            </div>

            {/* Boss Cast Bar Overlay */}
            <CastBarOverlay frame={frame} hasLeftToolbar={mode === 'edit'} />

            {/* Edit mode badge & Floating Shape/Text Placement Toolbar */}
            {mode === 'edit' && (
              <>
                <div className="pointer-events-none absolute top-3 left-3 z-10 hidden rounded-md border border-sky-400/40 bg-sky-950/85 px-2.5 py-1 text-[11px] font-semibold text-sky-200 backdrop-blur-sm lg:block">
                  {placementTool
                    ? `配置モード: キャンバス上の任意の位置をクリックして${
                        placementTool.kind === 'text' ? 'テキスト' : 'シェイプ'
                      }を配置（Escで解除）`
                    : '編集モード: クリック選択（Ctrl+クリックでギミック複数選択 / Deleteで削除 / ドラッグで移動）'}
                </div>

                {placementTool && (
                  <div className="absolute top-2 left-12 z-10 flex items-center gap-1.5 rounded-md border border-sky-400/40 bg-sky-950/90 px-2 py-1 text-[11px] font-semibold text-sky-200 backdrop-blur-sm lg:hidden">
                    <span>タップで配置</span>
                    <button
                      type="button"
                      onClick={() => setPlacementTool(null)}
                      className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-white"
                    >
                      解除
                    </button>
                  </div>
                )}

                <div className="absolute top-2 left-2 z-10 flex max-h-[calc(100%-1rem)] flex-col gap-1 overflow-y-auto rounded-lg border border-slate-700/80 bg-slate-950/90 p-1 shadow-lg backdrop-blur-sm lg:top-12 lg:left-3 lg:max-h-none lg:overflow-visible">
                  <button
                    type="button"
                    onClick={() => setPlacementTool(null)}
                    title="選択・移動ツール (Esc)"
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition ${
                      placementTool === null
                        ? 'bg-sky-500 text-slate-950 shadow'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <MousePointer2 className="h-3.5 w-3.5" />
                  </button>
                  <div className="my-0.5 h-px shrink-0 bg-slate-800" />
                  {(
                    [
                      { shape: 'circle', label: '円 (○) を配置', icon: Circle },
                      { shape: 'triangle', label: '三角 (△) を配置', icon: Triangle },
                      { shape: 'square', label: '四角 (□) を配置', icon: Square },
                      { shape: 'arrow', label: '矢印 (→) を配置', icon: ArrowUp },
                      { shape: 'line', label: '直線 (／) を配置', icon: Minus },
                      { shape: 'diamond', label: 'ひし形 (◇) を配置', icon: Diamond },
                      { shape: 'cross', label: 'バツ (✕) を配置', icon: X },
                    ] as const
                  ).map(({ shape, label, icon: Icon }) => {
                    const active = placementTool?.kind === 'shape' && placementTool.shape === shape;
                    return (
                      <button
                        key={shape}
                        type="button"
                        onClick={() =>
                          setPlacementTool(active ? null : { kind: 'shape', shape })
                        }
                        title={label}
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition ${
                          active
                            ? 'bg-amber-400 text-slate-950 shadow'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                        }`}
                      >
                        <Icon className={`h-3.5 w-3.5 ${shape === 'arrow' ? 'rotate-45' : ''}`} />
                      </button>
                    );
                  })}
                  <div className="my-0.5 h-px shrink-0 bg-slate-800" />
                  <button
                    type="button"
                    onClick={() =>
                      setPlacementTool(placementTool?.kind === 'text' ? null : { kind: 'text' })
                    }
                    title="テキストを配置"
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition ${
                      placementTool?.kind === 'text'
                        ? 'bg-amber-400 text-slate-950 shadow'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <Type className="h-3.5 w-3.5" />
                  </button>
                </div>
              </>
            )}

            {/* Zoom, Pan & 360° Rotation Controls Overlay */}
            <div className="absolute top-2 right-2 z-10 flex origin-top-right scale-90 flex-col items-end gap-1.5 lg:top-3 lg:right-3 lg:scale-100">
              <div
                className="flex items-center gap-0.5 rounded-lg border border-slate-700/80 bg-slate-950/85 p-1 shadow-lg backdrop-blur-sm"
                title="ホイールまたはピンチ操作で拡大縮小 / ドラッグで画面移動"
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
                  title="クリックで表示位置・倍率・回転をリセット"
                  className={`min-w-[3.2rem] rounded px-1.5 py-0.5 font-mono text-[11px] font-bold transition ${
                    isViewportModified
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
                {isViewportModified && (
                  <button
                    type="button"
                    onClick={handleResetViewport}
                    title="表示位置・倍率・回転をリセット"
                    className="ml-0.5 flex h-6 w-6 items-center justify-center rounded border-l border-slate-800 pl-0.5 text-amber-300 transition hover:bg-slate-800 hover:text-amber-200"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <RotationControl
                rotation={viewport.rotation}
                onChange={(nextRotation) =>
                  setViewport((prev) => ({ ...prev, rotation: nextRotation }))
                }
              />
            </div>

            {/* Bottom step subtitle overlay: always shown on PC; on mobile shown when bottom panel is collapsed */}
            {frame.currentStep && (
              <div
                className={`pointer-events-none absolute right-2 bottom-2 left-2 justify-center lg:right-4 lg:left-4 ${
                  mobilePanelCollapsed ? 'flex' : 'hidden lg:flex'
                }`}
              >
                <div className="max-w-2xl rounded-lg border border-slate-700/70 bg-slate-950/85 px-3 py-1 text-center shadow-lg backdrop-blur-sm lg:px-4 lg:py-1.5">
                  <span className="mr-2 text-[11px] font-bold text-amber-300 lg:text-xs">
                    {frame.currentStep.title}
                  </span>
                  {focusActorId && frame.currentStep.roleNotes?.[focusActorId] ? (
                    <span className="text-[11px] text-amber-100 lg:text-xs">
                      [{focusActorId}] {frame.currentStep.roleNotes[focusActorId]}
                    </span>
                  ) : (
                    frame.currentStep.description && (
                      <span className="text-[11px] text-slate-300 lg:text-xs">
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

        {/* Bottom (mobile) / Right (desktop) Sidebar: View narration OR Edit inspector */}
        {mode === 'view' ? (
          <ViewSidebar
            plan={plan}
            frame={frame}
            focusActorId={focusActorId}
            onFocusActor={setFocusActorId}
            onSelectStep={handleSelectStep}
            mobileCollapsed={mobilePanelCollapsed}
            onToggleMobileCollapsed={() => setMobilePanelCollapsed((v) => !v)}
          />
        ) : (
          <EditSidebar
            plan={plan}
            currentTime={currentTime}
            activeStep={activeStep}
            selection={selection}
            placementTool={placementTool}
            onSelect={setSelection}
            onChangePlacementTool={setPlacementTool}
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
            mobileCollapsed={mobilePanelCollapsed}
            onToggleMobileCollapsed={() => setMobilePanelCollapsed((v) => !v)}
          />
        )}
      </div>

      {/* AI Generate Modal */}
      {isAiModalOpen && (
        <AiGenerateModal
          currentPlan={plan}
          onApply={handleApplyAiPlan}
          onClose={() => setIsAiModalOpen(false)}
        />
      )}

      {/* Video Export Modal */}
      {isExportingVideo && (
        <VideoExportModal
          plan={plan}
          focusActorId={focusActorId}
          showJobNames={showJobNames}
          showTrajectories={showTrajectories}
          playbackRate={playbackRate}
          rotation={viewport.rotation}
          onComplete={(filename) => {
            setIsExportingVideo(false);
            showToast(`動画「${filename}」を書き出しました`);
          }}
          onCancel={() => {
            setIsExportingVideo(false);
            showToast('動画書き出しをキャンセルしました');
          }}
          onError={(msg) => {
            setIsExportingVideo(false);
            showToast(`書き出しエラー: ${msg}`);
          }}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="pointer-events-none fixed right-3 bottom-4 left-3 z-50 rounded-lg border border-amber-400/50 bg-slate-900 px-4 py-2 text-center text-xs font-semibold text-amber-200 shadow-xl sm:right-6 sm:bottom-6 sm:left-auto sm:text-left">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
