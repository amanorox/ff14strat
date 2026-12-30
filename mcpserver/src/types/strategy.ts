export type ArenaShape = 'circle' | 'square';
export type ArenaPattern = 'none' | 'grid' | 'rings' | 'tiles4x4' | 'radial8';
export type ActorRole = 'tank' | 'healer' | 'dps';
export type EasingType = 'linear' | 'easeInOut' | 'easeOut' | 'none';

export interface FieldMarker {
  id: string;
  label: string; // A, B, C, D, 1, 2, 3, 4
  x: number;
  y: number;
  shape: 'circle' | 'square';
  color: string;
}

export interface ArenaConfig {
  shape: ArenaShape;
  radius: number; // meters from center (0,0). Square uses half-side = radius.
  pattern: ArenaPattern;
  backgroundImage?: string;
  backgroundOpacity?: number;
  markers: FieldMarker[];
}

export interface ActorDefinition {
  id: string; // e.g. MT, ST, H1, H2, D1, D2, D3, D4, BOSS
  name: string;
  kind: 'player' | 'boss';
  role?: ActorRole;
  job?: string; // e.g. PLD, WAR, WHM, SCH, SAM, RPR, BRD, PCT
  color?: string;
  radius?: number; // in meters (default: 1.0 for player, 4.0 for boss)
}

export interface ActorPose {
  x: number;
  y: number;
  facing?: number; // degrees: 0 = North (-Y), 90 = East (+X), 180 = South (+Y), 270 = West (-X)
  visible?: boolean;
}

export interface TimelineStep {
  id: string;
  time: number; // seconds
  title: string;
  description?: string;
  roleNotes?: Record<string, string>; // actorId -> short tip
  easing?: EasingType;
  actors: Record<string, ActorPose>;
}

export type MechanicType =
  | 'cast'
  | 'aoe_circle'
  | 'aoe_donut'
  | 'aoe_cone'
  | 'aoe_line'
  | 'aoe_cross'
  | 'stack'
  | 'tower'
  | 'tether'
  | 'knockback'
  | 'debuff'
  | 'head_marker';

export interface BaseMechanic {
  id: string;
  type: MechanicType;
  label?: string;
  startTime: number;
  resolveTime?: number; // moment of hit / flash
  endTime: number;
  color?: string;
  relatedActorIds?: string[];
}

export interface CastMechanic extends BaseMechanic {
  type: 'cast';
  actorId: string;
  castName: string;
}

export interface CircleAoeMechanic extends BaseMechanic {
  type: 'aoe_circle';
  x?: number;
  y?: number;
  targetActorId?: string;
  radius: number;
}

export interface DonutAoeMechanic extends BaseMechanic {
  type: 'aoe_donut';
  x?: number;
  y?: number;
  targetActorId?: string;
  innerRadius: number;
  outerRadius: number;
}

export interface ConeAoeMechanic extends BaseMechanic {
  type: 'aoe_cone';
  x?: number;
  y?: number;
  sourceActorId?: string;
  useSourceFacing?: boolean;
  angle?: number; // degrees, 0=North clockwise
  spreadAngle: number; // total cone angle in degrees
  radius: number;
}

export interface LineAoeMechanic extends BaseMechanic {
  type: 'aoe_line';
  x?: number;
  y?: number;
  sourceActorId?: string;
  targetActorId?: string;
  angle?: number;
  width: number;
  length: number;
}

export interface CrossAoeMechanic extends BaseMechanic {
  type: 'aoe_cross';
  x?: number;
  y?: number;
  targetActorId?: string;
  angle?: number; // 0 = plus (+), 45 = X
  width: number;
  length: number;
}

export interface StackMechanic extends BaseMechanic {
  type: 'stack';
  x?: number;
  y?: number;
  targetActorId?: string;
  radius: number;
}

export interface TowerMechanic extends BaseMechanic {
  type: 'tower';
  x: number;
  y: number;
  radius: number;
  requiredCount?: number;
}

export interface TetherMechanic extends BaseMechanic {
  type: 'tether';
  fromActorId?: string;
  fromX?: number;
  fromY?: number;
  toActorId?: string;
  toX?: number;
  toY?: number;
  style?: 'solid' | 'dashed' | 'stretch';
  safeDistance?: number; // if style === 'stretch', turns safe color past this distance
}

export interface KnockbackMechanic extends BaseMechanic {
  type: 'knockback';
  x?: number;
  y?: number;
  sourceActorId?: string;
  distance: number;
  direction?: 'radial' | 'linear';
  angle?: number;
}

export interface DebuffMechanic extends BaseMechanic {
  type: 'debuff';
  actorId: string;
  name: string;
  shortLabel: string;
  iconColor?: string;
}

export interface HeadMarkerMechanic extends BaseMechanic {
  type: 'head_marker';
  actorId: string;
  markerText: string;
  markerColor?: string;
}

export type MechanicEvent =
  | CastMechanic
  | CircleAoeMechanic
  | DonutAoeMechanic
  | ConeAoeMechanic
  | LineAoeMechanic
  | CrossAoeMechanic
  | StackMechanic
  | TowerMechanic
  | TetherMechanic
  | KnockbackMechanic
  | DebuffMechanic
  | HeadMarkerMechanic;

export type AnnotationShapeKind =
  | 'circle'
  | 'triangle'
  | 'square'
  | 'arrow'
  | 'line'
  | 'diamond'
  | 'cross';

export interface BaseAnnotation {
  id: string;
  kind: 'shape' | 'text';
  x: number;
  y: number;
  rotation: number; // degrees clockwise, 0 = upright / north
  color: string;
  opacity?: number; // 0..1
  startTime?: number; // optional visibility start (seconds)
  endTime?: number; // optional visibility end (seconds)
}

export interface ShapeAnnotation extends BaseAnnotation {
  kind: 'shape';
  shape: AnnotationShapeKind;
  width: number; // meters
  height: number; // meters
  fillColor?: string;
  fillOpacity?: number; // 0..1
  strokeWidth?: number; // meters
  dashed?: boolean;
}

export interface TextAnnotation extends BaseAnnotation {
  kind: 'text';
  text: string;
  fontFamily: string;
  fontSize: number; // pt-like scale (10..80, rendered as fontSize * 0.1 meters)
  fontWeight?: 'normal' | 'bold';
  backgroundColor?: string;
  backgroundOpacity?: number; // 0..1
}

export type CanvasAnnotation = ShapeAnnotation | TextAnnotation;

export interface StrategyPlan {
  version: '1.0';
  title: string;
  description?: string;
  duration: number;
  arena: ArenaConfig;
  actors: ActorDefinition[];
  steps: TimelineStep[];
  mechanics: MechanicEvent[];
  annotations?: CanvasAnnotation[];
}

export const ROLE_COLORS: Record<ActorRole, string> = {
  tank: '#3b82f6',
  healer: '#22c55e',
  dps: '#ef4444',
};

export const DEFAULT_FONT_FAMILY =
  "'Yu Gothic UI', 'Meiryo', 'Hiragino Sans', sans-serif";

export function getActorColor(actor: ActorDefinition): string {
  if (actor.color) return actor.color;
  if (actor.kind === 'boss') return '#a855f7';
  if (actor.role) return ROLE_COLORS[actor.role];
  return '#94a3b8';
}
