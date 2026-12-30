import type {
  ActorDefinition,
  ActorPose,
  EasingType,
  MechanicEvent,
  StrategyPlan,
  TimelineStep,
} from '../types/strategy.js';

export interface EvaluatedActor {
  def: ActorDefinition;
  x: number;
  y: number;
  facing: number;
  visible: boolean;
  nextX?: number;
  nextY?: number;
  prevX?: number;
  prevY?: number;
  isMoving: boolean;
}

export interface EvaluatedMechanic {
  event: MechanicEvent;
  progress: number;
  isResolving: boolean;
  resolveFlash: number;
  remainingSec: number;
}

export interface EvaluatedFrame {
  time: number;
  actors: Record<string, EvaluatedActor>;
  currentStep: TimelineStep | null;
  nextStep: TimelineStep | null;
  activeMechanics: EvaluatedMechanic[];
  activeCasts: Array<{
    id: string;
    actorId: string;
    actorName: string;
    castName: string;
    progress: number;
    remainingSec: number;
    color?: string;
  }>;
  debuffsByActor: Record<
    string,
    Array<{
      id: string;
      name: string;
      shortLabel: string;
      iconColor: string;
      remainingSec: number;
    }>
  >;
  headMarkersByActor: Record<
    string,
    Array<{
      id: string;
      markerText: string;
      markerColor: string;
    }>
  >;
}

function applyEasing(t: number, easing: EasingType = 'easeInOut'): number {
  const clamped = Math.max(0, Math.min(1, t));
  switch (easing) {
    case 'none':
      return clamped >= 1 ? 1 : 0;
    case 'linear':
      return clamped;
    case 'easeOut':
      return 1 - Math.pow(1 - clamped, 3);
    case 'easeInOut':
    default:
      return clamped < 0.5
        ? 4 * clamped * clamped * clamped
        : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
  }
}

export function lerpAngle(a: number, b: number, t: number): number {
  const diff = ((((b - a) % 360) + 540) % 360) - 180;
  return (a + diff * t + 360) % 360;
}

export function getSortedSteps(steps: TimelineStep[]): TimelineStep[] {
  return [...steps].sort((a, b) => a.time - b.time);
}

export function getStepSegmentBounds(
  sortedSteps: TimelineStep[],
  currentIdx: number
): { startIdx: number; endIdx: number } {
  if (sortedSteps.length === 0) {
    return { startIdx: 0, endIdx: -1 };
  }
  const anchor = Math.max(0, Math.min(sortedSteps.length - 1, currentIdx));

  let startIdx = 0;
  for (let i = anchor; i >= 1; i--) {
    if (sortedSteps[i].easing === 'none') {
      startIdx = i;
      break;
    }
  }

  let endIdx = sortedSteps.length - 1;
  for (let i = startIdx + 1; i < sortedSteps.length; i++) {
    if (sortedSteps[i].easing === 'none') {
      endIdx = i - 1;
      break;
    }
  }

  return { startIdx, endIdx };
}

function findPoseAtOrBefore(
  sortedSteps: TimelineStep[],
  stepIdx: number,
  actorId: string
): { pose: ActorPose; time: number; easing?: EasingType } | null {
  for (let i = stepIdx; i >= 0; i--) {
    const pose = sortedSteps[i].actors[actorId];
    if (pose) {
      return {
        pose,
        time: sortedSteps[i].time,
        easing: sortedSteps[i].easing,
      };
    }
  }
  return null;
}

function findPoseAfter(
  sortedSteps: TimelineStep[],
  stepIdx: number,
  maxIdx: number,
  actorId: string
): { pose: ActorPose; time: number; easing?: EasingType } | null {
  const limit = Math.min(maxIdx, sortedSteps.length - 1);
  for (let i = stepIdx + 1; i <= limit; i++) {
    const pose = sortedSteps[i].actors[actorId];
    if (pose) {
      return {
        pose,
        time: sortedSteps[i].time,
        easing: sortedSteps[i].easing,
      };
    }
  }
  return null;
}

export function evaluateFrame(plan: StrategyPlan, time: number): EvaluatedFrame {
  const sortedSteps = getSortedSteps(plan.steps);

  let currentIdx = -1;
  for (let i = 0; i < sortedSteps.length; i++) {
    if (sortedSteps[i].time <= time + 1e-6) {
      currentIdx = i;
    } else {
      break;
    }
  }

  const currentStep = currentIdx >= 0 ? sortedSteps[currentIdx] : sortedSteps[0] ?? null;
  const nextStep =
    currentIdx >= 0 && currentIdx + 1 < sortedSteps.length
      ? sortedSteps[currentIdx + 1]
      : null;

  const { startIdx: segStartIdx, endIdx: segEndIdx } = getStepSegmentBounds(
    sortedSteps,
    currentIdx
  );
  const segStartTime = sortedSteps[segStartIdx]?.time ?? 0;

  const actors: Record<string, EvaluatedActor> = {};

  for (const def of plan.actors) {
    const rawPrev =
      currentIdx >= 0
        ? findPoseAtOrBefore(sortedSteps, currentIdx, def.id)
        : sortedSteps[0]?.actors[def.id]
          ? { pose: sortedSteps[0].actors[def.id], time: sortedSteps[0].time }
          : null;
    const prev =
      rawPrev && currentIdx >= segStartIdx && rawPrev.time < segStartTime
        ? { ...rawPrev, time: segStartTime }
        : rawPrev;
    const next = findPoseAfter(sortedSteps, Math.max(currentIdx, -1), segEndIdx, def.id);

    if (!prev && !next) {
      actors[def.id] = {
        def,
        x: 0,
        y: 0,
        facing: 0,
        visible: false,
        isMoving: false,
      };
      continue;
    }

    if (prev && next && next.time > prev.time && time >= prev.time && next.easing !== 'none') {
      const rawT = (time - prev.time) / (next.time - prev.time);
      const easedT = applyEasing(rawT, next.easing ?? 'easeInOut');
      const x = prev.pose.x + (next.pose.x - prev.pose.x) * easedT;
      const y = prev.pose.y + (next.pose.y - prev.pose.y) * easedT;
      const prevFacing = prev.pose.facing ?? 0;
      const nextFacing = next.pose.facing ?? prevFacing;
      const facing = lerpAngle(prevFacing, nextFacing, easedT);
      const dist = Math.hypot(next.pose.x - prev.pose.x, next.pose.y - prev.pose.y);

      actors[def.id] = {
        def,
        x,
        y,
        facing,
        visible: prev.pose.visible !== false,
        prevX: prev.pose.x,
        prevY: prev.pose.y,
        nextX: next.pose.x,
        nextY: next.pose.y,
        isMoving: dist > 0.25 && rawT >= 0 && rawT < 1,
      };
    } else {
      const base = prev ?? next!;
      actors[def.id] = {
        def,
        x: base.pose.x,
        y: base.pose.y,
        facing: base.pose.facing ?? 0,
        visible: base.pose.visible !== false,
        isMoving: false,
      };
    }
  }

  const activeMechanics: EvaluatedMechanic[] = [];
  const activeCasts: EvaluatedFrame['activeCasts'] = [];
  const debuffsByActor: EvaluatedFrame['debuffsByActor'] = {};
  const headMarkersByActor: EvaluatedFrame['headMarkersByActor'] = {};

  for (const event of plan.mechanics) {
    if (time < event.startTime || time > event.endTime) continue;

    const resolveAt = event.resolveTime ?? event.endTime;
    const telegraphSpan = Math.max(0.001, resolveAt - event.startTime);
    const progress = Math.max(0, Math.min(1, (time - event.startTime) / telegraphSpan));
    const isResolving = event.resolveTime !== undefined && time >= event.resolveTime;

    let resolveFlash = 0;
    if (isResolving && event.resolveTime !== undefined) {
      const flashSpan = Math.max(0.15, event.endTime - event.resolveTime);
      resolveFlash = Math.max(0, 1 - (time - event.resolveTime) / flashSpan);
    }

    const remainingSec = Math.max(0, event.endTime - time);

    activeMechanics.push({
      event,
      progress,
      isResolving,
      resolveFlash,
      remainingSec,
    });

    if (event.type === 'cast') {
      const actor = plan.actors.find((a) => a.id === event.actorId);
      activeCasts.push({
        id: event.id,
        actorId: event.actorId,
        actorName: actor?.name ?? event.actorId,
        castName: event.castName,
        progress: Math.max(
          0,
          Math.min(1, (time - event.startTime) / Math.max(0.001, event.endTime - event.startTime))
        ),
        remainingSec,
        color: event.color,
      });
    } else if (event.type === 'debuff') {
      if (!debuffsByActor[event.actorId]) debuffsByActor[event.actorId] = [];
      debuffsByActor[event.actorId].push({
        id: event.id,
        name: event.name,
        shortLabel: event.shortLabel,
        iconColor: event.iconColor ?? '#f97316',
        remainingSec,
      });
    } else if (event.type === 'head_marker') {
      if (!headMarkersByActor[event.actorId]) headMarkersByActor[event.actorId] = [];
      headMarkersByActor[event.actorId].push({
        id: event.id,
        markerText: event.markerText,
        markerColor: event.markerColor ?? '#facc15',
      });
    }
  }

  return {
    time,
    actors,
    currentStep,
    nextStep,
    activeMechanics,
    activeCasts,
    debuffsByActor,
    headMarkersByActor,
  };
}
