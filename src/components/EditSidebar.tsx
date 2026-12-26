import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Code2,
  Copy,
  Crown,
  Download,
  Image,
  Layers,
  Map,
  Plus,
  Scissors,
  Shapes,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Users,
} from 'lucide-react';
import { getSortedSteps } from '../engine/interpolate';
import { validateStrategyJson } from '../engine/validation';
import {
  ActorDefinition,
  ActorRole,
  AnnotationShapeKind,
  ArenaPattern,
  CanvasAnnotation,
  EasingType,
  FieldMarker,
  getActorColor,
  MechanicEvent,
  MechanicType,
  StrategyPlan,
  TimelineStep,
} from '../types/strategy';
import {
  ANNOTATION_COLOR_PRESETS,
  ANNOTATION_FONT_OPTIONS,
  ANNOTATION_SHAPE_OPTIONS,
  createDefaultShapeAnnotation,
  createDefaultTextAnnotation,
  PlacementTool,
} from '../utils/annotations';
import { polarToCartesian } from '../utils/svgGeometry';
import { SelectionTarget } from './ArenaCanvas';

type EditTab = 'step' | 'actors' | 'mechanics' | 'annotations' | 'arena' | 'json';

interface EditSidebarProps {
  plan: StrategyPlan;
  currentTime: number;
  activeStep: TimelineStep | null;
  selection: SelectionTarget;
  placementTool: PlacementTool;
  onSelect: (target: SelectionTarget) => void;
  onChangePlacementTool: (tool: PlacementTool) => void;
  onSeek: (time: number) => void;
  onUpdatePlan: (next: StrategyPlan) => void;
  onExportJson: () => void;
  onImportFile: (file: File) => void;
  onCopyMechanic: () => void;
  onCutMechanic: () => void;
  onPasteMechanic: () => void;
  onDeleteSelectedMechanics: () => void;
  canPasteMechanic: boolean;
  mobileCollapsed?: boolean;
  onToggleMobileCollapsed?: () => void;
}

const FIELD_MARKER_PRESETS: Array<{
  id: string;
  label: string;
  shape: 'circle' | 'square';
  color: string;
  angleDeg: number; // Clockwise from North: A(0), 1(45), B(90), 2(135), C(180), 3(225), D(270), 4(315)
}> = [
  { id: 'm-A', label: 'A', shape: 'circle', color: '#ef4444', angleDeg: 0 },
  { id: 'm-B', label: 'B', shape: 'circle', color: '#eab308', angleDeg: 90 },
  { id: 'm-C', label: 'C', shape: 'circle', color: '#3b82f6', angleDeg: 180 },
  { id: 'm-D', label: 'D', shape: 'circle', color: '#a855f7', angleDeg: 270 },
  { id: 'm-1', label: '1', shape: 'square', color: '#ef4444', angleDeg: 45 },
  { id: 'm-2', label: '2', shape: 'square', color: '#eab308', angleDeg: 135 },
  { id: 'm-3', label: '3', shape: 'square', color: '#3b82f6', angleDeg: 225 },
  { id: 'm-4', label: '4', shape: 'square', color: '#a855f7', angleDeg: 315 },
];

const CLOCKWISE_MARKER_ORDER = ['A', '1', 'B', '2', 'C', '3', 'D', '4'] as const;
const CLOCKWISE_PLAYER_ORDER = ['MT', 'D4', 'H2', 'D2', 'ST', 'D1', 'H1', 'D3'] as const;
const BOSS_COLOR_PALETTE = ['#c084fc', '#f43f5e', '#f59e0b', '#38bdf8', '#10b981', '#ec4899'] as const;

function createNewPlayerActor(existingActors: ActorDefinition[], role: ActorRole): ActorDefinition {
  const existingIds = new Set(existingActors.map((a) => a.id));
  let id = '';

  if (role === 'tank') {
    if (!existingIds.has('MT')) id = 'MT';
    else if (!existingIds.has('ST')) id = 'ST';
    else {
      let n = 3;
      while (existingIds.has(`T${n}`)) n += 1;
      id = `T${n}`;
    }
  } else if (role === 'healer') {
    let n = 1;
    while (existingIds.has(`H${n}`)) n += 1;
    id = `H${n}`;
  } else {
    let n = 1;
    while (existingIds.has(`D${n}`)) n += 1;
    id = `D${n}`;
  }

  const defaultJob = role === 'tank' ? 'PLD' : role === 'healer' ? 'WHM' : 'SAM';
  return {
    id,
    name: id,
    kind: 'player',
    role,
    job: defaultJob,
    radius: 1.05,
  };
}

function createNewBossActor(existingActors: ActorDefinition[]): ActorDefinition {
  const existingIds = new Set(existingActors.map((a) => a.id));
  const bossCount = existingActors.filter((a) => a.kind === 'boss').length;
  let id = 'BOSS';
  let name = 'ボス';
  if (existingIds.has(id)) {
    let n = 2;
    while (existingIds.has(`BOSS${n}`)) n += 1;
    id = `BOSS${n}`;
    name = `ボス${n}`;
  }
  return {
    id,
    name,
    kind: 'boss',
    color: BOSS_COLOR_PALETTE[bossCount % BOSS_COLOR_PALETTE.length],
    radius: 4.0,
  };
}

const MECHANIC_COLOR_PRESETS: Array<{ label: string; color: string }> = [
  { label: 'オレンジ (標準)', color: '#f97316' },
  { label: '赤', color: '#ef4444' },
  { label: '黄', color: '#facc15' },
  { label: '緑', color: '#22c55e' },
  { label: '水色', color: '#38bdf8' },
  { label: '青', color: '#3b82f6' },
  { label: '紫', color: '#a855f7' },
  { label: 'ピンク', color: '#ec4899' },
  { label: '白', color: '#f8fafc' },
];

function getMechanicDefaultColor(type: MechanicType): string {
  switch (type) {
    case 'stack':
      return '#facc15';
    case 'tower':
      return '#f59e0b';
    case 'tether':
      return '#c084fc';
    case 'knockback':
      return '#38bdf8';
    case 'cast':
      return '#f59e0b';
    case 'debuff':
      return '#f97316';
    case 'head_marker':
      return '#38bdf8';
    default:
      return '#f97316';
  }
}

function getMechanicDisplayColor(m: MechanicEvent): string {
  if (m.type === 'debuff') return m.iconColor ?? m.color ?? getMechanicDefaultColor(m.type);
  if (m.type === 'head_marker') return m.markerColor ?? m.color ?? getMechanicDefaultColor(m.type);
  return m.color ?? getMechanicDefaultColor(m.type);
}

function buildMechanicColorPatch(
  m: MechanicEvent,
  color: string | undefined
): Partial<MechanicEvent> {
  if (m.type === 'debuff') {
    return { color, iconColor: color } as Partial<MechanicEvent>;
  }
  if (m.type === 'head_marker') {
    return { color, markerColor: color } as Partial<MechanicEvent>;
  }
  return { color };
}

const MECHANIC_PRESETS: Array<{ type: MechanicType; label: string }> = [
  { type: 'aoe_circle', label: '円形AoE' },
  { type: 'aoe_donut', label: 'ドーナツ' },
  { type: 'aoe_cone', label: '扇形AoE' },
  { type: 'aoe_line', label: '直線AoE' },
  { type: 'aoe_cross', label: '十字/X字' },
  { type: 'stack', label: '頭割り' },
  { type: 'tower', label: '塔' },
  { type: 'tether', label: '線(テザー)' },
  { type: 'knockback', label: 'ノックバック' },
  { type: 'cast', label: 'ボス詠唱' },
  { type: 'debuff', label: 'デバフ' },
  { type: 'head_marker', label: '頭上マーカー' },
];

function createDefaultMechanic(
  type: MechanicType,
  currentTime: number,
  selectedPlayerId?: string,
  defaultBossId = 'BOSS'
): MechanicEvent {
  const id = `${type}-${Date.now().toString(36)}`;
  const startTime = Math.round(currentTime * 10) / 10;
  const resolveTime = Math.round((startTime + 3) * 10) / 10;
  const endTime = Math.round((startTime + 3.6) * 10) / 10;

  switch (type) {
    case 'aoe_circle':
      return { id, type, label: '円形AoE', x: 0, y: 0, radius: 6, startTime, resolveTime, endTime };
    case 'aoe_donut':
      return {
        id,
        type,
        label: 'ドーナツAoE',
        x: 0,
        y: 0,
        innerRadius: 6,
        outerRadius: 18,
        startTime,
        resolveTime,
        endTime,
      };
    case 'aoe_cone':
      return {
        id,
        type,
        label: '扇形AoE',
        x: 0,
        y: 0,
        angle: 0,
        spreadAngle: 90,
        radius: 20,
        startTime,
        resolveTime,
        endTime,
      };
    case 'aoe_line':
      return {
        id,
        type,
        label: '直線AoE',
        x: 0,
        y: 0,
        angle: 0,
        width: 5,
        length: 22,
        startTime,
        resolveTime,
        endTime,
      };
    case 'aoe_cross':
      return {
        id,
        type,
        label: '十字AoE',
        x: 0,
        y: 0,
        angle: 0,
        width: 5,
        length: 40,
        startTime,
        resolveTime,
        endTime,
      };
    case 'stack':
      return {
        id,
        type,
        label: '頭割り',
        targetActorId: selectedPlayerId ?? 'H1',
        radius: 5.5,
        startTime,
        resolveTime,
        endTime,
      };
    case 'tower':
      return {
        id,
        type,
        label: '塔',
        x: 0,
        y: -10,
        radius: 3,
        requiredCount: 1,
        startTime,
        resolveTime,
        endTime,
      };
    case 'tether':
      return {
        id,
        type,
        label: '線',
        fromActorId: defaultBossId,
        toActorId: selectedPlayerId ?? 'MT',
        style: 'stretch',
        safeDistance: 13,
        startTime,
        resolveTime,
        endTime,
      };
    case 'knockback':
      return {
        id,
        type,
        label: 'ノックバック',
        x: 0,
        y: 0,
        direction: 'radial',
        distance: 10,
        startTime,
        resolveTime,
        endTime,
      };
    case 'cast':
      return {
        id,
        type,
        actorId: defaultBossId,
        castName: '新しい詠唱',
        startTime,
        endTime: resolveTime,
      };
    case 'debuff':
      return {
        id,
        type,
        actorId: selectedPlayerId ?? 'MT',
        name: 'デバフ',
        shortLabel: '炎',
        iconColor: '#f97316',
        startTime,
        endTime: Math.round((startTime + 8) * 10) / 10,
      };
    case 'head_marker':
      return {
        id,
        type,
        actorId: selectedPlayerId ?? 'D1',
        markerText: '1',
        markerColor: '#38bdf8',
        startTime,
        endTime: Math.round((startTime + 6) * 10) / 10,
      };
  }
}

interface NumberSliderInputProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  sliderStep?: number;
  inputMin?: number;
  inputMax?: number;
  labelClassName?: string;
  onChange: (value: number) => void;
}

const NumberSliderInput: React.FC<NumberSliderInputProps> = ({
  label,
  value,
  min,
  max,
  step,
  sliderStep,
  inputMin,
  inputMax,
  labelClassName = 'text-[10px] text-slate-400',
  onChange,
}) => {
  const safeVal = Number.isFinite(value) ? value : min;
  const sliderMin = Math.min(min, safeVal);
  const sliderMax = Math.max(max, safeVal);

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label className={`truncate ${labelClassName}`}>{label}</label>
        <input
          type="number"
          step={step}
          min={inputMin}
          max={inputMax}
          value={safeVal}
          onChange={(e) => {
            const parsed = parseFloat(e.target.value);
            if (!Number.isFinite(parsed)) return;
            onChange(parsed);
          }}
          className="w-16 shrink-0 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-right font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
        />
      </div>
      <input
        type="range"
        min={sliderMin}
        max={sliderMax}
        step={sliderStep ?? step}
        value={safeVal}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer accent-amber-400"
      />
    </div>
  );
};

export const EditSidebar: React.FC<EditSidebarProps> = ({
  plan,
  currentTime,
  activeStep,
  selection,
  placementTool,
  onSelect,
  onChangePlacementTool,
  onSeek,
  onUpdatePlan,
  onExportJson,
  onImportFile,
  onCopyMechanic,
  onCutMechanic,
  onPasteMechanic,
  onDeleteSelectedMechanics,
  canPasteMechanic,
  mobileCollapsed = false,
  onToggleMobileCollapsed,
}) => {
  const [tab, setTab] = useState<EditTab>('step');
  const [newMechanicColor, setNewMechanicColor] = useState<string | null>(null);
  const [jsonText, setJsonText] = useState(() => JSON.stringify(plan, null, 2));
  const [jsonErrors, setJsonErrors] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  // Sync JSON text when plan changes from GUI (unless user is actively editing invalid text on json tab)
  useEffect(() => {
    setJsonText(JSON.stringify(plan, null, 2));
    setJsonErrors([]);
  }, [plan]);

  // Auto-switch to mechanics/annotations/arena tab when user clicks an item on canvas
  useEffect(() => {
    if (selection?.kind === 'mechanic') {
      setTab('mechanics');
    } else if (selection?.kind === 'annotation') {
      setTab('annotations');
    } else if (selection?.kind === 'marker') {
      setTab('arena');
    }
  }, [selection]);

  const sortedSteps = getSortedSteps(plan.steps);
  const annotations = plan.annotations ?? [];
  const selectedAnnotation =
    selection?.kind === 'annotation'
      ? annotations.find((a) => a.id === selection.id) ?? null
      : null;
  const selectedMechanicIds = selection?.kind === 'mechanic' ? selection.ids : [];
  const selectedMechanics =
    selectedMechanicIds.length > 0
      ? plan.mechanics.filter((m) => selectedMechanicIds.includes(m.id))
      : [];
  const selectedMechanic = selectedMechanics.length === 1 ? selectedMechanics[0] : null;
  const selectedActorDef =
    selection?.kind === 'actor'
      ? plan.actors.find((a) => a.id === selection.id) ?? null
      : null;
  const selectedPlayerDef = selectedActorDef?.kind === 'player' ? selectedActorDef : null;
  const defaultBossId = plan.actors.find((a) => a.kind === 'boss')?.id ?? 'BOSS';
  const bossActors = plan.actors.filter((a) => a.kind === 'boss');
  const playerActors = plan.actors.filter((a) => a.kind === 'player');

  const handleAddActor = (actor: ActorDefinition) => {
    const existingSameKindCount = plan.actors.filter((a) => a.kind === actor.kind).length;
    let initX = 0;
    let initY = 0;
    if (actor.kind === 'boss') {
      if (existingSameKindCount > 0) {
        const ring = Math.floor((existingSameKindCount - 1) / 8) + 1;
        const dist = Math.min(plan.arena.radius * 0.8, Math.min(plan.arena.radius * 0.35, 7) * ring);
        const pt = polarToCartesian(0, 0, dist, ((existingSameKindCount - 1) * 45) % 360);
        initX = Math.round(pt.x * 10) / 10;
        initY = Math.round(pt.y * 10) / 10;
      }
    } else {
      const ring = Math.floor(existingSameKindCount / 8) + 1;
      const dist = Math.min(plan.arena.radius * 0.85, Math.min(plan.arena.radius * 0.35, 7) + (ring - 1) * 3);
      const pt = polarToCartesian(0, 0, dist, (existingSameKindCount * 45) % 360);
      initX = Math.round(pt.x * 10) / 10;
      initY = Math.round(pt.y * 10) / 10;
    }

    const initialPose =
      actor.kind === 'boss'
        ? { x: initX, y: initY, facing: 0 }
        : { x: initX, y: initY };

    onUpdatePlan({
      ...plan,
      actors: [...plan.actors, actor],
      steps: plan.steps.map((s) => ({
        ...s,
        actors: {
          ...s.actors,
          [actor.id]: { ...initialPose },
        },
      })),
    });
    onSelect({ kind: 'actor', id: actor.id });
  };

  const handleUpdateActor = (actorId: string, patch: Partial<ActorDefinition>) => {
    onUpdatePlan({
      ...plan,
      actors: plan.actors.map((a) => (a.id === actorId ? { ...a, ...patch } : a)),
    });
  };

  const handleDeleteActor = (actorId: string) => {
    onUpdatePlan({
      ...plan,
      actors: plan.actors.filter((a) => a.id !== actorId),
      steps: plan.steps.map((s) => {
        const nextActors = { ...s.actors };
        delete nextActors[actorId];
        let nextRoleNotes = s.roleNotes;
        if (s.roleNotes && actorId in s.roleNotes) {
          nextRoleNotes = { ...s.roleNotes };
          delete nextRoleNotes[actorId];
        }
        return {
          ...s,
          actors: nextActors,
          roleNotes: nextRoleNotes,
        };
      }),
    });
    if (selection?.kind === 'actor' && selection.id === actorId) {
      onSelect(null);
    }
  };

  const updateStep = (stepId: string, updater: (s: TimelineStep) => TimelineStep) => {
    onUpdatePlan({
      ...plan,
      steps: plan.steps.map((s) => (s.id === stepId ? updater(s) : s)),
    });
  };

  const updateMechanic = (mechId: string, patch: Partial<MechanicEvent>) => {
    onUpdatePlan({
      ...plan,
      mechanics: plan.mechanics.map((m) =>
        m.id === mechId ? ({ ...m, ...patch } as MechanicEvent) : m
      ),
    });
  };

  const deleteMechanic = (mechId: string) => {
    onUpdatePlan({
      ...plan,
      mechanics: plan.mechanics.filter((m) => m.id !== mechId),
    });
    if (selection?.kind === 'mechanic' && selection.ids.includes(mechId)) {
      const remaining = selection.ids.filter((id) => id !== mechId);
      onSelect(remaining.length > 0 ? { kind: 'mechanic', ids: remaining } : null);
    }
  };

  const updateAnnotation = (annId: string, patch: Partial<CanvasAnnotation>) => {
    onUpdatePlan({
      ...plan,
      annotations: annotations.map((a) =>
        a.id === annId ? ({ ...a, ...patch } as CanvasAnnotation) : a
      ),
    });
  };

  const deleteAnnotation = (annId: string) => {
    onUpdatePlan({
      ...plan,
      annotations: annotations.filter((a) => a.id !== annId),
    });
    if (selection?.kind === 'annotation' && selection.id === annId) {
      onSelect(null);
    }
  };

  const duplicateAnnotation = (ann: CanvasAnnotation) => {
    const limit = plan.arena.radius + plan.arena.radius * 0.42 - 1;
    const clampCoord = (v: number) =>
      Math.max(-limit, Math.min(limit, Math.round(v * 10) / 10));
    const dup: CanvasAnnotation = {
      ...(JSON.parse(JSON.stringify(ann)) as CanvasAnnotation),
      id: `${ann.kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      x: clampCoord(ann.x + 1.5),
      y: clampCoord(ann.y + 1.5),
    };
    onUpdatePlan({
      ...plan,
      annotations: [...annotations, dup],
    });
    onSelect({ kind: 'annotation', id: dup.id });
  };

  const handleApplyJson = () => {
    const res = validateStrategyJson(jsonText);
    if (!res.valid || !res.plan) {
      setJsonErrors(res.errors);
      return;
    }
    setJsonErrors([]);
    onUpdatePlan(res.plan);
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(plan, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleBgImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdatePlan({
          ...plan,
          arena: { ...plan.arena, backgroundImage: reader.result },
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const actorOptions = plan.actors.map((a) => ({ id: a.id, label: `${a.name} (${a.id})` }));

  return (
    <aside
      className={`flex w-full shrink-0 flex-col border-t border-slate-800 bg-slate-900/95 lg:h-full lg:max-h-none lg:min-h-0 lg:w-80 lg:border-t-0 lg:border-l lg:bg-slate-900/90 xl:w-96 ${
        mobileCollapsed ? 'h-auto' : 'h-[40dvh] max-h-[380px] min-h-[200px]'
      }`}
    >
      {/* Mobile-only Edit Panel Collapse Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/80 px-2.5 py-1.5 lg:hidden">
        <div className="flex items-center gap-1.5 text-xs font-bold text-sky-300">
          <span>編集パネル</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
            PC推奨
          </span>
        </div>
        {onToggleMobileCollapsed && (
          <button
            type="button"
            onClick={onToggleMobileCollapsed}
            aria-label={mobileCollapsed ? '編集パネルを開く' : '編集パネルを折りたたむ'}
            className="flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            {mobileCollapsed ? (
              <>
                <ChevronUp className="h-3.5 w-3.5 text-sky-300" />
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

      {/* Tabs */}
      <div
        className={`${
          mobileCollapsed ? 'hidden lg:grid' : 'grid'
        } shrink-0 grid-cols-6 border-b border-slate-800 bg-slate-950/70 p-1`}
      >
        {(
          [
            { id: 'step', label: 'ステップ', icon: Layers },
            { id: 'actors', label: 'キャラ', icon: Users },
            { id: 'mechanics', label: 'ギミック', icon: Sparkles },
            { id: 'annotations', label: '図形', icon: Shapes },
            { id: 'arena', label: '場設定', icon: Map },
            { id: 'json', label: 'JSON', icon: Code2 },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-semibold transition ${
              tab === id
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Tab Body */}
      <div
        className={`${
          mobileCollapsed ? 'hidden lg:block' : 'block'
        } min-h-0 flex-1 overflow-y-auto p-3.5 text-xs`}
      >
        {/* === STEP TAB === */}
        {tab === 'step' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-2.5 text-[11px] text-sky-200">
              キャンバス上のキャラ・ボス・マーカーをドラッグすると、現在選択中のステップに座標が記録されます。
            </div>

            {activeStep && (
              <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-300">編集中のステップ</span>
                  <span className="font-mono text-[11px] text-slate-400">{activeStep.id}</span>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">ステップ名</label>
                  <input
                    type="text"
                    value={activeStep.title}
                    onChange={(e) =>
                      updateStep(activeStep.id, (s) => ({ ...s, title: e.target.value }))
                    }
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>

                <NumberSliderInput
                  label="時刻 (秒)"
                  labelClassName="text-[11px] text-slate-400"
                  value={activeStep.time}
                  min={0}
                  max={plan.duration}
                  step={0.1}
                  inputMin={0}
                  inputMax={plan.duration}
                  onChange={(raw) => {
                    const v = Math.max(0, Math.round(raw * 10) / 10);
                    updateStep(activeStep.id, (s) => ({ ...s, time: v }));
                    onSeek(v);
                  }}
                />

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">補間イージング</label>
                  <select
                    value={activeStep.easing ?? 'easeInOut'}
                    onChange={(e) =>
                      updateStep(activeStep.id, (s) => ({
                        ...s,
                        easing: e.target.value as EasingType,
                      }))
                    }
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none"
                  >
                    <option value="easeInOut">Ease In-Out</option>
                    <option value="easeOut">Ease Out (KB)</option>
                    <option value="linear">Linear (等速)</option>
                    <option value="none">None (補間なし / 区切り)</option>
                  </select>
                  {activeStep.easing === 'none' && (
                    <p className="mt-1 text-[10px] leading-relaxed text-cyan-300/90">
                      直前ステップから補間せず瞬間切替し、軌跡表示もこのステップから新しい区間になります。
                    </p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">全体解説テロップ</label>
                  <textarea
                    rows={3}
                    value={activeStep.description ?? ''}
                    onChange={(e) =>
                      updateStep(activeStep.id, (s) => ({ ...s, description: e.target.value }))
                    }
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>

                {/* Selected actor fine tuning */}
                {selectedActorDef && activeStep.actors[selectedActorDef.id] && (
                  <div className="border-t border-slate-800 pt-2.5">
                    <div className="mb-2 font-bold text-sky-300">
                      選択中アクター: {selectedActorDef.name} ({selectedActorDef.id})
                    </div>
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2.5">
                        <NumberSliderInput
                          label="X (m)"
                          value={activeStep.actors[selectedActorDef.id].x}
                          min={-plan.arena.radius}
                          max={plan.arena.radius}
                          step={0.5}
                          onChange={(x) => {
                            updateStep(activeStep.id, (s) => ({
                              ...s,
                              actors: {
                                ...s.actors,
                                [selectedActorDef.id]: {
                                  ...s.actors[selectedActorDef.id],
                                  x,
                                },
                              },
                            }));
                          }}
                        />
                        <NumberSliderInput
                          label="Y (m)"
                          value={activeStep.actors[selectedActorDef.id].y}
                          min={-plan.arena.radius}
                          max={plan.arena.radius}
                          step={0.5}
                          onChange={(y) => {
                            updateStep(activeStep.id, (s) => ({
                              ...s,
                              actors: {
                                ...s.actors,
                                [selectedActorDef.id]: {
                                  ...s.actors[selectedActorDef.id],
                                  y,
                                },
                              },
                            }));
                          }}
                        />
                      </div>
                      {selectedActorDef.kind === 'boss' && (
                        <NumberSliderInput
                          label="向き (°)"
                          value={activeStep.actors[selectedActorDef.id].facing ?? 0}
                          min={0}
                          max={355}
                          step={5}
                          onChange={(raw) => {
                            const facing = ((raw % 360) + 360) % 360;
                            updateStep(activeStep.id, (s) => ({
                              ...s,
                              actors: {
                                ...s.actors,
                                [selectedActorDef.id]: {
                                  ...s.actors[selectedActorDef.id],
                                  facing,
                                },
                              },
                            }));
                          }}
                        />
                      )}
                    </div>

                    {selectedActorDef.kind === 'player' && (
                      <div className="mt-2">
                        <label className="mb-1 block text-[10px] text-slate-400">
                          このステップの {selectedActorDef.name} 専用メモ
                        </label>
                        <input
                          type="text"
                          value={activeStep.roleNotes?.[selectedActorDef.id] ?? ''}
                          onChange={(e) =>
                            updateStep(activeStep.id, (s) => ({
                              ...s,
                              roleNotes: {
                                ...(s.roleNotes ?? {}),
                                [selectedActorDef.id]: e.target.value,
                              },
                            }))
                          }
                          placeholder="例：北西の塔を踏む"
                          className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Quick step switcher */}
            <div>
              <div className="mb-1.5 text-[11px] font-bold text-slate-400">ステップ一覧</div>
              <div className="space-y-1">
                {sortedSteps.map((s, idx) => {
                  const isCut = idx > 0 && s.easing === 'none';
                  return (
                    <button
                      key={s.id}
                      onClick={() => onSeek(s.time)}
                      className={`flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left transition ${
                        activeStep?.id === s.id
                          ? 'border-amber-500/60 bg-amber-500/15 text-white'
                          : isCut
                            ? 'border-cyan-500/35 bg-cyan-950/30 text-slate-200 hover:bg-cyan-950/50'
                            : 'border-slate-800 bg-slate-950/50 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 truncate">
                        <span className="font-mono text-amber-400">#{idx + 1}</span>
                        {isCut && (
                          <span className="shrink-0 rounded border border-cyan-500/40 bg-cyan-500/15 px-1 py-0 text-[9px] font-bold text-cyan-300">
                            区切り
                          </span>
                        )}
                        <span className="truncate">{s.title}</span>
                      </span>
                      <span className="ml-2 shrink-0 font-mono text-[11px] text-slate-400">
                        {s.time.toFixed(1)}s
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* === ACTORS TAB === */}
        {tab === 'actors' && (
          <div className="space-y-4">
            {/* Add buttons */}
            <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="font-bold text-amber-300">キャラクター追加（上限なし）</div>
              <button
                onClick={() => handleAddActor(createNewBossActor(plan.actors))}
                className="flex w-full items-center justify-center gap-1.5 rounded border border-purple-500/40 bg-purple-500/15 px-2.5 py-1.5 text-xs font-semibold text-purple-200 transition hover:bg-purple-500/25"
              >
                <Crown className="h-3.5 w-3.5 shrink-0" />
                BOSSを追加
              </button>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  onClick={() => handleAddActor(createNewPlayerActor(plan.actors, 'tank'))}
                  className="flex items-center justify-center gap-1 rounded border border-blue-500/40 bg-blue-500/15 px-2 py-1.5 text-[11px] font-semibold text-blue-200 transition hover:bg-blue-500/25"
                >
                  <Plus className="h-3 w-3 shrink-0" />
                  タンク
                </button>
                <button
                  onClick={() => handleAddActor(createNewPlayerActor(plan.actors, 'healer'))}
                  className="flex items-center justify-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-1.5 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
                >
                  <Plus className="h-3 w-3 shrink-0" />
                  ヒラ
                </button>
                <button
                  onClick={() => handleAddActor(createNewPlayerActor(plan.actors, 'dps'))}
                  className="flex items-center justify-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1.5 text-[11px] font-semibold text-rose-200 transition hover:bg-rose-500/25"
                >
                  <Plus className="h-3 w-3 shrink-0" />
                  DPS
                </button>
              </div>
            </div>

            {/* Selected actor inspector */}
            {selectedActorDef && (
              <div className="space-y-2.5 rounded-lg border border-sky-500/40 bg-slate-950/80 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-bold text-sky-300">
                    編集中: {selectedActorDef.name} ({selectedActorDef.id})
                  </span>
                  <button
                    onClick={() => handleDeleteActor(selectedActorDef.id)}
                    title="このキャラクターを削除"
                    className="rounded p-1 text-rose-400 hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div>
                  <label className="mb-0.5 block text-[10px] text-slate-400">表示名</label>
                  <input
                    type="text"
                    value={selectedActorDef.name}
                    onChange={(e) =>
                      handleUpdateActor(selectedActorDef.id, { name: e.target.value })
                    }
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                  />
                </div>

                {selectedActorDef.kind === 'player' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-0.5 block text-[10px] text-slate-400">ロール</label>
                      <select
                        value={selectedActorDef.role ?? 'dps'}
                        onChange={(e) =>
                          handleUpdateActor(selectedActorDef.id, {
                            role: e.target.value as ActorRole,
                          })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-white"
                      >
                        <option value="tank">タンク</option>
                        <option value="healer">ヒーラー</option>
                        <option value="dps">DPS</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[10px] text-slate-400">ジョブ略称</label>
                      <input
                        type="text"
                        value={selectedActorDef.job ?? ''}
                        onChange={(e) =>
                          handleUpdateActor(selectedActorDef.id, {
                            job: e.target.value || undefined,
                          })
                        }
                        placeholder="例: PLD, WHM"
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  <NumberSliderInput
                    label="サイズ半径 (m)"
                    value={
                      selectedActorDef.radius ?? (selectedActorDef.kind === 'boss' ? 4.0 : 1.05)
                    }
                    min={0.5}
                    max={15}
                    step={0.1}
                    inputMin={0.5}
                    inputMax={15}
                    onChange={(v) =>
                      handleUpdateActor(selectedActorDef.id, {
                        radius: Math.max(0.5, Math.round(v * 10) / 10),
                      })
                    }
                  />
                  <div>
                    <label className="mb-0.5 block text-[10px] text-slate-400">色</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={getActorColor(selectedActorDef)}
                        onChange={(e) =>
                          handleUpdateActor(selectedActorDef.id, { color: e.target.value })
                        }
                        className="h-7 w-9 cursor-pointer rounded border border-slate-700 bg-slate-900 p-0.5"
                      />
                      {selectedActorDef.color && selectedActorDef.kind === 'player' && (
                        <button
                          onClick={() =>
                            handleUpdateActor(selectedActorDef.id, { color: undefined })
                          }
                          className="rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-[10px] text-slate-300 hover:bg-slate-700"
                        >
                          既定色
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Boss list */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-slate-400">
                <span>BOSS ({bossActors.length})</span>
              </div>
              {bossActors.length === 0 ? (
                <div className="rounded border border-dashed border-slate-800 px-2.5 py-2 text-[11px] text-slate-500">
                  BOSSは配置されていません
                </div>
              ) : (
                <div className="space-y-1">
                  {bossActors.map((actor) => {
                    const isSel = selection?.kind === 'actor' && selection.id === actor.id;
                    return (
                      <div
                        key={actor.id}
                        onClick={() => onSelect({ kind: 'actor', id: actor.id })}
                        className={`flex cursor-pointer items-center justify-between rounded border px-2 py-1.5 transition ${
                          isSel
                            ? 'border-sky-400 bg-sky-500/15 text-white'
                            : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: getActorColor(actor) }}
                          />
                          <span className="truncate font-medium">{actor.name}</span>
                          <span className="shrink-0 font-mono text-[10px] text-slate-500">
                            {actor.id}
                          </span>
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteActor(actor.id);
                          }}
                          title={`${actor.name}を削除`}
                          className="ml-2 rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Player list */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-slate-400">
                <span>プレイヤー ({playerActors.length})</span>
              </div>
              {playerActors.length === 0 ? (
                <div className="rounded border border-dashed border-slate-800 px-2.5 py-2 text-[11px] text-slate-500">
                  プレイヤーは配置されていません
                </div>
              ) : (
                <div className="space-y-1">
                  {playerActors.map((actor) => {
                    const isSel = selection?.kind === 'actor' && selection.id === actor.id;
                    return (
                      <div
                        key={actor.id}
                        onClick={() => onSelect({ kind: 'actor', id: actor.id })}
                        className={`flex cursor-pointer items-center justify-between rounded border px-2 py-1.5 transition ${
                          isSel
                            ? 'border-sky-400 bg-sky-500/15 text-white'
                            : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: getActorColor(actor) }}
                          />
                          <span className="truncate font-medium">{actor.name}</span>
                          {actor.job && (
                            <span className="shrink-0 rounded bg-slate-800 px-1 py-0.5 font-mono text-[10px] text-slate-400">
                              {actor.job}
                            </span>
                          )}
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteActor(actor.id);
                          }}
                          title={`${actor.name}を削除`}
                          className="ml-2 rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* === MECHANICS TAB === */}
        {tab === 'mechanics' && (
          <div className="space-y-4">
            {/* Add palette */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-400">
                  現在時刻 ({currentTime.toFixed(1)}s) にギミック追加
                </span>
                {canPasteMechanic && (
                  <button
                    onClick={onPasteMechanic}
                    title="コピーしたギミックを貼り付け (Ctrl+V)"
                    className="flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200 transition hover:bg-sky-500/25"
                  >
                    <ClipboardPaste className="h-3 w-3" />
                    貼付 (Ctrl+V)
                  </button>
                )}
              </div>
              {selectedPlayerDef && (
                <div className="mb-1.5 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-[10px] text-sky-200">
                  選択中プレイヤー: <span className="font-bold">{selectedPlayerDef.name}</span>
                  （頭割り・線・デバフ・頭上マーカーの対象に設定）
                </div>
              )}
              {/* Default color palette for newly placed mechanics */}
              <div className="mb-2 rounded border border-slate-800 bg-slate-950/70 p-2">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold text-slate-400">
                    配置時の色: {newMechanicColor ? newMechanicColor.toUpperCase() : '種別デフォルト'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {newMechanicColor && (
                      <button
                        type="button"
                        onClick={() => setNewMechanicColor(null)}
                        className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700 hover:text-white"
                      >
                        自動
                      </button>
                    )}
                    <input
                      type="color"
                      title="カスタム色を選択"
                      value={newMechanicColor ?? '#f97316'}
                      onChange={(e) => setNewMechanicColor(e.target.value)}
                      className="h-5 w-8 cursor-pointer rounded border border-slate-700 bg-slate-900"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {MECHANIC_COLOR_PRESETS.map((preset) => {
                    const active =
                      newMechanicColor !== null &&
                      newMechanicColor.toLowerCase() === preset.color.toLowerCase();
                    return (
                      <button
                        key={preset.color}
                        type="button"
                        title={preset.label}
                        onClick={() => setNewMechanicColor(active ? null : preset.color)}
                        style={{ backgroundColor: preset.color }}
                        className={`h-5 w-5 rounded-full border-2 transition ${
                          active
                            ? 'scale-110 border-white ring-1 ring-sky-400'
                            : 'border-slate-700 hover:scale-105'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {MECHANIC_PRESETS.map((p) => (
                  <button
                    key={p.type}
                    onClick={() => {
                      const created = createDefaultMechanic(
                        p.type,
                        currentTime,
                        selectedPlayerDef?.id,
                        defaultBossId
                      );
                      const withColor = newMechanicColor
                        ? ({
                            ...created,
                            ...buildMechanicColorPatch(created, newMechanicColor),
                          } as MechanicEvent)
                        : created;
                      onUpdatePlan({ ...plan, mechanics: [...plan.mechanics, withColor] });
                      onSelect({ kind: 'mechanic', ids: [withColor.id] });
                    }}
                    className="flex items-center justify-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-1.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-amber-400/50 hover:bg-slate-700 hover:text-amber-200"
                  >
                    <Plus className="h-3 w-3 shrink-0" />
                    <span className="truncate">{p.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Multi-selected mechanics summary */}
            {selectedMechanics.length > 1 && (
              <div className="space-y-2.5 rounded-lg border border-sky-500/40 bg-slate-950/80 p-3">
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate font-bold text-sky-300">
                    複数選択中: {selectedMechanics.length}個のギミック
                  </span>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      onClick={onCopyMechanic}
                      className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                      title="まとめてコピー (Ctrl+C)"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={onCutMechanic}
                      className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-amber-300"
                      title="まとめて切り取り (Ctrl+X)"
                    >
                      <Scissors className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={onDeleteSelectedMechanics}
                      className="rounded p-1 text-rose-400 hover:bg-rose-500/20"
                      title="まとめて削除 (Delete)"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="rounded border border-sky-500/25 bg-sky-500/10 px-2 py-1 text-[10px] text-sky-200">
                  キャンバス上で選択中のギミックをドラッグするとまとめて移動できます。Ctrl+クリックで選択の追加・解除ができます。
                </div>
                <div className="flex flex-wrap gap-1">
                  {selectedMechanics.map((m) => (
                    <span
                      key={m.id}
                      className="rounded border border-sky-500/30 bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-100"
                    >
                      {m.type === 'cast' ? `詠唱: ${m.castName}` : m.label || m.type}
                    </span>
                  ))}
                </div>

                {/* Batch color change for multi-selected mechanics */}
                <div className="border-t border-slate-800 pt-2">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-400">まとめて色を変更</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const idSet = new Set(selectedMechanicIds);
                          onUpdatePlan({
                            ...plan,
                            mechanics: plan.mechanics.map((m) =>
                              idSet.has(m.id)
                                ? ({ ...m, ...buildMechanicColorPatch(m, undefined) } as MechanicEvent)
                                : m
                            ),
                          });
                        }}
                        className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700 hover:text-white"
                      >
                        デフォルト
                      </button>
                      <input
                        type="color"
                        title="カスタム色でまとめて変更"
                        value={getMechanicDisplayColor(selectedMechanics[0])}
                        onChange={(e) => {
                          const c = e.target.value;
                          const idSet = new Set(selectedMechanicIds);
                          onUpdatePlan({
                            ...plan,
                            mechanics: plan.mechanics.map((m) =>
                              idSet.has(m.id)
                                ? ({ ...m, ...buildMechanicColorPatch(m, c) } as MechanicEvent)
                                : m
                            ),
                          });
                        }}
                        className="h-5 w-8 cursor-pointer rounded border border-slate-700 bg-slate-900"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {MECHANIC_COLOR_PRESETS.map((preset) => (
                      <button
                        key={preset.color}
                        type="button"
                        title={preset.label}
                        onClick={() => {
                          const idSet = new Set(selectedMechanicIds);
                          onUpdatePlan({
                            ...plan,
                            mechanics: plan.mechanics.map((m) =>
                              idSet.has(m.id)
                                ? ({ ...m, ...buildMechanicColorPatch(m, preset.color) } as MechanicEvent)
                                : m
                            ),
                          });
                        }}
                        style={{ backgroundColor: preset.color }}
                        className="h-5 w-5 rounded-full border-2 border-slate-700 transition hover:scale-110 hover:border-white"
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Selected mechanic inspector */}
            {selectedMechanic && (
              <div className="space-y-2.5 rounded-lg border border-sky-500/40 bg-slate-950/80 p-3">
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate font-bold text-sky-300">
                    編集中: {selectedMechanic.label ?? selectedMechanic.type}
                  </span>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      onClick={onCopyMechanic}
                      className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                      title="コピー (Ctrl+C)"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={onCutMechanic}
                      className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-amber-300"
                      title="切り取り (Ctrl+X)"
                    >
                      <Scissors className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => deleteMechanic(selectedMechanic.id)}
                      className="rounded p-1 text-rose-400 hover:bg-rose-500/20"
                      title="削除 (Delete)"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {selectedMechanic.type !== 'cast' &&
                  selectedMechanic.type !== 'debuff' &&
                  selectedMechanic.type !== 'head_marker' && (
                    <div className="rounded border border-sky-500/25 bg-sky-500/10 px-2 py-1 text-[10px] text-sky-200">
                      キャンバス上のハンドル（□サイズ / ◇幅・開き角 / ●回転）をドラッグして直接調整できます。
                    </div>
                  )}

                <div>
                  <label className="mb-0.5 block text-[10px] text-slate-400">ラベル</label>
                  <input
                    type="text"
                    value={selectedMechanic.label ?? ''}
                    onChange={(e) => updateMechanic(selectedMechanic.id, { label: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                  />
                </div>

                {/* Color palette for selected mechanic */}
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="text-[10px] text-slate-400">表示色</label>
                    <div className="flex items-center gap-1.5">
                      {(selectedMechanic.color ||
                        (selectedMechanic.type === 'debuff' && selectedMechanic.iconColor) ||
                        (selectedMechanic.type === 'head_marker' &&
                          selectedMechanic.markerColor)) && (
                        <button
                          type="button"
                          onClick={() =>
                            updateMechanic(
                              selectedMechanic.id,
                              buildMechanicColorPatch(selectedMechanic, undefined)
                            )
                          }
                          className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700 hover:text-white"
                        >
                          デフォルト
                        </button>
                      )}
                      <input
                        type="color"
                        title="カスタム色を選択"
                        value={getMechanicDisplayColor(selectedMechanic)}
                        onChange={(e) =>
                          updateMechanic(
                            selectedMechanic.id,
                            buildMechanicColorPatch(selectedMechanic, e.target.value)
                          )
                        }
                        className="h-5 w-8 cursor-pointer rounded border border-slate-700 bg-slate-900"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {MECHANIC_COLOR_PRESETS.map((preset) => {
                      const currentColor = getMechanicDisplayColor(selectedMechanic);
                      const isActive = currentColor.toLowerCase() === preset.color.toLowerCase();
                      return (
                        <button
                          key={preset.color}
                          type="button"
                          title={preset.label}
                          onClick={() =>
                            updateMechanic(
                              selectedMechanic.id,
                              buildMechanicColorPatch(selectedMechanic, preset.color)
                            )
                          }
                          style={{ backgroundColor: preset.color }}
                          className={`h-5 w-5 rounded-full border-2 transition ${
                            isActive
                              ? 'scale-110 border-white ring-1 ring-sky-400'
                              : 'border-slate-700 hover:scale-105'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <NumberSliderInput
                    label="開始 (s)"
                    value={selectedMechanic.startTime}
                    min={0}
                    max={plan.duration}
                    step={0.1}
                    inputMin={0}
                    onChange={(v) =>
                      updateMechanic(selectedMechanic.id, {
                        startTime: Math.max(0, Math.round(v * 10) / 10),
                      })
                    }
                  />
                  <NumberSliderInput
                    label="着弾 (s)"
                    value={selectedMechanic.resolveTime ?? selectedMechanic.endTime}
                    min={0}
                    max={plan.duration}
                    step={0.1}
                    inputMin={0}
                    onChange={(v) =>
                      updateMechanic(selectedMechanic.id, {
                        resolveTime: Math.max(0, Math.round(v * 10) / 10),
                      })
                    }
                  />
                  <NumberSliderInput
                    label="終了 (s)"
                    value={selectedMechanic.endTime}
                    min={0}
                    max={plan.duration}
                    step={0.1}
                    inputMin={0}
                    onChange={(v) =>
                      updateMechanic(selectedMechanic.id, {
                        endTime: Math.max(0, Math.round(v * 10) / 10),
                      })
                    }
                  />
                </div>

                {/* Type-specific properties */}
                {(selectedMechanic.type === 'aoe_circle' || selectedMechanic.type === 'stack') && (
                  <div className="space-y-2">
                    <div>
                      <label className="block text-[10px] text-slate-400">追従アクター</label>
                      <select
                        value={selectedMechanic.targetActorId ?? ''}
                        onChange={(e) =>
                          updateMechanic(selectedMechanic.id, {
                            targetActorId: e.target.value || undefined,
                          })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-white"
                      >
                        <option value="">固定座標</option>
                        {actorOptions.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <NumberSliderInput
                      label="半径 (m)"
                      value={selectedMechanic.radius}
                      min={0.5}
                      max={Math.max(30, plan.arena.radius * 2)}
                      step={0.5}
                      inputMin={0.5}
                      onChange={(v) =>
                        updateMechanic(selectedMechanic.id, {
                          radius: Math.max(0.5, v),
                        })
                      }
                    />
                  </div>
                )}

                {selectedMechanic.type === 'aoe_donut' && (
                  <div className="space-y-2">
                    <div>
                      <label className="block text-[10px] text-slate-400">追従アクター</label>
                      <select
                        value={selectedMechanic.targetActorId ?? ''}
                        onChange={(e) =>
                          updateMechanic(selectedMechanic.id, {
                            targetActorId: e.target.value || undefined,
                          })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-white"
                      >
                        <option value="">固定座標</option>
                        {actorOptions.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <NumberSliderInput
                        label="内半径 (m)"
                        value={selectedMechanic.innerRadius}
                        min={0.5}
                        max={Math.max(30, plan.arena.radius * 2)}
                        step={0.5}
                        inputMin={0.5}
                        onChange={(v) =>
                          updateMechanic(selectedMechanic.id, {
                            innerRadius: Math.max(0.5, v),
                          })
                        }
                      />
                      <NumberSliderInput
                        label="外半径 (m)"
                        value={selectedMechanic.outerRadius}
                        min={1}
                        max={Math.max(40, plan.arena.radius * 2.5)}
                        step={0.5}
                        inputMin={1}
                        onChange={(v) =>
                          updateMechanic(selectedMechanic.id, {
                            outerRadius: Math.max(1, v),
                          })
                        }
                      />
                    </div>
                  </div>
                )}

                {selectedMechanic.type === 'aoe_cone' && (
                  <div className="space-y-2">
                    <div>
                      <label className="block text-[10px] text-slate-400">発生元アクター</label>
                      <select
                        value={selectedMechanic.sourceActorId ?? ''}
                        onChange={(e) =>
                          updateMechanic(selectedMechanic.id, {
                            sourceActorId: e.target.value || undefined,
                          })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-white"
                      >
                        <option value="">固定座標（自由移動）</option>
                        {actorOptions.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {selectedMechanic.sourceActorId && (
                      <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedMechanic.useSourceFacing)}
                          onChange={(e) =>
                            updateMechanic(selectedMechanic.id, {
                              useSourceFacing: e.target.checked,
                            })
                          }
                          className="accent-amber-400"
                        />
                        発生元の向きに連動
                      </label>
                    )}
                    <NumberSliderInput
                      label="角度 (°)"
                      value={selectedMechanic.angle ?? 0}
                      min={0}
                      max={355}
                      step={5}
                      onChange={(v) =>
                        updateMechanic(selectedMechanic.id, {
                          angle: ((v % 360) + 360) % 360,
                        })
                      }
                    />
                    <NumberSliderInput
                      label="開き角 (°)"
                      value={selectedMechanic.spreadAngle}
                      min={5}
                      max={360}
                      step={5}
                      inputMin={5}
                      inputMax={360}
                      onChange={(v) =>
                        updateMechanic(selectedMechanic.id, {
                          spreadAngle: Math.max(5, Math.min(360, v)),
                        })
                      }
                    />
                    <NumberSliderInput
                      label="距離 (m)"
                      value={selectedMechanic.radius}
                      min={1}
                      max={Math.max(40, plan.arena.radius * 2.5)}
                      step={1}
                      inputMin={1}
                      onChange={(v) =>
                        updateMechanic(selectedMechanic.id, {
                          radius: Math.max(1, v),
                        })
                      }
                    />
                  </div>
                )}

                {(selectedMechanic.type === 'aoe_line' || selectedMechanic.type === 'aoe_cross') && (
                  <div className="space-y-2">
                    {selectedMechanic.type === 'aoe_line' && (
                      <div>
                        <label className="block text-[10px] text-slate-400">発生元アクター</label>
                        <select
                          value={selectedMechanic.sourceActorId ?? ''}
                          onChange={(e) =>
                            updateMechanic(selectedMechanic.id, {
                              sourceActorId: e.target.value || undefined,
                            })
                          }
                          className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-white"
                        >
                          <option value="">固定座標（自由移動）</option>
                          {actorOptions.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <NumberSliderInput
                      label="幅 (m)"
                      value={selectedMechanic.width}
                      min={0.5}
                      max={Math.max(30, plan.arena.radius * 1.5)}
                      step={0.5}
                      inputMin={0.5}
                      onChange={(v) =>
                        updateMechanic(selectedMechanic.id, {
                          width: Math.max(0.5, v),
                        })
                      }
                    />
                    <NumberSliderInput
                      label="長さ (m)"
                      value={selectedMechanic.length}
                      min={1}
                      max={Math.max(50, plan.arena.radius * 3)}
                      step={1}
                      inputMin={1}
                      onChange={(v) =>
                        updateMechanic(selectedMechanic.id, {
                          length: Math.max(1, v),
                        })
                      }
                    />
                    <NumberSliderInput
                      label="角度 (°)"
                      value={selectedMechanic.angle ?? 0}
                      min={0}
                      max={355}
                      step={5}
                      onChange={(v) =>
                        updateMechanic(selectedMechanic.id, {
                          angle: ((v % 360) + 360) % 360,
                        })
                      }
                    />
                  </div>
                )}

                {selectedMechanic.type === 'tower' && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <NumberSliderInput
                      label="半径 (m)"
                      value={selectedMechanic.radius}
                      min={0.5}
                      max={Math.max(20, plan.arena.radius)}
                      step={0.5}
                      inputMin={0.5}
                      onChange={(v) =>
                        updateMechanic(selectedMechanic.id, {
                          radius: Math.max(0.5, v),
                        })
                      }
                    />
                    <NumberSliderInput
                      label="必要人数"
                      value={selectedMechanic.requiredCount ?? 1}
                      min={1}
                      max={Math.max(8, playerActors.length)}
                      step={1}
                      inputMin={1}
                      onChange={(v) =>
                        updateMechanic(selectedMechanic.id, {
                          requiredCount: Math.max(1, Math.round(v)),
                        })
                      }
                    />
                  </div>
                )}

                {selectedMechanic.type === 'tether' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400">始点アクター</label>
                      <select
                        value={selectedMechanic.fromActorId ?? ''}
                        onChange={(e) =>
                          updateMechanic(selectedMechanic.id, { fromActorId: e.target.value })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-white"
                      >
                        {actorOptions.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400">終点アクター</label>
                      <select
                        value={selectedMechanic.toActorId ?? ''}
                        onChange={(e) =>
                          updateMechanic(selectedMechanic.id, { toActorId: e.target.value })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-white"
                      >
                        {actorOptions.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {selectedMechanic.type === 'knockback' && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-400">発生元アクター</label>
                        <select
                          value={selectedMechanic.sourceActorId ?? ''}
                          onChange={(e) =>
                            updateMechanic(selectedMechanic.id, {
                              sourceActorId: e.target.value || undefined,
                            })
                          }
                          className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-white"
                        >
                          <option value="">固定座標（自由移動）</option>
                          {actorOptions.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400">方向タイプ</label>
                        <select
                          value={selectedMechanic.direction ?? 'radial'}
                          onChange={(e) =>
                            updateMechanic(selectedMechanic.id, {
                              direction: e.target.value as 'radial' | 'linear',
                            })
                          }
                          className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-white"
                        >
                          <option value="radial">放射状 (中心から外)</option>
                          <option value="linear">直線 (一方向)</option>
                        </select>
                      </div>
                    </div>
                    <NumberSliderInput
                      label="距離 (m)"
                      value={selectedMechanic.distance}
                      min={1}
                      max={Math.max(30, plan.arena.radius * 2)}
                      step={0.5}
                      inputMin={1}
                      onChange={(v) =>
                        updateMechanic(selectedMechanic.id, {
                          distance: Math.max(1, v),
                        })
                      }
                    />
                    {selectedMechanic.direction === 'linear' && (
                      <NumberSliderInput
                        label="角度 (°)"
                        value={selectedMechanic.angle ?? 180}
                        min={0}
                        max={355}
                        step={5}
                        onChange={(v) =>
                          updateMechanic(selectedMechanic.id, {
                            angle: ((v % 360) + 360) % 360,
                          })
                        }
                      />
                    )}
                  </div>
                )}

                {selectedMechanic.type === 'cast' && (
                  <div>
                    <label className="block text-[10px] text-slate-400">詠唱スキル名</label>
                    <input
                      type="text"
                      value={selectedMechanic.castName}
                      onChange={(e) =>
                        updateMechanic(selectedMechanic.id, { castName: e.target.value })
                      }
                      className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                    />
                  </div>
                )}

                {selectedMechanic.type === 'debuff' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400">対象アクター</label>
                      <select
                        value={selectedMechanic.actorId}
                        onChange={(e) =>
                          updateMechanic(selectedMechanic.id, { actorId: e.target.value })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-white"
                      >
                        {actorOptions.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400">短縮文字 (1-2文字)</label>
                      <input
                        type="text"
                        maxLength={2}
                        value={selectedMechanic.shortLabel}
                        onChange={(e) =>
                          updateMechanic(selectedMechanic.id, { shortLabel: e.target.value })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                      />
                    </div>
                  </div>
                )}

                {selectedMechanic.type === 'head_marker' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-400">対象アクター</label>
                      <select
                        value={selectedMechanic.actorId}
                        onChange={(e) =>
                          updateMechanic(selectedMechanic.id, { actorId: e.target.value })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-white"
                      >
                        {actorOptions.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-400">マーカー文字</label>
                      <input
                        type="text"
                        maxLength={2}
                        value={selectedMechanic.markerText}
                        onChange={(e) =>
                          updateMechanic(selectedMechanic.id, { markerText: e.target.value })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* List of all mechanics */}
            <div>
              <div className="mb-1.5 text-[11px] font-bold text-slate-400">
                登録済みギミック ({plan.mechanics.length})
              </div>
              <div className="space-y-1">
                {plan.mechanics.map((m) => {
                  const isSel = selection?.kind === 'mechanic' && selection.ids.includes(m.id);
                  return (
                    <div
                      key={m.id}
                      onClick={(e) => {
                        if (e.ctrlKey || e.metaKey) {
                          const currentIds =
                            selection?.kind === 'mechanic' ? selection.ids : [];
                          if (currentIds.includes(m.id)) {
                            const nextIds = currentIds.filter((id) => id !== m.id);
                            onSelect(
                              nextIds.length > 0 ? { kind: 'mechanic', ids: nextIds } : null
                            );
                          } else {
                            onSelect({ kind: 'mechanic', ids: [...currentIds, m.id] });
                          }
                          return;
                        }
                        onSelect({ kind: 'mechanic', ids: [m.id] });
                        onSeek(m.startTime + 0.1);
                      }}
                      className={`flex cursor-pointer items-center justify-between rounded border px-2 py-1.5 transition ${
                        isSel
                          ? 'border-sky-400 bg-sky-500/15 text-white'
                          : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/20"
                          style={{ backgroundColor: getMechanicDisplayColor(m) }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">
                            {m.type === 'cast'
                              ? `詠唱: ${m.castName}`
                              : m.label || `${m.type}`}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {m.startTime.toFixed(1)}s → {m.endTime.toFixed(1)}s
                          </div>
                        </div>
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteMechanic(m.id);
                        }}
                        className="ml-2 rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* === ANNOTATIONS TAB === */}
        {tab === 'annotations' && (
          <div className="space-y-4">
            <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-amber-300">シェイプ・テキスト配置</span>
                {placementTool && (
                  <button
                    type="button"
                    onClick={() => onChangePlacementTool(null)}
                    className="rounded border border-amber-400/50 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25"
                  >
                    配置モード解除
                  </button>
                )}
              </div>
              <div className="text-[11px] text-slate-400">
                種類を選んでキャンバス上の任意の位置をクリックして配置できます。配置後はドラッグで移動・ハンドルでサイズ変更・回転が可能です。
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {ANNOTATION_SHAPE_OPTIONS.map((opt) => {
                  const isActive =
                    placementTool?.kind === 'shape' && placementTool.shape === opt.shape;
                  return (
                    <button
                      key={opt.shape}
                      type="button"
                      onClick={() =>
                        onChangePlacementTool(
                          isActive ? null : { kind: 'shape', shape: opt.shape }
                        )
                      }
                      className={`flex flex-col items-center justify-center rounded border px-1.5 py-1.5 text-[11px] font-semibold transition ${
                        isActive
                          ? 'border-amber-400 bg-amber-500/25 text-amber-200 shadow'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-400/60 hover:bg-slate-800'
                      }`}
                    >
                      <span className="text-sm leading-none">{opt.shortLabel}</span>
                      <span className="mt-0.5 text-[9px] text-slate-400">
                        {opt.label.split(' ')[0]}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() =>
                    onChangePlacementTool(placementTool?.kind === 'text' ? null : { kind: 'text' })
                  }
                  className={`flex flex-col items-center justify-center rounded border px-1.5 py-1.5 text-[11px] font-semibold transition ${
                    placementTool?.kind === 'text'
                      ? 'border-amber-400 bg-amber-500/25 text-amber-200 shadow'
                      : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-400/60 hover:bg-slate-800'
                  }`}
                >
                  <Type className="h-3.5 w-3.5" />
                  <span className="mt-0.5 text-[9px] text-slate-400">テキスト</span>
                </button>
              </div>

              <div className="flex gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const shape =
                      placementTool?.kind === 'shape' ? placementTool.shape : 'arrow';
                    const created = createDefaultShapeAnnotation(shape, 0, 0);
                    onUpdatePlan({ ...plan, annotations: [...annotations, created] });
                    onSelect({ kind: 'annotation', id: created.id });
                    onChangePlacementTool(null);
                  }}
                  className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  <Plus className="h-3 w-3" />
                  中央にシェイプ追加
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const created = createDefaultTextAnnotation(0, 0);
                    onUpdatePlan({ ...plan, annotations: [...annotations, created] });
                    onSelect({ kind: 'annotation', id: created.id });
                    onChangePlacementTool(null);
                  }}
                  className="flex flex-1 items-center justify-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  <Plus className="h-3 w-3" />
                  中央にテキスト追加
                </button>
              </div>
            </div>

            {selectedAnnotation && (
              <div className="space-y-3 rounded-lg border border-sky-500/40 bg-slate-950/80 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sky-300">
                    {selectedAnnotation.kind === 'text' ? '選択中テキスト' : '選択中シェイプ'}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => duplicateAnnotation(selectedAnnotation)}
                      title="複製"
                      className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 hover:text-white"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteAnnotation(selectedAnnotation.id)}
                      title="削除 (Delete)"
                      className="rounded border border-rose-500/40 bg-rose-500/15 p-1 text-rose-300 hover:bg-rose-500/25"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {/* Shape-specific controls */}
                {selectedAnnotation.kind === 'shape' && (
                  <>
                    <div>
                      <label className="mb-1 block text-[10px] text-slate-400">図形タイプ</label>
                      <select
                        value={selectedAnnotation.shape}
                        onChange={(e) =>
                          updateAnnotation(selectedAnnotation.id, {
                            shape: e.target.value as AnnotationShapeKind,
                          })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white focus:border-amber-400 focus:outline-none"
                      >
                        {ANNOTATION_SHAPE_OPTIONS.map((opt) => (
                          <option key={opt.shape} value={opt.shape}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <NumberSliderInput
                        label="幅 (m)"
                        value={selectedAnnotation.width}
                        min={0.8}
                        max={Math.max(24, plan.arena.radius * 1.5)}
                        step={0.2}
                        inputMin={0.8}
                        onChange={(v) =>
                          updateAnnotation(selectedAnnotation.id, {
                            width: Math.max(0.8, Math.round(v * 10) / 10),
                          })
                        }
                      />
                      <NumberSliderInput
                        label={
                          selectedAnnotation.shape === 'arrow' ||
                          selectedAnnotation.shape === 'line'
                            ? '長さ (m)'
                            : '高さ (m)'
                        }
                        value={selectedAnnotation.height}
                        min={0.8}
                        max={Math.max(30, plan.arena.radius * 2)}
                        step={0.2}
                        inputMin={0.8}
                        onChange={(v) =>
                          updateAnnotation(selectedAnnotation.id, {
                            height: Math.max(0.8, Math.round(v * 10) / 10),
                          })
                        }
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <NumberSliderInput
                        label="線幅 (m)"
                        value={selectedAnnotation.strokeWidth ?? 0.35}
                        min={0.12}
                        max={1.5}
                        step={0.05}
                        inputMin={0.12}
                        onChange={(v) =>
                          updateAnnotation(selectedAnnotation.id, {
                            strokeWidth: Math.max(0.12, Math.round(v * 100) / 100),
                          })
                        }
                      />
                      <NumberSliderInput
                        label="塗り不透明度"
                        value={Math.round((selectedAnnotation.fillOpacity ?? 0.18) * 100)}
                        min={0}
                        max={100}
                        step={5}
                        inputMin={0}
                        inputMax={100}
                        onChange={(v) =>
                          updateAnnotation(selectedAnnotation.id, {
                            fillOpacity: Math.max(0, Math.min(1, v / 100)),
                          })
                        }
                      />
                    </div>

                    <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedAnnotation.dashed)}
                        onChange={(e) =>
                          updateAnnotation(selectedAnnotation.id, { dashed: e.target.checked })
                        }
                        className="accent-amber-400"
                      />
                      破線で表示
                    </label>
                  </>
                )}

                {/* Text-specific controls */}
                {selectedAnnotation.kind === 'text' && (
                  <>
                    <div>
                      <label className="mb-1 block text-[10px] text-slate-400">
                        テキスト内容（改行可）
                      </label>
                      <textarea
                        rows={2}
                        value={selectedAnnotation.text}
                        onChange={(e) =>
                          updateAnnotation(selectedAnnotation.id, { text: e.target.value })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[10px] text-slate-400">フォント</label>
                      <select
                        value={selectedAnnotation.fontFamily}
                        onChange={(e) =>
                          updateAnnotation(selectedAnnotation.id, { fontFamily: e.target.value })
                        }
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white focus:border-amber-400 focus:outline-none"
                      >
                        {ANNOTATION_FONT_OPTIONS.map((f) => (
                          <option key={f.label} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 items-end gap-2.5">
                      <NumberSliderInput
                        label="フォントサイズ"
                        value={selectedAnnotation.fontSize}
                        min={8}
                        max={80}
                        step={1}
                        inputMin={8}
                        inputMax={80}
                        onChange={(v) =>
                          updateAnnotation(selectedAnnotation.id, {
                            fontSize: Math.max(8, Math.min(80, Math.round(v))),
                          })
                        }
                      />
                      <div>
                        <label className="mb-1 block text-[10px] text-slate-400">太さ</label>
                        <div className="grid grid-cols-2 gap-1">
                          {(['normal', 'bold'] as const).map((w) => (
                            <button
                              key={w}
                              type="button"
                              onClick={() =>
                                updateAnnotation(selectedAnnotation.id, { fontWeight: w })
                              }
                              className={`rounded border py-1 text-[11px] transition ${
                                (selectedAnnotation.fontWeight ?? 'bold') === w
                                  ? 'border-amber-400 bg-amber-500/20 font-bold text-amber-200'
                                  : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                              }`}
                            >
                              {w === 'bold' ? '太字' : '標準'}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 items-end gap-2.5">
                      <div>
                        <label className="mb-1 block text-[10px] text-slate-400">背景色</label>
                        <input
                          type="color"
                          value={selectedAnnotation.backgroundColor ?? '#0f172a'}
                          onChange={(e) =>
                            updateAnnotation(selectedAnnotation.id, {
                              backgroundColor: e.target.value,
                            })
                          }
                          className="h-7 w-full cursor-pointer rounded border border-slate-700 bg-slate-900 p-0.5"
                        />
                      </div>
                      <NumberSliderInput
                        label="背景不透明度"
                        value={Math.round((selectedAnnotation.backgroundOpacity ?? 0.72) * 100)}
                        min={0}
                        max={100}
                        step={5}
                        inputMin={0}
                        inputMax={100}
                        onChange={(v) =>
                          updateAnnotation(selectedAnnotation.id, {
                            backgroundOpacity: Math.max(0, Math.min(1, v / 100)),
                          })
                        }
                      />
                    </div>
                  </>
                )}

                {/* Common Color Swatches */}
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[10px] text-slate-400">
                      {selectedAnnotation.kind === 'text' ? '文字色' : '色'}
                    </label>
                    <input
                      type="color"
                      value={selectedAnnotation.color}
                      onChange={(e) => {
                        const c = e.target.value;
                        if (selectedAnnotation.kind === 'shape') {
                          updateAnnotation(selectedAnnotation.id, { color: c, fillColor: c });
                        } else {
                          updateAnnotation(selectedAnnotation.id, { color: c });
                        }
                      }}
                      className="h-5 w-10 cursor-pointer rounded border border-slate-700 bg-slate-900"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ANNOTATION_COLOR_PRESETS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          if (selectedAnnotation.kind === 'shape') {
                            updateAnnotation(selectedAnnotation.id, { color: c, fillColor: c });
                          } else {
                            updateAnnotation(selectedAnnotation.id, { color: c });
                          }
                        }}
                        style={{ backgroundColor: c }}
                        className={`h-5 w-5 rounded-full border-2 transition ${
                          selectedAnnotation.color.toLowerCase() === c.toLowerCase()
                            ? 'scale-110 border-white'
                            : 'border-slate-700 hover:scale-105'
                        }`}
                      />
                    ))}
                  </div>
                </div>

                {/* Position & Rotation */}
                <div className="grid grid-cols-2 gap-2.5 border-t border-slate-800 pt-2.5">
                  <NumberSliderInput
                    label="X (m)"
                    value={selectedAnnotation.x}
                    min={-plan.arena.radius - 4}
                    max={plan.arena.radius + 4}
                    step={0.5}
                    onChange={(x) =>
                      updateAnnotation(selectedAnnotation.id, { x: Math.round(x * 10) / 10 })
                    }
                  />
                  <NumberSliderInput
                    label="Y (m)"
                    value={selectedAnnotation.y}
                    min={-plan.arena.radius - 4}
                    max={plan.arena.radius + 4}
                    step={0.5}
                    onChange={(y) =>
                      updateAnnotation(selectedAnnotation.id, { y: Math.round(y * 10) / 10 })
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <NumberSliderInput
                    label="回転角度 (°)"
                    value={selectedAnnotation.rotation}
                    min={0}
                    max={355}
                    step={5}
                    onChange={(raw) =>
                      updateAnnotation(selectedAnnotation.id, {
                        rotation: ((Math.round(raw) % 360) + 360) % 360,
                      })
                    }
                  />
                  <div className="flex gap-1">
                    {[0, 45, 90, 180, 270].map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() => updateAnnotation(selectedAnnotation.id, { rotation: deg })}
                        className="flex-1 rounded border border-slate-700 bg-slate-900 py-0.5 font-mono text-[10px] text-slate-300 hover:bg-slate-800 hover:text-white"
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>
                </div>

                <NumberSliderInput
                  label="全体不透明度 (%)"
                  value={Math.round((selectedAnnotation.opacity ?? 1) * 100)}
                  min={10}
                  max={100}
                  step={5}
                  inputMin={10}
                  inputMax={100}
                  onChange={(v) =>
                    updateAnnotation(selectedAnnotation.id, {
                      opacity: Math.max(0.1, Math.min(1, v / 100)),
                    })
                  }
                />

                {/* Optional Time Range */}
                <div className="space-y-2 border-t border-slate-800 pt-2.5">
                  <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={
                        selectedAnnotation.startTime !== undefined ||
                        selectedAnnotation.endTime !== undefined
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          const st = Math.round(currentTime * 10) / 10;
                          const et = Math.min(
                            plan.duration,
                            Math.round((st + 4) * 10) / 10
                          );
                          updateAnnotation(selectedAnnotation.id, {
                            startTime: st,
                            endTime: Math.max(st + 0.5, et),
                          });
                        } else {
                          updateAnnotation(selectedAnnotation.id, {
                            startTime: undefined,
                            endTime: undefined,
                          });
                        }
                      }}
                      className="accent-amber-400"
                    />
                    表示時間帯を制限する
                  </label>
                  {(selectedAnnotation.startTime !== undefined ||
                    selectedAnnotation.endTime !== undefined) && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <NumberSliderInput
                        label="開始 (秒)"
                        value={selectedAnnotation.startTime ?? 0}
                        min={0}
                        max={plan.duration}
                        step={0.1}
                        inputMin={0}
                        onChange={(v) =>
                          updateAnnotation(selectedAnnotation.id, {
                            startTime: Math.max(0, Math.round(v * 10) / 10),
                          })
                        }
                      />
                      <NumberSliderInput
                        label="終了 (秒)"
                        value={selectedAnnotation.endTime ?? plan.duration}
                        min={0}
                        max={plan.duration}
                        step={0.1}
                        inputMin={0}
                        onChange={(v) =>
                          updateAnnotation(selectedAnnotation.id, {
                            endTime: Math.max(0, Math.round(v * 10) / 10),
                          })
                        }
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* List of all annotations */}
            <div>
              <div className="mb-1.5 text-[11px] font-bold text-slate-400">
                配置済み図形・テキスト ({annotations.length})
              </div>
              {annotations.length === 0 ? (
                <div className="rounded border border-dashed border-slate-800 p-3 text-center text-[11px] text-slate-500">
                  まだ図形・テキストが配置されていません
                </div>
              ) : (
                <div className="space-y-1">
                  {annotations.map((ann) => {
                    const isSel = selection?.kind === 'annotation' && selection.id === ann.id;
                    const shapeMeta =
                      ann.kind === 'shape'
                        ? ANNOTATION_SHAPE_OPTIONS.find((o) => o.shape === ann.shape)
                        : null;
                    return (
                      <div
                        key={ann.id}
                        onClick={() => {
                          onSelect({ kind: 'annotation', id: ann.id });
                          if (
                            ann.startTime !== undefined &&
                            (currentTime < ann.startTime ||
                              (ann.endTime !== undefined && currentTime > ann.endTime))
                          ) {
                            onSeek(ann.startTime);
                          }
                        }}
                        className={`flex cursor-pointer items-center justify-between rounded border px-2 py-1.5 transition ${
                          isSel
                            ? 'border-sky-400 bg-sky-500/15 text-white'
                            : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span
                            style={{ color: ann.color }}
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-900 text-xs font-bold"
                          >
                            {ann.kind === 'text' ? 'T' : shapeMeta?.shortLabel ?? '◇'}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">
                              {ann.kind === 'text'
                                ? ann.text.replace(/\n/g, ' ') || '(空テキスト)'
                                : shapeMeta?.label ?? ann.shape}
                            </div>
                            <div className="font-mono text-[10px] text-slate-400">
                              ({ann.x.toFixed(1)}, {ann.y.toFixed(1)})
                              {ann.rotation !== 0 ? ` ${ann.rotation}°` : ''}
                              {ann.startTime !== undefined || ann.endTime !== undefined
                                ? ` [${(ann.startTime ?? 0).toFixed(1)}s–${(
                                    ann.endTime ?? plan.duration
                                  ).toFixed(1)}s]`
                                : ''}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteAnnotation(ann.id);
                          }}
                          className="ml-2 rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* === ARENA TAB === */}
        {tab === 'arena' && (
          <div className="space-y-4">
            <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="font-bold text-amber-300">基本情報</div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">タイトル</label>
                <input
                  type="text"
                  value={plan.title}
                  onChange={(e) => onUpdatePlan({ ...plan, title: e.target.value })}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white"
                />
              </div>
              <NumberSliderInput
                label="総再生時間 (秒)"
                labelClassName="text-[11px] text-slate-400"
                value={plan.duration}
                min={2}
                max={Math.max(120, Math.ceil(plan.duration))}
                step={1}
                inputMin={2}
                onChange={(v) =>
                  onUpdatePlan({ ...plan, duration: Math.max(2, v) })
                }
              />
            </div>

            <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="font-bold text-amber-300">フィールド形状・床模様</div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">形状</label>
                <select
                  value={plan.arena.shape}
                  onChange={(e) =>
                    onUpdatePlan({
                      ...plan,
                      arena: {
                        ...plan.arena,
                        shape: e.target.value as 'circle' | 'square',
                      },
                    })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white"
                >
                  <option value="circle">円形</option>
                  <option value="square">正方形</option>
                </select>
              </div>
              <NumberSliderInput
                label="半径 (m)"
                labelClassName="text-[11px] text-slate-400"
                value={plan.arena.radius}
                min={10}
                max={40}
                step={1}
                inputMin={10}
                inputMax={40}
                onChange={(v) =>
                  onUpdatePlan({
                    ...plan,
                    arena: {
                      ...plan.arena,
                      radius: Math.max(10, Math.min(40, v)),
                    },
                  })
                }
              />

              <div>
                <label className="mb-1 block text-[11px] text-slate-400">床模様プリセット</label>
                <select
                  value={plan.arena.pattern}
                  onChange={(e) =>
                    onUpdatePlan({
                      ...plan,
                      arena: { ...plan.arena, pattern: e.target.value as ArenaPattern },
                    })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white"
                >
                  <option value="radial8">8方向放射＋同心円</option>
                  <option value="tiles4x4">4×4 零式タイル</option>
                  <option value="grid">5m グリッド</option>
                  <option value="rings">同心円＋十字</option>
                  <option value="none">無地</option>
                </select>
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1 text-[11px] text-slate-400">
                  <Image className="h-3.5 w-3.5" />
                  背景画像（フロア図差し替え）
                </label>
                <div className="flex items-center gap-2">
                  <label className="cursor-pointer rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700">
                    画像を選択
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleBgImageUpload}
                      className="hidden"
                    />
                  </label>
                  {plan.arena.backgroundImage && (
                    <button
                      onClick={() =>
                        onUpdatePlan({
                          ...plan,
                          arena: { ...plan.arena, backgroundImage: undefined },
                        })
                      }
                      className="rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                    >
                      クリア
                    </button>
                  )}
                </div>
                {plan.arena.backgroundImage && (
                  <div className="mt-2">
                    <label className="block text-[10px] text-slate-400">
                      背景不透明度: {Math.round((plan.arena.backgroundOpacity ?? 0.4) * 100)}%
                    </label>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={plan.arena.backgroundOpacity ?? 0.4}
                      onChange={(e) =>
                        onUpdatePlan({
                          ...plan,
                          arena: {
                            ...plan.arena,
                            backgroundOpacity: parseFloat(e.target.value),
                          },
                        })
                      }
                      className="w-full accent-amber-400"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-amber-300">フィールドマーカー (ドラッグ移動可)</span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    const dist = Math.round(plan.arena.radius * 0.75 * 10) / 10;
                    const standardLabels = new Set<string>(CLOCKWISE_MARKER_ORDER);
                    const customMarkers = plan.arena.markers.filter(
                      (m) => !standardLabels.has(m.label)
                    );
                    const placedMarkers: FieldMarker[] = CLOCKWISE_MARKER_ORDER.map((label, idx) => {
                      const preset = FIELD_MARKER_PRESETS.find((p) => p.label === label)!;
                      const pt = polarToCartesian(0, 0, dist, idx * 45);
                      return {
                        id: preset.id,
                        label: preset.label,
                        x: Math.round(pt.x * 10) / 10,
                        y: Math.round(pt.y * 10) / 10,
                        shape: preset.shape,
                        color: preset.color,
                      };
                    });
                    onUpdatePlan({
                      ...plan,
                      arena: {
                        ...plan.arena,
                        markers: [...placedMarkers, ...customMarkers],
                      },
                    });
                  }}
                  title="北から時計回りに45°間隔で A→1→B→2→C→3→D→4 を一括設置"
                  className="flex flex-1 items-center justify-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-1.5 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/25"
                >
                  <Plus className="h-3 w-3 shrink-0" />
                  一括設置 (北から時計回り A1B2C3D4)
                </button>
                {plan.arena.markers.length > 0 && (
                  <button
                    onClick={() => {
                      onUpdatePlan({
                        ...plan,
                        arena: {
                          ...plan.arena,
                          markers: [],
                        },
                      });
                      if (selection?.kind === 'marker') {
                        onSelect(null);
                      }
                    }}
                    title="すべてのフィールドマーカーを削除"
                    className="shrink-0 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-300 transition hover:bg-rose-500/20"
                  >
                    全削除
                  </button>
                )}
              </div>

              <div>
                <div className="mb-1 text-[10px] text-slate-400">
                  個別設置（クリックで設置 / 設置済みはゴミ箱で削除）
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {FIELD_MARKER_PRESETS.map((preset) => {
                    const existing = plan.arena.markers.find((m) => m.label === preset.label);
                    if (existing) {
                      const isSel = selection?.kind === 'marker' && selection.id === existing.id;
                      return (
                        <div
                          key={preset.label}
                          onClick={() => onSelect({ kind: 'marker', id: existing.id })}
                          className={`flex cursor-pointer items-center justify-between rounded border px-2 py-1 transition ${
                            isSel
                              ? 'border-sky-400 bg-sky-500/15'
                              : 'border-slate-700 bg-slate-900 hover:border-slate-600'
                          }`}
                        >
                          <span className="font-bold" style={{ color: existing.color }}>
                            {existing.label}
                          </span>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdatePlan({
                                ...plan,
                                arena: {
                                  ...plan.arena,
                                  markers: plan.arena.markers.filter((m) => m.id !== existing.id),
                                },
                              });
                              if (selection?.kind === 'marker' && selection.id === existing.id) {
                                onSelect(null);
                              }
                            }}
                            title={`${existing.label}マーカーを削除`}
                            className="text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    }
                    return (
                      <button
                        key={preset.label}
                        onClick={() => {
                          const dist = Math.round(plan.arena.radius * 0.75 * 10) / 10;
                          const pt = polarToCartesian(0, 0, dist, preset.angleDeg);
                          const created: FieldMarker = {
                            id: preset.id,
                            label: preset.label,
                            x: Math.round(pt.x * 10) / 10,
                            y: Math.round(pt.y * 10) / 10,
                            shape: preset.shape,
                            color: preset.color,
                          };
                          onUpdatePlan({
                            ...plan,
                            arena: {
                              ...plan.arena,
                              markers: [...plan.arena.markers, created],
                            },
                          });
                          onSelect({ kind: 'marker', id: created.id });
                        }}
                        title={`${preset.label}マーカーを設置`}
                        className="flex items-center justify-center gap-1 rounded border border-dashed border-slate-700 bg-slate-900/40 px-2 py-1 text-slate-300 transition hover:border-amber-400/50 hover:bg-slate-800"
                      >
                        <Plus className="h-3 w-3 text-slate-400" />
                        <span className="font-bold" style={{ color: preset.color }}>
                          {preset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {plan.arena.markers.some(
                (m) => !FIELD_MARKER_PRESETS.some((p) => p.label === m.label)
              ) && (
                <div className="grid grid-cols-4 gap-1.5 border-t border-slate-800 pt-2">
                  {plan.arena.markers
                    .filter((m) => !FIELD_MARKER_PRESETS.some((p) => p.label === m.label))
                    .map((mk) => (
                      <div
                        key={mk.id}
                        onClick={() => onSelect({ kind: 'marker', id: mk.id })}
                        className="flex cursor-pointer items-center justify-between rounded border border-slate-800 bg-slate-900 px-2 py-1"
                      >
                        <span className="font-bold" style={{ color: mk.color }}>
                          {mk.label}
                        </span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdatePlan({
                              ...plan,
                              arena: {
                                ...plan.arena,
                                markers: plan.arena.markers.filter((m) => m.id !== mk.id),
                              },
                            });
                            if (selection?.kind === 'marker' && selection.id === mk.id) {
                              onSelect(null);
                            }
                          }}
                          className="text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </div>

            <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-amber-300">パーティ配置</span>
                {activeStep && (
                  <span className="truncate text-[10px] text-slate-400">
                    対象: {activeStep.title}
                  </span>
                )}
              </div>
              <button
                disabled={!activeStep && sortedSteps.length === 0}
                onClick={() => {
                  const targetStep = activeStep ?? sortedSteps[0];
                  if (!targetStep) return;
                  const dist = Math.round(plan.arena.radius * 0.6 * 10) / 10;
                  const validActorIds = new Set(plan.actors.map((a) => a.id));
                  const nextActors = { ...targetStep.actors };
                  CLOCKWISE_PLAYER_ORDER.forEach((actorId, idx) => {
                    if (!validActorIds.has(actorId)) return;
                    const pt = polarToCartesian(0, 0, dist, idx * 45);
                    nextActors[actorId] = {
                      ...(nextActors[actorId] ?? {}),
                      x: Math.round(pt.x * 10) / 10,
                      y: Math.round(pt.y * 10) / 10,
                    };
                  });
                  updateStep(targetStep.id, (s) => ({
                    ...s,
                    actors: nextActors,
                  }));
                }}
                title="北から時計回りに45°間隔で MT→D4→H2→D2→ST→D1→H1→D3 を現在のステップに配置"
                className="flex w-full items-center justify-center gap-1.5 rounded border border-sky-500/40 bg-sky-500/15 px-2 py-1.5 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Users className="h-3.5 w-3.5 shrink-0" />
                北から時計回り等間隔 (MT/D4/H2/D2/ST/D1/H1/D3)
              </button>
            </div>
          </div>
        )}

        {/* === JSON TAB === */}
        {tab === 'json' && (
          <div className="flex h-full flex-col space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={handleApplyJson}
                className="flex items-center gap-1 rounded bg-amber-500 px-2.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                <Check className="h-3.5 w-3.5" />
                JSONを適用
              </button>
              <button
                onClick={handleCopyJson}
                className="flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              >
                <Copy className="h-3.5 w-3.5" />
                {copied ? 'コピー済' : 'コピー'}
              </button>
              <button
                onClick={onExportJson}
                className="flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" />
                保存
              </button>
              <label className="flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 hover:bg-slate-700">
                <Upload className="h-3.5 w-3.5" />
                読込
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onImportFile(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            </div>

            {jsonErrors.length > 0 && (
              <div className="rounded border border-rose-500/50 bg-rose-500/15 p-2 text-[11px] text-rose-200">
                {jsonErrors.map((err, i) => (
                  <div key={i}>• {err}</div>
                ))}
              </div>
            )}

            <textarea
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              spellCheck={false}
              className="min-h-[420px] flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 p-2.5 font-mono text-[11px] leading-relaxed text-emerald-200 focus:border-amber-400 focus:outline-none"
            />
          </div>
        )}
      </div>
    </aside>
  );
};
