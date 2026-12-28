import { useEffect, useRef } from 'react';
import {
  DEFAULT_VIEWPORT,
  SelectionTarget,
  ViewportState,
} from '../components/ArenaCanvas';
import { evaluateFrame, getSortedSteps } from '../engine/interpolate';
import { validateStrategyPlanDetailed } from '../engine/validation';
import {
  ActorPose,
  EasingType,
  MechanicEvent,
  StrategyPlan,
  TimelineStep,
} from '../types/strategy';
import { stripPlanForPrompt } from '../utils/aiPrompt';
import { angleBetweenPoints, polarToCartesian } from '../utils/svgGeometry';
import {
  registerWebMcpTools,
  WebMcpBackendKind,
  WebMcpToolDefinition,
} from '../utils/webMcp';

export interface WebMcpAppBindings {
  plan: StrategyPlan;
  mode: 'view' | 'edit';
  currentTime: number;
  isPlaying: boolean;
  playbackRate: number;
  loop: boolean;
  focusActorId: string | null;
  showJobNames: boolean;
  showTrajectories: boolean;
  viewport: ViewportState;
  canUndo: boolean;
  canRedo: boolean;
  isRemoteViewing: boolean;
  applyFullPlan: (nextPlan: StrategyPlan, options?: { resetViewport?: boolean }) => void;
  updatePlan: (nextOrUpdater: StrategyPlan | ((prev: StrategyPlan) => StrategyPlan)) => void;
  setMode: (mode: 'view' | 'edit') => void;
  setCurrentTime: (time: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setLoop: (loop: boolean) => void;
  setFocusActorId: (actorId: string | null) => void;
  setShowJobNames: (show: boolean) => void;
  setShowTrajectories: (show: boolean) => void;
  setSelection: (selection: SelectionTarget) => void;
  setViewport: (next: ViewportState | ((prev: ViewportState) => ViewportState)) => void;
  handleUndo: () => void;
  handleRedo: () => void;
  showToast: (message: string) => void;
}

const VALID_EASINGS: ReadonlySet<EasingType> = new Set([
  'linear',
  'easeInOut',
  'easeOut',
  'none',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizeAngle(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function serializePlanInput(input: Record<string, unknown>): string | null {
  if (typeof input.json === 'string' && input.json.trim().length > 0) {
    return input.json;
  }
  if (isRecord(input.plan)) {
    try {
      return JSON.stringify(input.plan);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Builds the WebMCP tool definitions for FF14 Strategy Movie Studio.
 * Uses a getter so each tool always reads the latest React state without re-registering.
 */
export function buildWebMcpTools(
  getBindings: () => WebMcpAppBindings
): WebMcpToolDefinition[] {
  return [
    {
      name: 'get_strategy_overview',
      title: 'Get Strategy Overview',
      description:
        'Returns a compact summary of the currently loaded FF14 strategy plan (title, duration, arena, actors, step headers, mechanic headers) and current playback/UI state.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          duration: { type: 'number' },
          arena: { type: 'object' },
          actors: { type: 'array', items: { type: 'object' } },
          steps: { type: 'array', items: { type: 'object' } },
          mechanics: { type: 'array', items: { type: 'object' } },
          annotationCount: { type: 'number' },
          uiState: { type: 'object' },
        },
        required: [
          'title',
          'duration',
          'arena',
          'actors',
          'steps',
          'mechanics',
          'annotationCount',
          'uiState',
        ],
      },
      effectHint: 'none',
      outputTrustHint: 'untrusted',
      audienceHint: 'user',
      execute: () => {
        const b = getBindings();
        const { plan } = b;
        const sortedSteps = getSortedSteps(plan.steps);
        return {
          title: plan.title,
          description: plan.description ?? '',
          duration: plan.duration,
          arena: {
            shape: plan.arena.shape,
            radius: plan.arena.radius,
            pattern: plan.arena.pattern,
            hasBackgroundImage: Boolean(plan.arena.backgroundImage),
            markers: plan.arena.markers.map((m) => ({
              id: m.id,
              label: m.label,
              x: m.x,
              y: m.y,
              shape: m.shape,
              color: m.color,
            })),
          },
          actors: plan.actors.map((a) => ({
            id: a.id,
            name: a.name,
            kind: a.kind,
            role: a.role ?? null,
            job: a.job ?? null,
            radius: a.radius ?? (a.kind === 'boss' ? 4.0 : 1.0),
          })),
          steps: sortedSteps.map((s) => ({
            id: s.id,
            time: s.time,
            title: s.title,
            description: s.description ?? '',
            easing: s.easing ?? 'easeInOut',
            actorCount: Object.keys(s.actors).length,
          })),
          mechanics: plan.mechanics.map((m) => ({
            id: m.id,
            type: m.type,
            label: m.label ?? '',
            startTime: m.startTime,
            resolveTime: m.resolveTime ?? null,
            endTime: m.endTime,
          })),
          annotationCount: (plan.annotations ?? []).length,
          uiState: {
            mode: b.mode,
            currentTime: round2(b.currentTime),
            isPlaying: b.isPlaying,
            playbackRate: b.playbackRate,
            loop: b.loop,
            focusActorId: b.focusActorId,
            showJobNames: b.showJobNames,
            showTrajectories: b.showTrajectories,
            viewport: b.viewport,
            canUndo: b.canUndo,
            canRedo: b.canRedo,
            isRemoteViewing: b.isRemoteViewing,
          },
        };
      },
    },
    {
      name: 'get_strategy_json',
      title: 'Get Full Strategy JSON',
      description:
        'Returns the complete StrategyPlan v1.0 JSON object currently loaded in the studio. Set stripImages=false to include embedded background image data URLs.',
      inputSchema: {
        type: 'object',
        properties: {
          stripImages: {
            type: 'boolean',
            description:
              'When true (default), omits large embedded backgroundImage data URLs to keep output compact.',
          },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          plan: { type: 'object' },
          imageStripped: { type: 'boolean' },
        },
        required: ['plan', 'imageStripped'],
      },
      effectHint: 'none',
      outputTrustHint: 'untrusted',
      audienceHint: 'user',
      execute: (input) => {
        const b = getBindings();
        const stripImages = asBoolean(input.stripImages) ?? true;
        if (stripImages) {
          const { strippedPlan, savedBackgroundImage } = stripPlanForPrompt(b.plan);
          return {
            plan: strippedPlan,
            imageStripped: savedBackgroundImage !== undefined,
          };
        }
        return {
          plan: JSON.parse(JSON.stringify(b.plan)) as StrategyPlan,
          imageStripped: false,
        };
      },
    },
    {
      name: 'evaluate_frame',
      title: 'Evaluate Timeline Frame',
      description:
        'Evaluates interpolated actor positions/facing, active mechanics, casts, debuffs, and head markers at a given timestamp (seconds). Defaults to current playback time.',
      inputSchema: {
        type: 'object',
        properties: {
          time: {
            type: 'number',
            description: 'Timestamp in seconds (0 to plan duration). Defaults to currentTime.',
          },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          time: { type: 'number' },
          currentStep: { type: ['object', 'null'] },
          nextStep: { type: ['object', 'null'] },
          actors: { type: 'array', items: { type: 'object' } },
          activeMechanics: { type: 'array', items: { type: 'object' } },
          activeCasts: { type: 'array', items: { type: 'object' } },
          debuffsByActor: { type: 'object' },
          headMarkersByActor: { type: 'object' },
        },
        required: [
          'time',
          'currentStep',
          'nextStep',
          'actors',
          'activeMechanics',
          'activeCasts',
          'debuffsByActor',
          'headMarkersByActor',
        ],
      },
      effectHint: 'none',
      outputTrustHint: 'untrusted',
      audienceHint: 'user',
      execute: (input) => {
        const b = getBindings();
        const requestedTime = asFiniteNumber(input.time) ?? b.currentTime;
        const clampedTime = Math.max(0, Math.min(b.plan.duration, requestedTime));
        const evaluated = evaluateFrame(b.plan, clampedTime);
        return {
          time: round2(evaluated.time),
          currentStep: evaluated.currentStep
            ? {
                id: evaluated.currentStep.id,
                time: evaluated.currentStep.time,
                title: evaluated.currentStep.title,
                description: evaluated.currentStep.description ?? '',
              }
            : null,
          nextStep: evaluated.nextStep
            ? {
                id: evaluated.nextStep.id,
                time: evaluated.nextStep.time,
                title: evaluated.nextStep.title,
              }
            : null,
          actors: Object.values(evaluated.actors).map((a) => ({
            id: a.def.id,
            name: a.def.name,
            kind: a.def.kind,
            x: round2(a.x),
            y: round2(a.y),
            facing: round2(a.facing),
            visible: a.visible,
            isMoving: a.isMoving,
          })),
          activeMechanics: evaluated.activeMechanics.map((m) => ({
            id: m.event.id,
            type: m.event.type,
            label: m.event.label ?? '',
            progress: round2(m.progress),
            isResolving: m.isResolving,
            remainingSec: round2(m.remainingSec),
          })),
          activeCasts: evaluated.activeCasts.map((c) => ({
            id: c.id,
            actorId: c.actorId,
            actorName: c.actorName,
            castName: c.castName,
            progress: round2(c.progress),
            remainingSec: round2(c.remainingSec),
          })),
          debuffsByActor: evaluated.debuffsByActor,
          headMarkersByActor: evaluated.headMarkersByActor,
        };
      },
    },
    {
      name: 'validate_strategy_json',
      title: 'Validate StrategyPlan JSON',
      description:
        'Validates a StrategyPlan v1.0 JSON string or object against the studio schema and returns detailed errors and warnings without modifying the current canvas.',
      inputSchema: {
        type: 'object',
        properties: {
          json: {
            type: 'string',
            description: 'Raw StrategyPlan JSON string to validate.',
          },
          plan: {
            type: 'object',
            description: 'StrategyPlan JSON object to validate (alternative to json string).',
          },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          valid: { type: 'boolean' },
          errors: { type: 'array', items: { type: 'string' } },
          warnings: { type: 'array', items: { type: 'string' } },
          summary: { type: ['object', 'null'] },
        },
        required: ['valid', 'errors', 'warnings', 'summary'],
      },
      effectHint: 'none',
      outputTrustHint: 'trusted',
      audienceHint: 'user',
      execute: (input) => {
        const raw = serializePlanInput(input);
        if (!raw) {
          return {
            valid: false,
            errors: ['Provide either a non-empty `json` string or a `plan` object.'],
            warnings: [],
            summary: null,
          };
        }
        const res = validateStrategyPlanDetailed(raw);
        return {
          valid: res.valid,
          errors: res.errors,
          warnings: res.warnings,
          summary: res.plan
            ? {
                title: res.plan.title,
                duration: res.plan.duration,
                actorCount: res.plan.actors.length,
                stepCount: res.plan.steps.length,
                mechanicCount: res.plan.mechanics.length,
                annotationCount: (res.plan.annotations ?? []).length,
              }
            : null,
        };
      },
    },
    {
      name: 'calculate_coordinates',
      title: 'Calculate FF14 Arena Coordinates',
      description:
        'Computes exact FF14 arena coordinates using the SVG/FF14 convention: origin (0,0), +X=East, -Y=North, +Y=South, 0deg=North clockwise. Supports mode="polar" (center+radius+angle -> x,y) and mode="between" (two points -> distance+angleDeg).',
      inputSchema: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            enum: ['polar', 'between'],
            description: '"polar" converts (cx, cy, radius, angleDeg) to (x, y); "between" computes distance and angleDeg from (x1, y1) to (x2, y2).',
          },
          cx: { type: 'number', description: 'Center X for polar mode (default 0).' },
          cy: { type: 'number', description: 'Center Y for polar mode (default 0).' },
          radius: { type: 'number', description: 'Distance from center in meters (polar mode).' },
          angleDeg: {
            type: 'number',
            description: 'Angle in degrees clockwise from North (0=N, 90=E, 180=S, 270=W).',
          },
          x1: { type: 'number', description: 'Start X (between mode).' },
          y1: { type: 'number', description: 'Start Y (between mode).' },
          x2: { type: 'number', description: 'End X (between mode).' },
          y2: { type: 'number', description: 'End Y (between mode).' },
        },
        required: ['mode'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          mode: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
          distance: { type: 'number' },
          angleDeg: { type: 'number' },
          error: { type: 'string' },
        },
        required: ['ok', 'mode'],
      },
      effectHint: 'none',
      outputTrustHint: 'trusted',
      audienceHint: 'user',
      execute: (input) => {
        const mode = asString(input.mode);
        if (mode === 'polar') {
          const cx = asFiniteNumber(input.cx) ?? 0;
          const cy = asFiniteNumber(input.cy) ?? 0;
          const radius = asFiniteNumber(input.radius);
          const angleDeg = asFiniteNumber(input.angleDeg);
          if (radius === undefined || angleDeg === undefined) {
            return {
              ok: false,
              mode: 'polar',
              error: 'mode="polar" requires numeric `radius` and `angleDeg`.',
            };
          }
          const pt = polarToCartesian(cx, cy, radius, angleDeg);
          return {
            ok: true,
            mode: 'polar',
            x: round2(pt.x),
            y: round2(pt.y),
            angleDeg: round2(normalizeAngle(angleDeg)),
          };
        }
        if (mode === 'between') {
          const x1 = asFiniteNumber(input.x1);
          const y1 = asFiniteNumber(input.y1);
          const x2 = asFiniteNumber(input.x2);
          const y2 = asFiniteNumber(input.y2);
          if (
            x1 === undefined ||
            y1 === undefined ||
            x2 === undefined ||
            y2 === undefined
          ) {
            return {
              ok: false,
              mode: 'between',
              error: 'mode="between" requires numeric `x1`, `y1`, `x2`, and `y2`.',
            };
          }
          const distance = Math.hypot(x2 - x1, y2 - y1);
          const angleDeg = angleBetweenPoints(x1, y1, x2, y2);
          return {
            ok: true,
            mode: 'between',
            distance: round2(distance),
            angleDeg: round2(angleDeg),
          };
        }
        return {
          ok: false,
          mode: mode ?? '',
          error: '`mode` must be either "polar" or "between".',
        };
      },
    },
    {
      name: 'apply_strategy_plan',
      title: 'Apply StrategyPlan JSON',
      description:
        'Validates and replaces the current StrategyPlan on the studio canvas with a new StrategyPlan v1.0 JSON string or object. Recorded in Undo history (Ctrl+Z supported).',
      inputSchema: {
        type: 'object',
        properties: {
          json: {
            type: 'string',
            description: 'Complete StrategyPlan v1.0 JSON string.',
          },
          plan: {
            type: 'object',
            description: 'Complete StrategyPlan v1.0 object (alternative to json string).',
          },
          resetViewport: {
            type: 'boolean',
            description: 'Whether to reset zoom/pan/rotation after applying (default true).',
          },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          title: { type: 'string' },
          duration: { type: 'number' },
          stepCount: { type: 'number' },
          mechanicCount: { type: 'number' },
          errors: { type: 'array', items: { type: 'string' } },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['ok', 'errors', 'warnings'],
      },
      effectHint: 'modifies',
      outputTrustHint: 'trusted',
      audienceHint: 'user',
      execute: (input) => {
        const raw = serializePlanInput(input);
        if (!raw) {
          return {
            ok: false,
            errors: ['Provide either a non-empty `json` string or a `plan` object.'],
            warnings: [],
          };
        }
        const validated = validateStrategyPlanDetailed(raw);
        if (!validated.valid || !validated.plan) {
          return {
            ok: false,
            errors: validated.errors,
            warnings: validated.warnings,
          };
        }
        const b = getBindings();
        const resetViewport = asBoolean(input.resetViewport) ?? true;
        b.applyFullPlan(validated.plan, { resetViewport });
        b.showToast(`WebMCP: 「${validated.plan.title}」を適用しました (Ctrl+Zで戻せます)`);
        return {
          ok: true,
          title: validated.plan.title,
          duration: validated.plan.duration,
          stepCount: validated.plan.steps.length,
          mechanicCount: validated.plan.mechanics.length,
          errors: [],
          warnings: validated.warnings,
        };
      },
    },
    {
      name: 'update_step_actors',
      title: 'Update Step Actors and Metadata',
      description:
        'Updates actor poses (x, y, facing, visible), roleNotes, title, description, or easing for a specific timeline step (by stepId or time). Can optionally create a new step if time does not exist. Recorded in Undo history.',
      inputSchema: {
        type: 'object',
        properties: {
          stepId: {
            type: 'string',
            description: 'Existing step ID to update.',
          },
          time: {
            type: 'number',
            description:
              'Target step time in seconds. Used to locate an existing step (within 0.05s) or create one when createIfMissing=true.',
          },
          createIfMissing: {
            type: 'boolean',
            description:
              'When true and no step matches `stepId`/`time`, creates a new step at `time` seeded with interpolated actor poses.',
          },
          title: { type: 'string', description: 'Optional updated step title.' },
          description: { type: 'string', description: 'Optional updated step description.' },
          easing: {
            type: 'string',
            enum: ['linear', 'easeInOut', 'easeOut', 'none'],
            description: 'Optional easing curve for movement leaving this step.',
          },
          actors: {
            type: 'object',
            description:
              'Map of actorId -> partial pose { x?, y?, facing?, visible? } to merge into the step.',
            additionalProperties: {
              type: 'object',
              properties: {
                x: { type: 'number' },
                y: { type: 'number' },
                facing: { type: 'number' },
                visible: { type: 'boolean' },
              },
            },
          },
          roleNotes: {
            type: 'object',
            description: 'Map of actorId -> short note to merge into step.roleNotes.',
            additionalProperties: { type: 'string' },
          },
          seekToStep: {
            type: 'boolean',
            description: 'When true (default), seeks playback to the updated step timestamp.',
          },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          stepId: { type: 'string' },
          time: { type: 'number' },
          updatedActorIds: { type: 'array', items: { type: 'string' } },
          errors: { type: 'array', items: { type: 'string' } },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['ok', 'errors', 'warnings'],
      },
      effectHint: 'modifies',
      outputTrustHint: 'trusted',
      audienceHint: 'user',
      execute: (input) => {
        const b = getBindings();
        const { plan } = b;
        const stepId = asString(input.stepId);
        const inputTime = asFiniteNumber(input.time);
        const createIfMissing = asBoolean(input.createIfMissing) ?? false;
        const seekToStep = asBoolean(input.seekToStep) ?? true;

        let targetIndex = -1;
        if (stepId) {
          targetIndex = plan.steps.findIndex((s) => s.id === stepId);
        } else if (inputTime !== undefined) {
          targetIndex = plan.steps.findIndex((s) => Math.abs(s.time - inputTime) < 0.05);
        }

        const actorIdSet = new Set(plan.actors.map((a) => a.id));
        const rawActors = isRecord(input.actors) ? input.actors : {};
        const unknownActorIds = Object.keys(rawActors).filter((id) => !actorIdSet.has(id));
        if (unknownActorIds.length > 0) {
          return {
            ok: false,
            errors: [`Unknown actor ID(s): ${unknownActorIds.join(', ')}`],
            warnings: [],
          };
        }

        const rawEasing = asString(input.easing);
        if (rawEasing !== undefined && !VALID_EASINGS.has(rawEasing as EasingType)) {
          return {
            ok: false,
            errors: [`Invalid easing "${rawEasing}". Must be linear, easeInOut, easeOut, or none.`],
            warnings: [],
          };
        }

        let action: 'updated' | 'created' = 'updated';
        let nextSteps: TimelineStep[];
        let finalStepId: string;
        let finalStepTime: number;

        if (targetIndex === -1) {
          if (!createIfMissing || inputTime === undefined) {
            return {
              ok: false,
              errors: [
                'Target step not found. Provide a valid `stepId`, or pass `time` with `createIfMissing: true`.',
              ],
              warnings: [],
            };
          }
          action = 'created';
          finalStepTime = Math.max(0, Math.min(plan.duration, round2(inputTime)));
          const snapshot = evaluateFrame(plan, finalStepTime);
          const seededActors: Record<string, ActorPose> = {};
          for (const [id, ev] of Object.entries(snapshot.actors)) {
            seededActors[id] = {
              x: round2(ev.x),
              y: round2(ev.y),
              facing: Math.round(ev.facing),
              visible: ev.visible,
            };
          }
          finalStepId = stepId?.trim() || `step-${Date.now().toString(36)}`;
          const newStep: TimelineStep = {
            id: finalStepId,
            time: finalStepTime,
            title: asString(input.title)?.trim() || `ステップ (${finalStepTime.toFixed(1)}s)`,
            description: asString(input.description) ?? '',
            easing: (rawEasing as EasingType | undefined) ?? 'easeInOut',
            actors: seededActors,
          };
          nextSteps = [...plan.steps, newStep];
          targetIndex = nextSteps.length - 1;
        } else {
          nextSteps = plan.steps.map((s) => ({ ...s, actors: { ...s.actors } }));
          finalStepId = nextSteps[targetIndex].id;
          finalStepTime = nextSteps[targetIndex].time;
        }

        const targetStep = { ...nextSteps[targetIndex] };
        const mergedActors: Record<string, ActorPose> = { ...targetStep.actors };
        const updatedActorIds: string[] = [];

        const evalAtStep = evaluateFrame(plan, targetStep.time);
        for (const [actorId, poseRaw] of Object.entries(rawActors)) {
          if (!isRecord(poseRaw)) continue;
          const prevPose = mergedActors[actorId] ?? {
            x: round2(evalAtStep.actors[actorId]?.x ?? 0),
            y: round2(evalAtStep.actors[actorId]?.y ?? 0),
            facing: Math.round(evalAtStep.actors[actorId]?.facing ?? 0),
            visible: evalAtStep.actors[actorId]?.visible ?? true,
          };
          const nextPose: ActorPose = { ...prevPose };
          const x = asFiniteNumber(poseRaw.x);
          const y = asFiniteNumber(poseRaw.y);
          const facing = asFiniteNumber(poseRaw.facing);
          const visible = asBoolean(poseRaw.visible);
          if (x !== undefined) nextPose.x = x;
          if (y !== undefined) nextPose.y = y;
          if (facing !== undefined) nextPose.facing = normalizeAngle(facing);
          if (visible !== undefined) nextPose.visible = visible;
          mergedActors[actorId] = nextPose;
          updatedActorIds.push(actorId);
        }

        targetStep.actors = mergedActors;
        const nextTitle = asString(input.title);
        if (nextTitle !== undefined && nextTitle.trim().length > 0) {
          targetStep.title = nextTitle.trim();
        }
        const nextDesc = asString(input.description);
        if (nextDesc !== undefined) {
          targetStep.description = nextDesc;
        }
        if (rawEasing !== undefined) {
          targetStep.easing = rawEasing as EasingType;
        }
        if (isRecord(input.roleNotes)) {
          const nextNotes: Record<string, string> = { ...(targetStep.roleNotes ?? {}) };
          for (const [actorId, note] of Object.entries(input.roleNotes)) {
            if (typeof note === 'string') {
              nextNotes[actorId] = note;
            }
          }
          targetStep.roleNotes = nextNotes;
        }

        nextSteps[targetIndex] = targetStep;
        const candidatePlan: StrategyPlan = {
          ...plan,
          steps: getSortedSteps(nextSteps),
        };

        const validated = validateStrategyPlanDetailed(JSON.stringify(candidatePlan));
        if (!validated.valid || !validated.plan) {
          return {
            ok: false,
            errors: validated.errors,
            warnings: validated.warnings,
          };
        }

        b.updatePlan(validated.plan);
        if (seekToStep) {
          b.setIsPlaying(false);
          b.setCurrentTime(finalStepTime);
        }
        b.showToast(
          action === 'created'
            ? `WebMCP: ${finalStepTime.toFixed(1)}s にステップを追加しました`
            : `WebMCP: ステップ「${targetStep.title}」を更新しました`
        );

        return {
          ok: true,
          action,
          stepId: finalStepId,
          time: finalStepTime,
          updatedActorIds,
          errors: [],
          warnings: validated.warnings,
        };
      },
    },
    {
      name: 'upsert_mechanic',
      title: 'Add or Update Mechanic',
      description:
        'Adds a new MechanicEvent or replaces an existing one with the same `id`. Validates the resulting StrategyPlan before applying to Undo history.',
      inputSchema: {
        type: 'object',
        properties: {
          mechanic: {
            type: 'object',
            description:
              'Complete MechanicEvent object (must include type, startTime, endTime, and type-specific fields; id is auto-generated if omitted).',
          },
        },
        required: ['mechanic'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          mechanicId: { type: 'string' },
          errors: { type: 'array', items: { type: 'string' } },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['ok', 'errors', 'warnings'],
      },
      effectHint: 'modifies',
      outputTrustHint: 'trusted',
      audienceHint: 'user',
      execute: (input) => {
        if (!isRecord(input.mechanic)) {
          return {
            ok: false,
            errors: ['`mechanic` must be a JSON object.'],
            warnings: [],
          };
        }
        const b = getBindings();
        const { plan } = b;
        const rawMechanic: Record<string, unknown> = { ...input.mechanic };
        const mechType = asString(rawMechanic.type) ?? 'mechanic';
        const mechanicId =
          typeof rawMechanic.id === 'string' && rawMechanic.id.trim().length > 0
            ? rawMechanic.id.trim()
            : `${mechType}-${Date.now().toString(36)}`;
        rawMechanic.id = mechanicId;

        const existingIndex = plan.mechanics.findIndex((m) => m.id === mechanicId);
        const action: 'created' | 'updated' = existingIndex >= 0 ? 'updated' : 'created';

        const nextMechanics =
          existingIndex >= 0
            ? plan.mechanics.map((m, i) =>
                i === existingIndex ? (rawMechanic as unknown as MechanicEvent) : m
              )
            : [...plan.mechanics, rawMechanic as unknown as MechanicEvent];

        const candidatePlan: StrategyPlan = {
          ...plan,
          mechanics: nextMechanics,
        };

        const validated = validateStrategyPlanDetailed(JSON.stringify(candidatePlan));
        if (!validated.valid || !validated.plan) {
          return {
            ok: false,
            errors: validated.errors,
            warnings: validated.warnings,
          };
        }

        b.updatePlan(validated.plan);
        b.setSelection({ kind: 'mechanic', ids: [mechanicId] });
        b.showToast(
          action === 'created'
            ? `WebMCP: ギミック「${mechanicId}」を追加しました`
            : `WebMCP: ギミック「${mechanicId}」を更新しました`
        );

        return {
          ok: true,
          action,
          mechanicId,
          errors: [],
          warnings: validated.warnings,
        };
      },
    },
    {
      name: 'delete_mechanic',
      title: 'Delete Mechanic',
      description: 'Deletes a mechanic event by its `mechanicId`. Recorded in Undo history.',
      inputSchema: {
        type: 'object',
        properties: {
          mechanicId: {
            type: 'string',
            description: 'ID of the mechanic event to delete.',
          },
        },
        required: ['mechanicId'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          deletedId: { type: 'string' },
          remainingCount: { type: 'number' },
          error: { type: 'string' },
        },
        required: ['ok'],
      },
      effectHint: 'modifies',
      outputTrustHint: 'trusted',
      audienceHint: 'user',
      execute: (input) => {
        const mechanicId = asString(input.mechanicId)?.trim();
        if (!mechanicId) {
          return { ok: false, error: '`mechanicId` is required.' };
        }
        const b = getBindings();
        const exists = b.plan.mechanics.some((m) => m.id === mechanicId);
        if (!exists) {
          return { ok: false, error: `Mechanic "${mechanicId}" was not found.` };
        }
        const remaining = b.plan.mechanics.filter((m) => m.id !== mechanicId);
        b.updatePlan((prev) => ({
          ...prev,
          mechanics: prev.mechanics.filter((m) => m.id !== mechanicId),
        }));
        b.setSelection(null);
        b.showToast(`WebMCP: ギミック「${mechanicId}」を削除しました`);
        return {
          ok: true,
          deletedId: mechanicId,
          remainingCount: remaining.length,
        };
      },
    },
    {
      name: 'control_playback',
      title: 'Control Playback and View',
      description:
        'Controls timeline playback (play/pause, seek by time or stepId, playbackRate, loop), view/edit mode, focused role actor, arena rotation, and display toggles.',
      inputSchema: {
        type: 'object',
        properties: {
          isPlaying: { type: 'boolean', description: 'Start (true) or pause (false) playback.' },
          time: { type: 'number', description: 'Seek to timestamp in seconds.' },
          stepId: {
            type: 'string',
            description: 'Seek to the timestamp of the specified step ID and pause playback.',
          },
          playbackRate: {
            type: 'number',
            description: 'Playback speed multiplier (clamped to 0.25..4).',
          },
          loop: { type: 'boolean', description: 'Enable or disable looping.' },
          mode: {
            type: 'string',
            enum: ['view', 'edit'],
            description: 'Switch between "view" and "edit" mode.',
          },
          focusActorId: {
            type: ['string', 'null'],
            description: 'Actor ID to focus/highlight, or null/"" to clear focus.',
          },
          rotation: {
            type: 'number',
            description: 'Arena camera rotation in degrees (0=North up, 90=West up, 180=South up, 270=East up).',
          },
          resetViewport: {
            type: 'boolean',
            description: 'When true, resets zoom, pan, and rotation to defaults.',
          },
          showJobNames: { type: 'boolean', description: 'Toggle job abbreviations on player tokens.' },
          showTrajectories: {
            type: 'boolean',
            description: 'Toggle movement trajectory lines on the canvas.',
          },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          state: { type: 'object' },
          error: { type: 'string' },
        },
        required: ['ok'],
      },
      effectHint: 'modifies',
      outputTrustHint: 'trusted',
      audienceHint: 'user',
      execute: (input) => {
        const b = getBindings();
        let nextTime = b.currentTime;
        let nextPlaying = b.isPlaying;
        let nextRate = b.playbackRate;
        let nextLoop = b.loop;
        let nextMode = b.mode;
        let nextFocus = b.focusActorId;
        let nextViewport: ViewportState = { ...b.viewport };
        let nextShowJobNames = b.showJobNames;
        let nextShowTrajectories = b.showTrajectories;

        const stepId = asString(input.stepId);
        if (stepId !== undefined) {
          const step = b.plan.steps.find((s) => s.id === stepId);
          if (!step) {
            return { ok: false, error: `Step "${stepId}" was not found.` };
          }
          nextTime = step.time;
          nextPlaying = false;
          b.setCurrentTime(nextTime);
          b.setIsPlaying(false);
        }

        const time = asFiniteNumber(input.time);
        if (time !== undefined) {
          nextTime = Math.max(0, Math.min(b.plan.duration, round2(time)));
          b.setCurrentTime(nextTime);
        }

        const isPlaying = asBoolean(input.isPlaying);
        if (isPlaying !== undefined) {
          nextPlaying = isPlaying;
          b.setIsPlaying(isPlaying);
        }

        const rate = asFiniteNumber(input.playbackRate);
        if (rate !== undefined) {
          nextRate = Math.max(0.25, Math.min(4, round2(rate)));
          b.setPlaybackRate(nextRate);
        }

        const loop = asBoolean(input.loop);
        if (loop !== undefined) {
          nextLoop = loop;
          b.setLoop(loop);
        }

        const mode = asString(input.mode);
        if (mode !== undefined) {
          if (mode !== 'view' && mode !== 'edit') {
            return { ok: false, error: '`mode` must be "view" or "edit".' };
          }
          nextMode = mode;
          b.setMode(mode);
          if (mode === 'view') {
            b.setSelection(null);
          }
        }

        if ('focusActorId' in input) {
          const rawFocus = input.focusActorId;
          if (rawFocus === null || rawFocus === '') {
            nextFocus = null;
            b.setFocusActorId(null);
          } else if (typeof rawFocus === 'string') {
            if (!b.plan.actors.some((a) => a.id === rawFocus)) {
              return { ok: false, error: `Actor "${rawFocus}" was not found.` };
            }
            nextFocus = rawFocus;
            b.setFocusActorId(rawFocus);
          }
        }

        const resetViewport = asBoolean(input.resetViewport);
        const rotation = asFiniteNumber(input.rotation);
        if (resetViewport) {
          nextViewport = { ...DEFAULT_VIEWPORT };
          if (rotation !== undefined) {
            nextViewport.rotation = normalizeAngle(rotation);
          }
          b.setViewport(nextViewport);
        } else if (rotation !== undefined) {
          nextViewport = { ...nextViewport, rotation: normalizeAngle(rotation) };
          b.setViewport((prev) => ({ ...prev, rotation: normalizeAngle(rotation) }));
        }

        const showJobNames = asBoolean(input.showJobNames);
        if (showJobNames !== undefined) {
          nextShowJobNames = showJobNames;
          b.setShowJobNames(showJobNames);
        }

        const showTrajectories = asBoolean(input.showTrajectories);
        if (showTrajectories !== undefined) {
          nextShowTrajectories = showTrajectories;
          b.setShowTrajectories(showTrajectories);
        }

        return {
          ok: true,
          state: {
            mode: nextMode,
            currentTime: round2(nextTime),
            isPlaying: nextPlaying,
            playbackRate: nextRate,
            loop: nextLoop,
            focusActorId: nextFocus,
            viewport: nextViewport,
            showJobNames: nextShowJobNames,
            showTrajectories: nextShowTrajectories,
          },
        };
      },
    },
    {
      name: 'undo_redo',
      title: 'Undo or Redo Edit',
      description: 'Undoes or redoes the last StrategyPlan edit in the studio history.',
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['undo', 'redo'],
            description: 'History action to perform.',
          },
        },
        required: ['action'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          message: { type: 'string' },
        },
        required: ['ok', 'action', 'message'],
      },
      effectHint: 'modifies',
      outputTrustHint: 'trusted',
      audienceHint: 'user',
      execute: (input) => {
        const action = asString(input.action);
        const b = getBindings();
        if (action === 'undo') {
          if (!b.canUndo) {
            return { ok: false, action: 'undo', message: 'No edit history available to undo.' };
          }
          b.handleUndo();
          return { ok: true, action: 'undo', message: 'Undid the last edit.' };
        }
        if (action === 'redo') {
          if (!b.canRedo) {
            return { ok: false, action: 'redo', message: 'No redo history available.' };
          }
          b.handleRedo();
          return { ok: true, action: 'redo', message: 'Redid the last undone edit.' };
        }
        return {
          ok: false,
          action: action ?? '',
          message: '`action` must be "undo" or "redo".',
        };
      },
    },
  ];
}

/**
 * Registers FF14 Strategy Movie Studio tools via WebMCP when supported by the browser.
 * Completely no-op (zero errors) on unsupported browsers such as Firefox.
 */
export function useWebMcp(bindings: WebMcpAppBindings): void {
  const bindingsRef = useRef<WebMcpAppBindings>(bindings);
  bindingsRef.current = bindings;

  useEffect(() => {
    let handle: { backend: WebMcpBackendKind; dispose: () => void } | null = null;
    try {
      const tools = buildWebMcpTools(() => bindingsRef.current);
      handle = registerWebMcpTools(tools);
    } catch {
      // Defensive guard: never break app startup on any browser
    }

    return () => {
      try {
        handle?.dispose();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, []);
}
