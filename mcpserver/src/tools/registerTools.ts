import fs from 'node:fs/promises';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  DEFAULT_FONT_FAMILY,
  type ActorDefinition,
  type ActorPose,
  type AnnotationShapeKind,
  type ArenaPattern,
  type CanvasAnnotation,
  type EasingType,
  type FieldMarker,
  type MechanicEvent,
  type ShapeAnnotation,
  type StrategyPlan,
  type TextAnnotation,
  type TimelineStep,
} from '../types/strategy.js';
import { DraftStore } from '../engine/draftStore.js';
import {
  angleBetweenPoints,
  calculateFormationPositions,
  calculateKnockbackLanding,
  isPointInCircle,
  normalizeAngle,
  polarToCartesian,
  round2,
} from '../engine/geometry.js';
import { evaluateFrame, getSortedSteps } from '../engine/interpolate.js';
import { renderFrameSvg } from '../engine/svgRenderer.js';
import {
  buildMarkerPreset,
  createStrategyTemplate,
  SAMPLE_STRATEGY,
} from '../engine/templates.js';
import { validateStrategyPlanDetailed } from '../engine/validation.js';

function okJson(payload: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function errorJson(message: string, details?: Record<string, unknown>) {
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({ ok: false, error: message, ...details }, null, 2),
      },
    ],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function resolveRawJsonFromArgs(
  args: {
    json?: string;
    plan?: Record<string, unknown>;
    filePath?: string;
    draftId?: string;
  },
  store: DraftStore
): Promise<{ ok: true; raw: string; source: string } | { ok: false; error: string }> {
  if (typeof args.json === 'string' && args.json.trim().length > 0) {
    return { ok: true, raw: args.json, source: 'json' };
  }
  if (args.plan && isRecord(args.plan)) {
    return { ok: true, raw: JSON.stringify(args.plan), source: 'plan' };
  }
  if (typeof args.filePath === 'string' && args.filePath.trim().length > 0) {
    try {
      const resolved = path.resolve(args.filePath);
      const raw = await fs.readFile(resolved, 'utf8');
      return { ok: true, raw, source: `file:${resolved}` };
    } catch (err) {
      return {
        ok: false,
        error: `Failed to read file "${args.filePath}": ${(err as Error).message}`,
      };
    }
  }
  const draftId = args.draftId ?? 'default';
  const draft = store.get(draftId);
  if (draft) {
    return { ok: true, raw: JSON.stringify(draft), source: `draft:${draftId}` };
  }
  return {
    ok: false,
    error: `No StrategyPlan provided and draft "${draftId}" does not exist. Pass \`json\`, \`plan\`, \`filePath\`, or initialize a draft with \`create_strategy_template\` / \`load_draft\`.`,
  };
}

function summarizePlan(plan: StrategyPlan) {
  const sortedSteps = getSortedSteps(plan.steps);
  return {
    version: plan.version,
    title: plan.title,
    description: plan.description ?? '',
    duration: plan.duration,
    arena: {
      shape: plan.arena.shape,
      radius: plan.arena.radius,
      pattern: plan.arena.pattern,
      markerCount: plan.arena.markers.length,
      markers: plan.arena.markers,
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
      roleNoteCount: Object.keys(s.roleNotes ?? {}).length,
    })),
    mechanics: plan.mechanics.map((m) => ({
      id: m.id,
      type: m.type,
      label: m.label ?? '',
      startTime: m.startTime,
      resolveTime: m.resolveTime ?? null,
      endTime: m.endTime,
    })),
    annotations: (plan.annotations ?? []).map((a) => ({
      id: a.id,
      kind: a.kind,
      x: a.x,
      y: a.y,
      startTime: a.startTime ?? null,
      endTime: a.endTime ?? null,
    })),
  };
}

export function registerTools(server: McpServer, store: DraftStore): void {
  // 1. create_strategy_template
  server.registerTool(
    'create_strategy_template',
    {
      title: 'Create StrategyPlan Template',
      description:
        'Generates a clean, valid StrategyPlan v1.0 JSON template with configurable arena shape/radius/pattern, marker preset, party preset (8man/4man/boss_only), and optional extra bosses/clones. By default also saves it into the server draft store so subsequent editing tools can build on it.',
      inputSchema: {
        title: z.string().optional().describe('Strategy title (default: "新規ストラテジー").'),
        description: z.string().optional().describe('Overall strategy summary.'),
        duration: z.number().positive().optional().describe('Timeline duration in seconds (default: 15).'),
        arenaShape: z.enum(['circle', 'square']).optional().describe('Arena shape (default: "circle").'),
        arenaRadius: z.number().positive().optional().describe('Arena radius or half-side in meters (default: 20).'),
        arenaPattern: z
          .enum(['none', 'grid', 'rings', 'tiles4x4', 'radial8'])
          .optional()
          .describe('Arena floor pattern (defaults to "radial8" for circle, "tiles4x4" for square).'),
        markerPreset: z
          .enum(['none', 'cardinals', 'all8', 'clock_a1b2'])
          .optional()
          .describe('Field marker preset (default: "all8"). "clock_a1b2" places A/1/B/2/C/3/D/4 clockwise from North.'),
        partyPreset: z
          .enum(['8man', '4man', 'boss_only'])
          .optional()
          .describe('Actor preset (default: "8man").'),
        bossName: z.string().optional().describe('Display name for main BOSS actor.'),
        extraBosses: z
          .array(
            z.object({
              id: z.string().min(1),
              name: z.string().min(1),
              color: z.string().optional(),
              radius: z.number().positive().optional(),
            })
          )
          .optional()
          .describe('Additional bosses, clones, mirrors, or adds initialized as hidden at time 0.'),
        loadSample: z
          .boolean()
          .optional()
          .describe('When true, initializes from the full multi-phase Savage demo sample instead of an empty template.'),
        saveToDraft: z
          .boolean()
          .optional()
          .describe('Save the created plan into the draft store (default: true).'),
        draftId: z.string().optional().describe('Draft identifier (default: "default").'),
      },
      annotations: {
        readOnlyHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      const plan = args.loadSample
        ? structuredClone(SAMPLE_STRATEGY)
        : createStrategyTemplate({
            title: args.title,
            description: args.description,
            duration: args.duration,
            arenaShape: args.arenaShape,
            arenaRadius: args.arenaRadius,
            arenaPattern: args.arenaPattern,
            markerPreset: args.markerPreset,
            partyPreset: args.partyPreset,
            bossName: args.bossName,
            extraBosses: args.extraBosses,
          });

      const draftId = args.draftId ?? 'default';
      const saved = args.saveToDraft ?? true;
      if (saved) {
        store.set(plan, draftId);
      }

      return okJson({
        ok: true,
        savedToDraft: saved ? draftId : null,
        summary: summarizePlan(plan),
        plan,
      });
    }
  );

  // 2. validate_strategy_json
  server.registerTool(
    'validate_strategy_json',
    {
      title: 'Validate & Audit StrategyPlan JSON',
      description:
        'Validates a StrategyPlan v1.0 JSON (from `json`, `plan`, `filePath`, or current `draftId`) against the studio schema AND runs FF14 geometric/timing audits (spread AoE overlaps, fixed AoE hits, stack membership, tower player counts, stretch tether distances, moving-at-resolve checks, and arena bounds).',
      inputSchema: {
        json: z.string().optional().describe('Raw StrategyPlan JSON string (Markdown fences are automatically stripped).'),
        plan: z.record(z.string(), z.unknown()).optional().describe('StrategyPlan JSON object.'),
        filePath: z.string().optional().describe('Local path to a StrategyPlan .json file.'),
        draftId: z.string().optional().describe('Draft ID to validate when json/plan/filePath are omitted (default: "default").'),
        checkGeometry: z
          .boolean()
          .optional()
          .describe('Run FF14 geometric/timing audit at mechanic resolve timestamps (default: true).'),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async (args) => {
      const resolved = await resolveRawJsonFromArgs(args, store);
      if (!resolved.ok) return errorJson(resolved.error);

      const res = validateStrategyPlanDetailed(resolved.raw, {
        checkGeometry: args.checkGeometry ?? true,
      });

      return okJson({
        source: resolved.source,
        valid: res.valid,
        errorCount: res.errors.length,
        warningCount: res.warnings.length,
        geometryIssueCount: res.geometryIssues.length,
        errors: res.errors,
        warnings: res.warnings,
        geometryIssues: res.geometryIssues,
        summary: res.plan
          ? {
              title: res.plan.title,
              duration: res.plan.duration,
              arenaShape: res.plan.arena.shape,
              arenaRadius: res.plan.arena.radius,
              actorCount: res.plan.actors.length,
              stepCount: res.plan.steps.length,
              mechanicCount: res.plan.mechanics.length,
              annotationCount: (res.plan.annotations ?? []).length,
            }
          : null,
      });
    }
  );

  // 3. calculate_coordinates
  server.registerTool(
    'calculate_coordinates',
    {
      title: 'Calculate FF14 Arena Coordinates & Formations',
      description:
        'Computes exact FF14 arena coordinates (+X=East, -Y=North, +Y=South, 0deg=North clockwise). Supports mode="polar", mode="between", mode="knockback", and mode="formation" (clock8, light_parties, pairs, grid4x4, boss_uptime, line_spread).',
      inputSchema: {
        mode: z
          .enum(['polar', 'between', 'knockback', 'formation'])
          .describe('Calculation mode.'),
        cx: z.number().optional().describe('Center X (polar/formation, default 0).'),
        cy: z.number().optional().describe('Center Y (polar/formation, default 0).'),
        radius: z.number().optional().describe('Distance/radius in meters (polar/formation).'),
        angleDeg: z.number().optional().describe('Angle in degrees clockwise from North (polar/linear knockback).'),
        x1: z.number().optional().describe('Start X (between mode).'),
        y1: z.number().optional().describe('Start Y (between mode).'),
        x2: z.number().optional().describe('End X (between mode).'),
        y2: z.number().optional().describe('End Y (between mode).'),
        px: z.number().optional().describe('Player X before knockback.'),
        py: z.number().optional().describe('Player Y before knockback.'),
        sx: z.number().optional().describe('Knockback source X (default 0).'),
        sy: z.number().optional().describe('Knockback source Y (default 0).'),
        distance: z.number().positive().optional().describe('Knockback distance in meters.'),
        direction: z.enum(['radial', 'linear']).optional().describe('Knockback direction type (default "radial").'),
        arenaShape: z.enum(['circle', 'square']).optional().describe('Arena shape for knockback fall-off check (default "circle").'),
        arenaRadius: z.number().positive().optional().describe('Arena radius for knockback fall-off check (default 20).'),
        formation: z
          .enum(['clock8', 'light_parties', 'pairs', 'grid4x4', 'boss_uptime', 'line_spread'])
          .optional()
          .describe('Formation preset for mode="formation".'),
        startAngleDeg: z.number().optional().describe('Starting clockwise angle for clock8/pairs (default 0).'),
        actorIds: z.array(z.string()).optional().describe('Custom actor ID order for clock8/line_spread.'),
        splitAxis: z.enum(['east_west', 'north_south']).optional().describe('Axis for light_parties (default "east_west").'),
        groupSpread: z.number().positive().optional().describe('Internal spacing within stack/pair groups (meters).'),
        lineAngleDeg: z.number().optional().describe('Line orientation angle in degrees for line_spread (default 90 = East-West line).'),
        span: z.number().positive().optional().describe('Total line length in meters for line_spread (default 12).'),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async (args) => {
      switch (args.mode) {
        case 'polar': {
          if (args.radius === undefined || args.angleDeg === undefined) {
            return errorJson('mode="polar" requires `radius` and `angleDeg`.');
          }
          const pt = polarToCartesian(args.cx ?? 0, args.cy ?? 0, args.radius, args.angleDeg);
          return okJson({
            ok: true,
            mode: 'polar',
            x: round2(pt.x),
            y: round2(pt.y),
            angleDeg: round2(normalizeAngle(args.angleDeg)),
          });
        }
        case 'between': {
          if (
            args.x1 === undefined ||
            args.y1 === undefined ||
            args.x2 === undefined ||
            args.y2 === undefined
          ) {
            return errorJson('mode="between" requires `x1`, `y1`, `x2`, and `y2`.');
          }
          const distance = Math.hypot(args.x2 - args.x1, args.y2 - args.y1);
          const angleDeg = angleBetweenPoints(args.x1, args.y1, args.x2, args.y2);
          return okJson({
            ok: true,
            mode: 'between',
            distance: round2(distance),
            angleDeg: round2(angleDeg),
          });
        }
        case 'knockback': {
          if (args.px === undefined || args.py === undefined || args.distance === undefined) {
            return errorJson('mode="knockback" requires `px`, `py`, and `distance`.');
          }
          const res = calculateKnockbackLanding({
            px: args.px,
            py: args.py,
            sx: args.sx ?? 0,
            sy: args.sy ?? 0,
            distance: args.distance,
            direction: args.direction,
            angleDeg: args.angleDeg,
            arenaShape: args.arenaShape,
            arenaRadius: args.arenaRadius,
          });
          return okJson({ ok: true, mode: 'knockback', ...res });
        }
        case 'formation': {
          if (!args.formation) {
            return errorJson('mode="formation" requires `formation`.');
          }
          const positions = calculateFormationPositions({
            formation: args.formation,
            radius: args.radius,
            cx: args.cx,
            cy: args.cy,
            startAngleDeg: args.startAngleDeg,
            actorIds: args.actorIds,
            splitAxis: args.splitAxis,
            groupSpread: args.groupSpread,
            lineAngleDeg: args.lineAngleDeg,
            span: args.span,
          });
          return okJson({
            ok: true,
            mode: 'formation',
            formation: args.formation,
            positions,
          });
        }
      }
    }
  );

  // 4. evaluate_frame
  server.registerTool(
    'evaluate_frame',
    {
      title: 'Evaluate Timeline Frame(s)',
      description:
        'Evaluates interpolated actor positions/facing/movement, active mechanics, casts, tower player counts, tether distances, debuffs, and head markers at one or more timestamps.',
      inputSchema: {
        time: z.number().min(0).optional().describe('Single timestamp in seconds.'),
        times: z.array(z.number().min(0)).optional().describe('Multiple timestamps in seconds to evaluate at once.'),
        json: z.string().optional().describe('Raw StrategyPlan JSON string.'),
        plan: z.record(z.string(), z.unknown()).optional().describe('StrategyPlan JSON object.'),
        filePath: z.string().optional().describe('Local StrategyPlan .json file path.'),
        draftId: z.string().optional().describe('Draft ID (default: "default").'),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async (args) => {
      const resolved = await resolveRawJsonFromArgs(args, store);
      if (!resolved.ok) return errorJson(resolved.error);

      const validated = validateStrategyPlanDetailed(resolved.raw, { checkGeometry: false });
      if (!validated.valid || !validated.plan) {
        return errorJson('StrategyPlan is invalid and cannot be evaluated.', {
          errors: validated.errors,
        });
      }

      const plan = validated.plan;
      const requestedTimes =
        args.times && args.times.length > 0
          ? args.times
          : [args.time ?? 0];

      const frames = requestedTimes.map((t) => {
        const clamped = Math.max(0, Math.min(plan.duration, t));
        const ev = evaluateFrame(plan, clamped);
        const players = Object.values(ev.actors).filter(
          (a) => a.def.kind === 'player' && a.visible
        );

        return {
          time: round2(ev.time),
          currentStep: ev.currentStep
            ? {
                id: ev.currentStep.id,
                time: ev.currentStep.time,
                title: ev.currentStep.title,
                description: ev.currentStep.description ?? '',
              }
            : null,
          nextStep: ev.nextStep
            ? {
                id: ev.nextStep.id,
                time: ev.nextStep.time,
                title: ev.nextStep.title,
              }
            : null,
          actors: Object.values(ev.actors).map((a) => ({
            id: a.def.id,
            name: a.def.name,
            kind: a.def.kind,
            x: round2(a.x),
            y: round2(a.y),
            facing: round2(a.facing),
            visible: a.visible,
            isMoving: a.isMoving,
          })),
          activeMechanics: ev.activeMechanics.map((m) => {
            const extra: Record<string, unknown> = {};
            if (m.event.type === 'tower') {
              const tower = m.event;
              const inside = players
                .filter((p) =>
                  isPointInCircle(p.x, p.y, tower.x, tower.y, tower.radius, 0.3)
                )
                .map((p) => p.def.id);
              extra.playersInside = inside;
              extra.count = inside.length;
              extra.requiredCount = tower.requiredCount ?? 1;
              extra.satisfied = inside.length >= (tower.requiredCount ?? 1);
            } else if (m.event.type === 'tether') {
              const fx = m.event.fromActorId
                ? ev.actors[m.event.fromActorId]?.x
                : m.event.fromX;
              const fy = m.event.fromActorId
                ? ev.actors[m.event.fromActorId]?.y
                : m.event.fromY;
              const tx = m.event.toActorId ? ev.actors[m.event.toActorId]?.x : m.event.toX;
              const ty = m.event.toActorId ? ev.actors[m.event.toActorId]?.y : m.event.toY;
              if (
                fx !== undefined &&
                fy !== undefined &&
                tx !== undefined &&
                ty !== undefined
              ) {
                const dist = round2(Math.hypot(tx - fx, ty - fy));
                extra.distance = dist;
                if (m.event.style === 'stretch') {
                  const safe = m.event.safeDistance ?? 14;
                  extra.safeDistance = safe;
                  extra.isSafe = dist >= safe;
                }
              }
            }
            return {
              id: m.event.id,
              type: m.event.type,
              label: m.event.label ?? '',
              progress: round2(m.progress),
              isResolving: m.isResolving,
              remainingSec: round2(m.remainingSec),
              ...extra,
            };
          }),
          activeCasts: ev.activeCasts.map((c) => ({
            ...c,
            progress: round2(c.progress),
            remainingSec: round2(c.remainingSec),
          })),
          debuffsByActor: ev.debuffsByActor,
          headMarkersByActor: ev.headMarkersByActor,
        };
      });

      return okJson({
        ok: true,
        source: resolved.source,
        frames: frames.length === 1 ? frames[0] : frames,
      });
    }
  );

  // 5. inspect_timeline
  server.registerTool(
    'inspect_timeline',
    {
      title: 'Inspect Timeline & Movement Speeds',
      description:
        'Returns a comprehensive structural overview of a StrategyPlan plus per-segment actor movement speeds (flagging unusually fast movements over 10 m/s unless marked as easeOut knockback or none teleport).',
      inputSchema: {
        json: z.string().optional().describe('Raw StrategyPlan JSON string.'),
        plan: z.record(z.string(), z.unknown()).optional().describe('StrategyPlan JSON object.'),
        filePath: z.string().optional().describe('Local StrategyPlan .json file path.'),
        draftId: z.string().optional().describe('Draft ID (default: "default").'),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async (args) => {
      const resolved = await resolveRawJsonFromArgs(args, store);
      if (!resolved.ok) return errorJson(resolved.error);

      const validated = validateStrategyPlanDetailed(resolved.raw, { checkGeometry: true });
      if (!validated.valid || !validated.plan) {
        return errorJson('StrategyPlan is invalid.', { errors: validated.errors });
      }

      const plan = validated.plan;
      const sortedSteps = getSortedSteps(plan.steps);
      const speedAlerts: Array<{
        fromStepId: string;
        toStepId: string;
        dt: number;
        actorId: string;
        distance: number;
        speedMps: number;
        easing: string;
      }> = [];

      const totalDistanceByActor: Record<string, number> = {};
      for (const a of plan.actors) {
        totalDistanceByActor[a.id] = 0;
      }

      for (let i = 0; i < sortedSteps.length - 1; i++) {
        const sA = sortedSteps[i];
        const sB = sortedSteps[i + 1];
        const dt = sB.time - sA.time;
        const easing = sB.easing ?? 'easeInOut';
        if (easing === 'none' || dt <= 0) continue;

        const frameA = evaluateFrame(plan, sA.time);
        const frameB = evaluateFrame(plan, sB.time);
        for (const actor of plan.actors) {
          if (actor.kind !== 'player') continue;
          const pA = frameA.actors[actor.id];
          const pB = frameB.actors[actor.id];
          if (!pA || !pB || !pA.visible || !pB.visible) continue;
          const dist = Math.hypot(pB.x - pA.x, pB.y - pA.y);
          totalDistanceByActor[actor.id] = round2((totalDistanceByActor[actor.id] ?? 0) + dist);
          const speed = dist / dt;
          if (speed > 10 && easing !== 'easeOut') {
            speedAlerts.push({
              fromStepId: sA.id,
              toStepId: sB.id,
              dt: round2(dt),
              actorId: actor.id,
              distance: round2(dist),
              speedMps: round2(speed),
              easing,
            });
          }
        }
      }

      return okJson({
        ok: true,
        source: resolved.source,
        overview: summarizePlan(plan),
        totalDistanceByActor,
        speedAlerts,
        warnings: validated.warnings,
        geometryIssues: validated.geometryIssues,
      });
    }
  );

  // 6. load_draft
  server.registerTool(
    'load_draft',
    {
      title: 'Load StrategyPlan into Draft',
      description:
        'Loads and validates an existing StrategyPlan JSON (from string, object, or local file path) into the in-memory draft store for iterative editing.',
      inputSchema: {
        json: z.string().optional().describe('Raw StrategyPlan JSON string.'),
        plan: z.record(z.string(), z.unknown()).optional().describe('StrategyPlan JSON object.'),
        filePath: z.string().optional().describe('Local path to a .json file to load.'),
        draftId: z.string().optional().describe('Target draft identifier (default: "default").'),
      },
      annotations: {
        readOnlyHint: false,
        idempotentHint: true,
      },
    },
    async (args) => {
      if (!args.json && !args.plan && !args.filePath) {
        return errorJson('Provide `json`, `plan`, or `filePath` to load into the draft.');
      }
      const resolved = await resolveRawJsonFromArgs(args, store);
      if (!resolved.ok) return errorJson(resolved.error);

      const validated = validateStrategyPlanDetailed(resolved.raw, { checkGeometry: true });
      if (!validated.valid || !validated.plan) {
        return errorJson('Cannot load invalid StrategyPlan JSON.', {
          errors: validated.errors,
          warnings: validated.warnings,
        });
      }

      const draftId = args.draftId ?? 'default';
      store.set(validated.plan, draftId);

      return okJson({
        ok: true,
        draftId,
        source: resolved.source,
        summary: summarizePlan(validated.plan),
        warnings: validated.warnings,
        geometryIssues: validated.geometryIssues,
      });
    }
  );

  // 7. get_draft
  server.registerTool(
    'get_draft',
    {
      title: 'Get Current Draft JSON or List Drafts',
      description:
        'Retrieves the current StrategyPlan draft as a compact overview or full StrategyPlan v1.0 JSON, or lists all active drafts in memory.',
      inputSchema: {
        draftId: z.string().optional().describe('Draft identifier (default: "default").'),
        format: z
          .enum(['full', 'overview', 'list'])
          .optional()
          .describe('"full" (default) returns the complete StrategyPlan JSON, "overview" returns a compact summary, "list" lists all stored drafts.'),
        stripImages: z
          .boolean()
          .optional()
          .describe('When true (default), omits large inline backgroundImage data URLs.'),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async (args) => {
      const format = args.format ?? 'full';
      if (format === 'list') {
        return okJson({ ok: true, drafts: store.list() });
      }
      const draftId = args.draftId ?? 'default';
      const plan = store.get(draftId);
      if (!plan) {
        return errorJson(
          `Draft "${draftId}" not found. Create one with \`create_strategy_template\` or \`load_draft\`.`,
          { availableDrafts: store.list().map((d) => d.draftId) }
        );
      }
      if (format === 'overview') {
        return okJson({ ok: true, draftId, overview: summarizePlan(plan) });
      }

      const stripImages = args.stripImages ?? true;
      let imageStripped = false;
      if (
        stripImages &&
        typeof plan.arena.backgroundImage === 'string' &&
        plan.arena.backgroundImage.length > 200
      ) {
        plan.arena = { ...plan.arena, backgroundImage: undefined };
        imageStripped = true;
      }

      return okJson({
        ok: true,
        draftId,
        imageStripped,
        plan,
      });
    }
  );

  // 8. update_plan_settings
  server.registerTool(
    'update_plan_settings',
    {
      title: 'Update Plan Metadata, Arena, and Actors',
      description:
        'Updates top-level metadata (title, description, duration), arena configuration (shape, radius, pattern, markers or markerPreset), and/or upserts actors in a draft.',
      inputSchema: {
        draftId: z.string().optional().describe('Draft ID (default: "default").'),
        title: z.string().min(1).optional().describe('New strategy title.'),
        description: z.string().optional().describe('New strategy description.'),
        duration: z.number().positive().optional().describe('New total duration in seconds.'),
        arena: z
          .object({
            shape: z.enum(['circle', 'square']).optional(),
            radius: z.number().positive().optional(),
            pattern: z.enum(['none', 'grid', 'rings', 'tiles4x4', 'radial8']).optional(),
            backgroundImage: z.string().optional(),
            backgroundOpacity: z.number().min(0).max(1).optional(),
            markerPreset: z.enum(['none', 'cardinals', 'all8', 'clock_a1b2']).optional(),
            markers: z
              .array(
                z.object({
                  id: z.string().min(1),
                  label: z.string().min(1),
                  x: z.number(),
                  y: z.number(),
                  shape: z.enum(['circle', 'square']),
                  color: z.string().min(1),
                })
              )
              .optional(),
          })
          .optional()
          .describe('Partial arena settings to update.'),
        upsertActors: z
          .array(
            z.object({
              id: z.string().min(1),
              name: z.string().min(1),
              kind: z.enum(['player', 'boss']),
              role: z.enum(['tank', 'healer', 'dps']).optional(),
              job: z.string().optional(),
              color: z.string().optional(),
              radius: z.number().positive().optional(),
              initialPose: z
                .object({
                  x: z.number(),
                  y: z.number(),
                  facing: z.number().optional(),
                  visible: z.boolean().optional(),
                })
                .optional()
                .describe('Optional initial pose to set in the earliest step for newly added actors.'),
            })
          )
          .optional()
          .describe('Actors to add or update by id.'),
      },
      annotations: {
        readOnlyHint: false,
      },
    },
    async (args) => {
      const draftId = args.draftId ?? 'default';
      const plan = store.getOrCreate(draftId);

      if (args.title !== undefined) plan.title = args.title.trim();
      if (args.description !== undefined) plan.description = args.description;
      if (args.duration !== undefined) plan.duration = args.duration;

      if (args.arena) {
        if (args.arena.shape !== undefined) plan.arena.shape = args.arena.shape;
        if (args.arena.radius !== undefined) plan.arena.radius = args.arena.radius;
        if (args.arena.pattern !== undefined) {
          plan.arena.pattern = args.arena.pattern as ArenaPattern;
        }
        if (args.arena.backgroundImage !== undefined) {
          plan.arena.backgroundImage = args.arena.backgroundImage || undefined;
        }
        if (args.arena.backgroundOpacity !== undefined) {
          plan.arena.backgroundOpacity = args.arena.backgroundOpacity;
        }
        if (args.arena.markers !== undefined) {
          plan.arena.markers = args.arena.markers as FieldMarker[];
        } else if (args.arena.markerPreset !== undefined) {
          plan.arena.markers = buildMarkerPreset(args.arena.markerPreset, plan.arena.radius);
        }
      }

      if (args.upsertActors && args.upsertActors.length > 0) {
        const sortedSteps = getSortedSteps(plan.steps);
        const firstStepId = sortedSteps[0]?.id;

        for (const incoming of args.upsertActors) {
          const def: ActorDefinition = {
            id: incoming.id,
            name: incoming.name,
            kind: incoming.kind,
            role: incoming.role,
            job: incoming.job,
            color: incoming.color,
            radius: incoming.radius,
          };
          const idx = plan.actors.findIndex((a) => a.id === def.id);
          if (idx >= 0) {
            plan.actors[idx] = { ...plan.actors[idx], ...def };
          } else {
            plan.actors.push(def);
          }
          if (incoming.initialPose && firstStepId) {
            const firstStep = plan.steps.find((s) => s.id === firstStepId);
            if (firstStep) {
              firstStep.actors[def.id] = {
                x: incoming.initialPose.x,
                y: incoming.initialPose.y,
                facing: incoming.initialPose.facing,
                visible: incoming.initialPose.visible,
              };
            }
          }
        }
      }

      const validated = validateStrategyPlanDetailed(JSON.stringify(plan), {
        checkGeometry: false,
      });
      if (!validated.valid || !validated.plan) {
        return errorJson('Updated settings failed validation.', {
          errors: validated.errors,
          warnings: validated.warnings,
        });
      }

      store.set(validated.plan, draftId);
      return okJson({
        ok: true,
        draftId,
        summary: summarizePlan(validated.plan),
        warnings: validated.warnings,
      });
    }
  );

  // 9. upsert_step
  server.registerTool(
    'upsert_step',
    {
      title: 'Add or Update Timeline Step',
      description:
        'Adds a new TimelineStep or updates an existing step (matched by `stepId` or `time`). New steps can automatically seed actor poses from the interpolated frame at `time` (default) or copy the previous step so you only specify actors that move.',
      inputSchema: {
        draftId: z.string().optional().describe('Draft ID (default: "default").'),
        stepId: z.string().optional().describe('Step ID to update or assign to a newly created step.'),
        time: z.number().min(0).optional().describe('Timestamp in seconds. Required when creating a new step.'),
        title: z.string().optional().describe('Step title.'),
        description: z.string().optional().describe('Step explanation text.'),
        easing: z
          .enum(['linear', 'easeInOut', 'easeOut', 'none'])
          .optional()
          .describe('Easing applied to movement arriving at this step.'),
        actors: z
          .record(
            z.string(),
            z.object({
              x: z.number().optional(),
              y: z.number().optional(),
              facing: z.number().optional(),
              visible: z.boolean().optional(),
            })
          )
          .optional()
          .describe('Map of actorId -> partial pose { x?, y?, facing?, visible? } to merge into the step.'),
        roleNotes: z
          .record(z.string(), z.string())
          .optional()
          .describe('Map of actorId -> short role tip to merge into step.roleNotes.'),
        seedMode: z
          .enum(['interpolated', 'previous', 'none'])
          .optional()
          .describe('How to initialize unspecified actors when creating a new step (default: "interpolated").'),
        autoExtendDuration: z
          .boolean()
          .optional()
          .describe('Automatically extend plan.duration if step time exceeds current duration (default: true).'),
      },
      annotations: {
        readOnlyHint: false,
      },
    },
    async (args) => {
      const draftId = args.draftId ?? 'default';
      const plan = store.getOrCreate(draftId);

      const actorIdSet = new Set(plan.actors.map((a) => a.id));
      if (args.actors) {
        const unknown = Object.keys(args.actors).filter((id) => !actorIdSet.has(id));
        if (unknown.length > 0) {
          return errorJson(`Unknown actor ID(s): ${unknown.join(', ')}`, {
            knownActorIds: Array.from(actorIdSet),
          });
        }
      }

      let targetIdx = -1;
      if (args.stepId) {
        targetIdx = plan.steps.findIndex((s) => s.id === args.stepId);
      }
      if (targetIdx === -1 && args.time !== undefined) {
        targetIdx = plan.steps.findIndex((s) => Math.abs(s.time - args.time!) < 0.001);
      }

      let action: 'created' | 'updated' = 'updated';
      let targetStep: TimelineStep;

      if (targetIdx === -1) {
        if (args.time === undefined) {
          return errorJson('`time` is required when creating a new step.');
        }
        action = 'created';
        const stepTime = round2(args.time);
        const seedMode = args.seedMode ?? 'interpolated';
        const seededActors: Record<string, ActorPose> = {};

        if (seedMode === 'interpolated') {
          const snapshot = evaluateFrame(plan, Math.min(plan.duration, stepTime));
          for (const [id, ev] of Object.entries(snapshot.actors)) {
            seededActors[id] = {
              x: round2(ev.x),
              y: round2(ev.y),
              facing: Math.round(ev.facing),
              visible: ev.visible,
            };
          }
        } else if (seedMode === 'previous') {
          const sorted = getSortedSteps(plan.steps);
          const prev = [...sorted].reverse().find((s) => s.time <= stepTime);
          if (prev) {
            for (const [id, pose] of Object.entries(prev.actors)) {
              seededActors[id] = { ...pose };
            }
          }
        }

        const newId = args.stepId?.trim() || `step-${plan.steps.length}`;
        targetStep = {
          id: newId,
          time: stepTime,
          title: args.title?.trim() || `ステップ (${stepTime.toFixed(1)}s)`,
          description: args.description ?? '',
          easing: (args.easing as EasingType | undefined) ?? 'easeInOut',
          actors: seededActors,
        };
        plan.steps.push(targetStep);
      } else {
        targetStep = plan.steps[targetIdx];
        if (args.time !== undefined) targetStep.time = round2(args.time);
        if (args.title !== undefined && args.title.trim()) targetStep.title = args.title.trim();
        if (args.description !== undefined) targetStep.description = args.description;
        if (args.easing !== undefined) targetStep.easing = args.easing;
      }

      if (args.actors) {
        const evalSnap = evaluateFrame(plan, Math.min(plan.duration, targetStep.time));
        for (const [actorId, partial] of Object.entries(args.actors)) {
          const base: ActorPose = targetStep.actors[actorId] ?? {
            x: round2(evalSnap.actors[actorId]?.x ?? 0),
            y: round2(evalSnap.actors[actorId]?.y ?? 0),
            facing: Math.round(evalSnap.actors[actorId]?.facing ?? 0),
            visible: evalSnap.actors[actorId]?.visible ?? true,
          };
          const next: ActorPose = { ...base };
          if (partial.x !== undefined) next.x = round2(partial.x);
          if (partial.y !== undefined) next.y = round2(partial.y);
          if (partial.facing !== undefined) next.facing = round2(normalizeAngle(partial.facing));
          if (partial.visible !== undefined) next.visible = partial.visible;
          targetStep.actors[actorId] = next;
        }
      }

      if (args.roleNotes) {
        targetStep.roleNotes = {
          ...(targetStep.roleNotes ?? {}),
          ...args.roleNotes,
        };
      }

      if ((args.autoExtendDuration ?? true) && targetStep.time > plan.duration) {
        plan.duration = round2(targetStep.time);
      }

      plan.steps = getSortedSteps(plan.steps);

      const validated = validateStrategyPlanDetailed(JSON.stringify(plan), {
        checkGeometry: false,
      });
      if (!validated.valid || !validated.plan) {
        return errorJson('Step update failed validation.', {
          errors: validated.errors,
          warnings: validated.warnings,
        });
      }

      store.set(validated.plan, draftId);
      return okJson({
        ok: true,
        draftId,
        action,
        step: targetStep,
        stepCount: validated.plan.steps.length,
        duration: validated.plan.duration,
        warnings: validated.warnings,
      });
    }
  );

  // 10. upsert_mechanics
  server.registerTool(
    'upsert_mechanics',
    {
      title: 'Add or Update Mechanic Event(s)',
      description:
        'Adds or replaces one or more MechanicEvent objects (cast, aoe_circle, aoe_donut, aoe_cone, aoe_line, aoe_cross, stack, tower, tether, knockback, debuff, head_marker) in the draft by `id`. Validates the resulting plan before saving.',
      inputSchema: {
        draftId: z.string().optional().describe('Draft ID (default: "default").'),
        mechanics: z
          .array(z.record(z.string(), z.unknown()))
          .min(1)
          .describe('Array of MechanicEvent objects. Missing `id` values are auto-generated.'),
        autoExtendDuration: z
          .boolean()
          .optional()
          .describe('Automatically extend plan.duration if any mechanic endTime exceeds duration (default: true).'),
      },
      annotations: {
        readOnlyHint: false,
      },
    },
    async (args) => {
      const draftId = args.draftId ?? 'default';
      const plan = store.getOrCreate(draftId);

      const results: Array<{ id: string; action: 'created' | 'updated'; type: string }> = [];
      let maxEndTime = plan.duration;

      for (let i = 0; i < args.mechanics.length; i++) {
        const raw = { ...args.mechanics[i] };
        const typeStr = typeof raw.type === 'string' ? raw.type : 'mechanic';
        const id =
          typeof raw.id === 'string' && raw.id.trim().length > 0
            ? raw.id.trim()
            : `${typeStr}-${plan.mechanics.length + i + 1}`;
        raw.id = id;

        if (typeof raw.endTime === 'number' && Number.isFinite(raw.endTime)) {
          maxEndTime = Math.max(maxEndTime, raw.endTime);
        }

        const idx = plan.mechanics.findIndex((m) => m.id === id);
        if (idx >= 0) {
          plan.mechanics[idx] = raw as unknown as MechanicEvent;
          results.push({ id, action: 'updated', type: typeStr });
        } else {
          plan.mechanics.push(raw as unknown as MechanicEvent);
          results.push({ id, action: 'created', type: typeStr });
        }
      }

      if ((args.autoExtendDuration ?? true) && maxEndTime > plan.duration) {
        plan.duration = round2(maxEndTime);
      }

      const validated = validateStrategyPlanDetailed(JSON.stringify(plan), {
        checkGeometry: true,
      });
      if (!validated.valid || !validated.plan) {
        return errorJson('Mechanic validation failed; draft was not modified.', {
          errors: validated.errors,
          warnings: validated.warnings,
        });
      }

      store.set(validated.plan, draftId);
      return okJson({
        ok: true,
        draftId,
        upserted: results,
        mechanicCount: validated.plan.mechanics.length,
        duration: validated.plan.duration,
        warnings: validated.warnings,
        geometryIssues: validated.geometryIssues,
      });
    }
  );

  // 11. upsert_annotations
  server.registerTool(
    'upsert_annotations',
    {
      title: 'Add or Update Canvas Annotation(s)',
      description:
        'Adds or updates shape or text annotations on the arena canvas in the draft, automatically filling sensible defaults (fontFamily, strokeWidth, fillOpacity, rotation, color).',
      inputSchema: {
        draftId: z.string().optional().describe('Draft ID (default: "default").'),
        annotations: z
          .array(
            z.object({
              id: z.string().optional(),
              kind: z.enum(['shape', 'text']),
              x: z.number(),
              y: z.number(),
              rotation: z.number().optional(),
              color: z.string().optional(),
              opacity: z.number().min(0).max(1).optional(),
              startTime: z.number().min(0).optional(),
              endTime: z.number().min(0).optional(),
              // shape fields
              shape: z
                .enum(['circle', 'triangle', 'square', 'arrow', 'line', 'diamond', 'cross'])
                .optional(),
              width: z.number().positive().optional(),
              height: z.number().positive().optional(),
              fillColor: z.string().optional(),
              fillOpacity: z.number().min(0).max(1).optional(),
              strokeWidth: z.number().positive().optional(),
              dashed: z.boolean().optional(),
              // text fields
              text: z.string().optional(),
              fontFamily: z.string().optional(),
              fontSize: z.number().positive().optional(),
              fontWeight: z.enum(['normal', 'bold']).optional(),
              backgroundColor: z.string().optional(),
              backgroundOpacity: z.number().min(0).max(1).optional(),
            })
          )
          .min(1),
      },
      annotations: {
        readOnlyHint: false,
      },
    },
    async (args) => {
      const draftId = args.draftId ?? 'default';
      const plan = store.getOrCreate(draftId);
      const list: CanvasAnnotation[] = [...(plan.annotations ?? [])];
      const results: Array<{ id: string; action: 'created' | 'updated'; kind: string }> = [];

      for (let i = 0; i < args.annotations.length; i++) {
        const item = args.annotations[i];
        const id = item.id?.trim() || `ann-${item.kind}-${list.length + i + 1}`;

        let normalized: CanvasAnnotation;
        if (item.kind === 'shape') {
          const shape: AnnotationShapeKind = item.shape ?? 'square';
          const isLinear = shape === 'arrow' || shape === 'line';
          const color = item.color ?? (shape === 'cross' ? '#f43f5e' : '#38bdf8');
          const shapeAnn: ShapeAnnotation = {
            id,
            kind: 'shape',
            shape,
            x: round2(item.x),
            y: round2(item.y),
            width: item.width ?? (isLinear ? 2.4 : 6),
            height: item.height ?? (isLinear ? 8 : 6),
            rotation: item.rotation ?? (shape === 'arrow' ? 90 : 0),
            color,
            fillColor: item.fillColor ?? color,
            fillOpacity:
              item.fillOpacity ??
              (shape === 'arrow' ? 0.85 : isLinear || shape === 'cross' ? 0 : 0.18),
            strokeWidth: item.strokeWidth ?? 0.35,
            dashed: item.dashed ?? false,
            opacity: item.opacity ?? 1,
            startTime: item.startTime,
            endTime: item.endTime,
          };
          normalized = shapeAnn;
        } else {
          if (!item.text || !item.text.trim()) {
            return errorJson(`Text annotation "${id}" requires non-empty \`text\`.`);
          }
          const textAnn: TextAnnotation = {
            id,
            kind: 'text',
            x: round2(item.x),
            y: round2(item.y),
            rotation: item.rotation ?? 0,
            text: item.text,
            fontFamily: item.fontFamily ?? DEFAULT_FONT_FAMILY,
            fontSize: item.fontSize ?? 18,
            fontWeight: item.fontWeight ?? 'bold',
            color: item.color ?? '#f8fafc',
            backgroundColor: item.backgroundColor ?? '#0f172a',
            backgroundOpacity: item.backgroundOpacity ?? 0.72,
            opacity: item.opacity ?? 1,
            startTime: item.startTime,
            endTime: item.endTime,
          };
          normalized = textAnn;
        }

        const idx = list.findIndex((a) => a.id === id);
        if (idx >= 0) {
          list[idx] = normalized;
          results.push({ id, action: 'updated', kind: item.kind });
        } else {
          list.push(normalized);
          results.push({ id, action: 'created', kind: item.kind });
        }
      }

      plan.annotations = list;
      const validated = validateStrategyPlanDetailed(JSON.stringify(plan), {
        checkGeometry: false,
      });
      if (!validated.valid || !validated.plan) {
        return errorJson('Annotation validation failed; draft was not modified.', {
          errors: validated.errors,
        });
      }

      store.set(validated.plan, draftId);
      return okJson({
        ok: true,
        draftId,
        upserted: results,
        annotationCount: (validated.plan.annotations ?? []).length,
      });
    }
  );

  // 12. delete_items
  server.registerTool(
    'delete_items',
    {
      title: 'Delete Items from Draft',
      description:
        'Deletes steps, mechanics, annotations, actors, or field markers by ID from a draft.',
      inputSchema: {
        draftId: z.string().optional().describe('Draft ID (default: "default").'),
        stepIds: z.array(z.string()).optional().describe('Step IDs to remove (at least 1 step must remain).'),
        mechanicIds: z.array(z.string()).optional().describe('Mechanic IDs to remove.'),
        annotationIds: z.array(z.string()).optional().describe('Annotation IDs to remove.'),
        actorIds: z.array(z.string()).optional().describe('Actor IDs to remove (also removes their poses from steps).'),
        markerIds: z.array(z.string()).optional().describe('Field marker IDs to remove.'),
      },
      annotations: {
        readOnlyHint: false,
      },
    },
    async (args) => {
      const draftId = args.draftId ?? 'default';
      const plan = store.get(draftId);
      if (!plan) {
        return errorJson(`Draft "${draftId}" not found.`);
      }

      const deleted: Record<string, string[]> = {
        steps: [],
        mechanics: [],
        annotations: [],
        actors: [],
        markers: [],
      };

      if (args.stepIds && args.stepIds.length > 0) {
        const delSet = new Set(args.stepIds);
        const kept = plan.steps.filter((s) => {
          if (delSet.has(s.id)) {
            deleted.steps.push(s.id);
            return false;
          }
          return true;
        });
        if (kept.length === 0) {
          return errorJson('Cannot delete all steps; at least 1 step must remain.');
        }
        plan.steps = kept;
      }

      if (args.mechanicIds && args.mechanicIds.length > 0) {
        const delSet = new Set(args.mechanicIds);
        plan.mechanics = plan.mechanics.filter((m) => {
          if (delSet.has(m.id)) {
            deleted.mechanics.push(m.id);
            return false;
          }
          return true;
        });
      }

      if (args.annotationIds && args.annotationIds.length > 0 && plan.annotations) {
        const delSet = new Set(args.annotationIds);
        plan.annotations = plan.annotations.filter((a) => {
          if (delSet.has(a.id)) {
            deleted.annotations.push(a.id);
            return false;
          }
          return true;
        });
      }

      if (args.markerIds && args.markerIds.length > 0) {
        const delSet = new Set(args.markerIds);
        plan.arena.markers = plan.arena.markers.filter((mk) => {
          if (delSet.has(mk.id)) {
            deleted.markers.push(mk.id);
            return false;
          }
          return true;
        });
      }

      if (args.actorIds && args.actorIds.length > 0) {
        const delSet = new Set(args.actorIds);
        const kept = plan.actors.filter((a) => {
          if (delSet.has(a.id)) {
            deleted.actors.push(a.id);
            return false;
          }
          return true;
        });
        if (kept.length === 0) {
          return errorJson('Cannot delete all actors; at least 1 actor must remain.');
        }
        plan.actors = kept;
        for (const step of plan.steps) {
          for (const id of delSet) {
            delete step.actors[id];
            if (step.roleNotes) delete step.roleNotes[id];
          }
        }
      }

      const validated = validateStrategyPlanDetailed(JSON.stringify(plan), {
        checkGeometry: false,
      });
      if (!validated.valid || !validated.plan) {
        return errorJson('Deletion would leave the StrategyPlan invalid (e.g. dangling actor references in mechanics).', {
          errors: validated.errors,
        });
      }

      store.set(validated.plan, draftId);
      return okJson({
        ok: true,
        draftId,
        deleted,
        summary: summarizePlan(validated.plan),
      });
    }
  );

  // 13. shift_timeline
  server.registerTool(
    'shift_timeline',
    {
      title: 'Shift Timeline Timestamps',
      description:
        'Shifts timestamps of steps, mechanics, and annotations at or after `fromTime` by `deltaSeconds` (positive to insert pause/delay, negative to tighten). Automatically updates `duration` as needed.',
      inputSchema: {
        draftId: z.string().optional().describe('Draft ID (default: "default").'),
        fromTime: z.number().min(0).describe('Only shift events at or after this timestamp (seconds).'),
        deltaSeconds: z.number().describe('Seconds to add (can be negative, clamped at 0).'),
        adjustDuration: z
          .boolean()
          .optional()
          .describe('Also shift plan.duration by deltaSeconds (default: true).'),
      },
      annotations: {
        readOnlyHint: false,
      },
    },
    async (args) => {
      const draftId = args.draftId ?? 'default';
      const plan = store.get(draftId);
      if (!plan) {
        return errorJson(`Draft "${draftId}" not found.`);
      }

      const eps = 1e-6;
      const shift = (t: number) => Math.max(0, round2(t + args.deltaSeconds));
      let shiftedSteps = 0;
      let shiftedMechanics = 0;
      let shiftedAnnotations = 0;

      for (const step of plan.steps) {
        if (step.time >= args.fromTime - eps) {
          step.time = shift(step.time);
          shiftedSteps += 1;
        }
      }
      plan.steps = getSortedSteps(plan.steps);

      for (const m of plan.mechanics) {
        let changed = false;
        if (m.startTime >= args.fromTime - eps) {
          m.startTime = shift(m.startTime);
          changed = true;
        }
        if (m.resolveTime !== undefined && m.resolveTime >= args.fromTime - eps) {
          m.resolveTime = shift(m.resolveTime);
          changed = true;
        }
        if (m.endTime >= args.fromTime - eps) {
          m.endTime = shift(m.endTime);
          changed = true;
        }
        if (m.endTime < m.startTime) m.endTime = m.startTime;
        if (changed) shiftedMechanics += 1;
      }

      for (const ann of plan.annotations ?? []) {
        let changed = false;
        if (ann.startTime !== undefined && ann.startTime >= args.fromTime - eps) {
          ann.startTime = shift(ann.startTime);
          changed = true;
        }
        if (ann.endTime !== undefined && ann.endTime >= args.fromTime - eps) {
          ann.endTime = shift(ann.endTime);
          changed = true;
        }
        if (changed) shiftedAnnotations += 1;
      }

      if (args.adjustDuration ?? true) {
        const maxStep = Math.max(0, ...plan.steps.map((s) => s.time));
        const maxMech = Math.max(0, ...plan.mechanics.map((m) => m.endTime));
        plan.duration = Math.max(
          1,
          round2(Math.max(plan.duration + args.deltaSeconds, maxStep, maxMech))
        );
      }

      const validated = validateStrategyPlanDetailed(JSON.stringify(plan), {
        checkGeometry: false,
      });
      if (!validated.valid || !validated.plan) {
        return errorJson('Timeline shift produced an invalid StrategyPlan.', {
          errors: validated.errors,
        });
      }

      store.set(validated.plan, draftId);
      return okJson({
        ok: true,
        draftId,
        shiftedSteps,
        shiftedMechanics,
        shiftedAnnotations,
        duration: validated.plan.duration,
        warnings: validated.warnings,
      });
    }
  );

  // 14. export_strategy_file
  server.registerTool(
    'export_strategy_file',
    {
      title: 'Export Validated StrategyPlan JSON to File',
      description:
        'Validates a StrategyPlan (from draft, json string, or object) and writes formatted JSON to a local file path that can be directly imported into FF14 Strategy Movie Studio.',
      inputSchema: {
        outputPath: z.string().min(1).describe('Destination .json file path.'),
        draftId: z.string().optional().describe('Draft ID to export (default: "default").'),
        json: z.string().optional().describe('Optional raw JSON string to export instead of a draft.'),
        plan: z.record(z.string(), z.unknown()).optional().describe('Optional plan object to export instead of a draft.'),
        pretty: z.boolean().optional().describe('Pretty-print JSON with 2-space indentation (default: true).'),
      },
      annotations: {
        readOnlyHint: false,
      },
    },
    async (args) => {
      const resolved = await resolveRawJsonFromArgs(args, store);
      if (!resolved.ok) return errorJson(resolved.error);

      const validated = validateStrategyPlanDetailed(resolved.raw, { checkGeometry: true });
      if (!validated.valid || !validated.plan) {
        return errorJson('Cannot export invalid StrategyPlan JSON.', {
          errors: validated.errors,
          warnings: validated.warnings,
        });
      }

      const absPath = path.resolve(args.outputPath);
      await fs.mkdir(path.dirname(absPath), { recursive: true });
      const content =
        (args.pretty ?? true)
          ? `${JSON.stringify(validated.plan, null, 2)}\n`
          : JSON.stringify(validated.plan);
      await fs.writeFile(absPath, content, 'utf8');

      return okJson({
        ok: true,
        outputPath: absPath,
        bytes: Buffer.byteLength(content, 'utf8'),
        title: validated.plan.title,
        warnings: validated.warnings,
        geometryIssues: validated.geometryIssues,
      });
    }
  );

  // 15. render_frame_svg
  server.registerTool(
    'render_frame_svg',
    {
      title: 'Render Arena Frame Preview as SVG',
      description:
        'Renders a standalone SVG snapshot of the arena, markers, active mechanics, annotations, and actors at a given timestamp. Optionally writes the SVG to a file path for visual verification.',
      inputSchema: {
        time: z.number().min(0).describe('Timestamp in seconds to render.'),
        draftId: z.string().optional().describe('Draft ID (default: "default").'),
        json: z.string().optional().describe('Optional raw StrategyPlan JSON string.'),
        plan: z.record(z.string(), z.unknown()).optional().describe('Optional StrategyPlan object.'),
        filePath: z.string().optional().describe('Optional local StrategyPlan .json file path.'),
        sizePx: z.number().int().min(240).max(2048).optional().describe('SVG width/height in pixels (default: 720).'),
        showCoordinates: z.boolean().optional().describe('Overlay (x, y) coordinates below player tokens (default: false).'),
        outputPath: z.string().optional().describe('Optional file path to save the rendered .svg image.'),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async (args) => {
      const resolved = await resolveRawJsonFromArgs(args, store);
      if (!resolved.ok) return errorJson(resolved.error);

      const validated = validateStrategyPlanDetailed(resolved.raw, { checkGeometry: false });
      if (!validated.valid || !validated.plan) {
        return errorJson('Cannot render invalid StrategyPlan JSON.', {
          errors: validated.errors,
        });
      }

      const svg = renderFrameSvg(validated.plan, args.time, {
        sizePx: args.sizePx ?? 720,
        showCoordinates: args.showCoordinates ?? false,
      });

      if (args.outputPath) {
        const absPath = path.resolve(args.outputPath);
        await fs.mkdir(path.dirname(absPath), { recursive: true });
        await fs.writeFile(absPath, svg, 'utf8');
        return okJson({
          ok: true,
          time: round2(args.time),
          outputPath: absPath,
          bytes: Buffer.byteLength(svg, 'utf8'),
        });
      }

      return {
        content: [
          {
            type: 'text' as const,
            text: svg,
          },
        ],
      };
    }
  );
}
