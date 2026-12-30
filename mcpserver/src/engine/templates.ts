import type {
  ActorDefinition,
  ActorPose,
  ArenaPattern,
  ArenaShape,
  FieldMarker,
  StrategyPlan,
} from '../types/strategy.js';
import { polarToCartesian, round2 } from './geometry.js';

export type MarkerPreset = 'none' | 'cardinals' | 'all8' | 'clock_a1b2';
export type PartyPreset = '8man' | '4man' | 'boss_only';

export interface TemplateOptions {
  title?: string;
  description?: string;
  duration?: number;
  arenaShape?: ArenaShape;
  arenaRadius?: number;
  arenaPattern?: ArenaPattern;
  markerPreset?: MarkerPreset;
  partyPreset?: PartyPreset;
  bossName?: string;
  extraBosses?: Array<{ id: string; name: string; color?: string; radius?: number }>;
}

export function buildMarkerPreset(preset: MarkerPreset, arenaRadius = 20): FieldMarker[] {
  const cardinalR = round2(arenaRadius * 0.75);
  const intercardinalR = round2(arenaRadius * 0.7425); // ~14.85m diagonal -> (~10.5, ~10.5) at R=20

  switch (preset) {
    case 'none':
      return [];
    case 'cardinals':
      return [
        { id: 'm-A', label: 'A', x: 0, y: -cardinalR, shape: 'circle', color: '#ef4444' },
        { id: 'm-B', label: 'B', x: cardinalR, y: 0, shape: 'circle', color: '#eab308' },
        { id: 'm-C', label: 'C', x: 0, y: cardinalR, shape: 'circle', color: '#3b82f6' },
        { id: 'm-D', label: 'D', x: -cardinalR, y: 0, shape: 'circle', color: '#a855f7' },
      ];
    case 'all8': {
      const d = round2(intercardinalR / Math.SQRT2);
      return [
        { id: 'm-A', label: 'A', x: 0, y: -cardinalR, shape: 'circle', color: '#ef4444' },
        { id: 'm-B', label: 'B', x: cardinalR, y: 0, shape: 'circle', color: '#eab308' },
        { id: 'm-C', label: 'C', x: 0, y: cardinalR, shape: 'circle', color: '#3b82f6' },
        { id: 'm-D', label: 'D', x: -cardinalR, y: 0, shape: 'circle', color: '#a855f7' },
        { id: 'm-1', label: '1', x: -d, y: -d, shape: 'square', color: '#ef4444' },
        { id: 'm-2', label: '2', x: d, y: -d, shape: 'square', color: '#eab308' },
        { id: 'm-3', label: '3', x: d, y: d, shape: 'square', color: '#3b82f6' },
        { id: 'm-4', label: '4', x: -d, y: d, shape: 'square', color: '#a855f7' },
      ];
    }
    case 'clock_a1b2': {
      const specs: Array<{ label: string; angle: number; shape: 'circle' | 'square'; color: string }> = [
        { label: 'A', angle: 0, shape: 'circle', color: '#ef4444' },
        { label: '1', angle: 45, shape: 'square', color: '#ef4444' },
        { label: 'B', angle: 90, shape: 'circle', color: '#eab308' },
        { label: '2', angle: 135, shape: 'square', color: '#eab308' },
        { label: 'C', angle: 180, shape: 'circle', color: '#3b82f6' },
        { label: '3', angle: 225, shape: 'square', color: '#3b82f6' },
        { label: 'D', angle: 270, shape: 'circle', color: '#a855f7' },
        { label: '4', angle: 315, shape: 'square', color: '#a855f7' },
      ];
      return specs.map((s) => {
        const pt = polarToCartesian(0, 0, cardinalR, s.angle);
        return {
          id: `m-${s.label}`,
          label: s.label,
          x: round2(pt.x),
          y: round2(pt.y),
          shape: s.shape,
          color: s.color,
        };
      });
    }
  }
}

export function createStrategyTemplate(options: TemplateOptions = {}): StrategyPlan {
  const arenaShape: ArenaShape = options.arenaShape ?? 'circle';
  const arenaRadius = options.arenaRadius ?? 20;
  const arenaPattern: ArenaPattern =
    options.arenaPattern ?? (arenaShape === 'circle' ? 'radial8' : 'tiles4x4');
  const markerPreset: MarkerPreset = options.markerPreset ?? 'all8';
  const partyPreset: PartyPreset = options.partyPreset ?? '8man';
  const bossName = options.bossName?.trim() || 'ボス';
  const duration = options.duration ?? 15;

  const actors: ActorDefinition[] = [
    { id: 'BOSS', name: bossName, kind: 'boss', color: '#c084fc', radius: 4.0 },
  ];

  const scale = arenaRadius / 20;
  const initialPoses: Record<string, ActorPose> = {
    BOSS: { x: 0, y: 0, facing: 0 },
  };
  const roleNotes: Record<string, string> = {};

  if (partyPreset === '8man') {
    actors.push(
      { id: 'MT', name: 'MT', kind: 'player', role: 'tank', job: 'PLD', radius: 1.05 },
      { id: 'ST', name: 'ST', kind: 'player', role: 'tank', job: 'WAR', radius: 1.05 },
      { id: 'H1', name: 'H1', kind: 'player', role: 'healer', job: 'WHM', radius: 1.05 },
      { id: 'H2', name: 'H2', kind: 'player', role: 'healer', job: 'SCH', radius: 1.05 },
      { id: 'D1', name: 'D1', kind: 'player', role: 'dps', job: 'SAM', radius: 1.05 },
      { id: 'D2', name: 'D2', kind: 'player', role: 'dps', job: 'RPR', radius: 1.05 },
      { id: 'D3', name: 'D3', kind: 'player', role: 'dps', job: 'BRD', radius: 1.05 },
      { id: 'D4', name: 'D4', kind: 'player', role: 'dps', job: 'PCT', radius: 1.05 }
    );
    Object.assign(initialPoses, {
      MT: { x: 0, y: round2(-6 * scale) },
      ST: { x: round2(5.5 * scale), y: round2(2 * scale) },
      H1: { x: round2(-5.5 * scale), y: round2(4 * scale) },
      H2: { x: round2(5.5 * scale), y: round2(5 * scale) },
      D1: { x: round2(-3.2 * scale), y: round2(6.2 * scale) },
      D2: { x: round2(3.2 * scale), y: round2(6.2 * scale) },
      D3: { x: round2(-7.5 * scale), y: round2(1 * scale) },
      D4: { x: round2(7.5 * scale), y: round2(1 * scale) },
    });
    Object.assign(roleNotes, {
      MT: 'ボスを中央・北向きに固定。',
      ST: '側面待機。',
      H1: '南西待機。',
      H2: '南東待機。',
      D1: '背面西寄り。',
      D2: '背面東寄り。',
      D3: '西遠隔待機。',
      D4: '東遠隔待機。',
    });
  } else if (partyPreset === '4man') {
    actors.push(
      { id: 'T1', name: 'T1', kind: 'player', role: 'tank', job: 'PLD', radius: 1.05 },
      { id: 'H1', name: 'H1', kind: 'player', role: 'healer', job: 'WHM', radius: 1.05 },
      { id: 'D1', name: 'D1', kind: 'player', role: 'dps', job: 'SAM', radius: 1.05 },
      { id: 'D2', name: 'D2', kind: 'player', role: 'dps', job: 'PCT', radius: 1.05 }
    );
    Object.assign(initialPoses, {
      T1: { x: 0, y: round2(-6 * scale) },
      H1: { x: 0, y: round2(8 * scale) },
      D1: { x: round2(-4 * scale), y: round2(5.5 * scale) },
      D2: { x: round2(4 * scale), y: round2(5.5 * scale) },
    });
    Object.assign(roleNotes, {
      T1: 'ボスを中央・北向きに固定。',
      H1: '南側で全体ヒール待機。',
      D1: '背面西寄り。',
      D2: '背面東寄り。',
    });
  }

  if (options.extraBosses) {
    for (const extra of options.extraBosses) {
      actors.push({
        id: extra.id,
        name: extra.name,
        kind: 'boss',
        color: extra.color ?? '#38bdf8',
        radius: extra.radius ?? 2.2,
      });
      initialPoses[extra.id] = { x: 0, y: -arenaRadius, facing: 180, visible: false };
    }
  }

  return {
    version: '1.0',
    title: options.title?.trim() || '新規ストラテジー',
    description: options.description ?? '',
    duration,
    arena: {
      shape: arenaShape,
      radius: arenaRadius,
      pattern: arenaPattern,
      backgroundOpacity: 0.35,
      markers: buildMarkerPreset(markerPreset, arenaRadius),
    },
    actors,
    steps: [
      {
        id: 'step-0',
        time: 0,
        title: '初期配置',
        description: 'フェーズ開始時の基本配置。',
        roleNotes,
        easing: 'easeInOut',
        actors: initialPoses,
      },
    ],
    mechanics: [],
    annotations: [],
  };
}

export const SAMPLE_STRATEGY: StrategyPlan = {
  version: '1.0',
  title: '零式デモ：紅蓮の裁き（散開 → 4:4頭割り → 線取り＆KB塔踏み）',
  description:
    '基本散開、ボス前方扇を避けながらの4:4頭割り、中央ノックバックを使った塔踏みとタンク線伸ばしまでの一連の流れを解説するサンプルです。',
  duration: 18,
  arena: {
    shape: 'circle',
    radius: 20,
    pattern: 'radial8',
    backgroundOpacity: 0.35,
    markers: buildMarkerPreset('all8', 20),
  },
  actors: [
    { id: 'BOSS', name: '紅蓮の審判者', kind: 'boss', color: '#c084fc', radius: 4.2 },
    { id: 'MT', name: 'MT', kind: 'player', role: 'tank', job: 'PLD', radius: 1.05 },
    { id: 'ST', name: 'ST', kind: 'player', role: 'tank', job: 'WAR', radius: 1.05 },
    { id: 'H1', name: 'H1', kind: 'player', role: 'healer', job: 'WHM', radius: 1.05 },
    { id: 'H2', name: 'H2', kind: 'player', role: 'healer', job: 'SCH', radius: 1.05 },
    { id: 'D1', name: 'D1', kind: 'player', role: 'dps', job: 'SAM', radius: 1.05 },
    { id: 'D2', name: 'D2', kind: 'player', role: 'dps', job: 'RPR', radius: 1.05 },
    { id: 'D3', name: 'D3', kind: 'player', role: 'dps', job: 'BRD', radius: 1.05 },
    { id: 'D4', name: 'D4', kind: 'player', role: 'dps', job: 'PCT', radius: 1.05 },
  ],
  steps: [
    {
      id: 'step-0',
      time: 0,
      title: '初期配置（フェーズ開始）',
      description: 'ボスは中央・北向き。MTは北、メレーは背面、ヒラレンジは南寄りで待機。',
      roleNotes: {
        MT: 'ボスを中央・北向きに固定します。',
        ST: '側面・背面付近で待機し、次の散開に備えます。',
        H1: '頭割り予告デバフが付きます（MT組）。',
        H2: '頭割り予告デバフが付きます（ST組）。',
        D1: '南西寄り背面で殴りつつ散開準備。',
        D2: '南東寄り背面で殴りつつ散開準備。',
        D3: '北西方向へ散開できるよう意識。',
        D4: '北東方向へ散開できるよう意識。',
      },
      easing: 'easeInOut',
      actors: {
        BOSS: { x: 0, y: 0, facing: 0 },
        MT: { x: 0, y: -6 },
        ST: { x: 5.5, y: 2 },
        H1: { x: -5.5, y: 4 },
        H2: { x: 5.5, y: 5 },
        D1: { x: -3.2, y: 6.2 },
        D2: { x: 3.2, y: 6.2 },
        D3: { x: -7.5, y: 1 },
        D4: { x: 7.5, y: 1 },
      },
    },
    {
      id: 'step-1',
      time: 3.2,
      title: '8方向散開（チャリオット回避）',
      description:
        'ボス足元の大円AoE（半径8.5m）と全員への個人散開AoEを回避するため、外周8方向へ散開します。',
      roleNotes: {
        MT: 'Aマーカー（北）外周寄りへ退避。',
        ST: 'Bマーカー（東）外周寄りへ退避。',
        H1: 'Dマーカー（西）外周寄りへ退避。',
        H2: 'Cマーカー（南）外周寄りへ退避。',
        D1: '4マーカー（南西）外周寄りへ。',
        D2: '3マーカー（南東）外周寄りへ。',
        D3: '1マーカー（北西）外周寄りへ。',
        D4: '2マーカー（北東）外周寄りへ。',
      },
      easing: 'easeInOut',
      actors: {
        BOSS: { x: 0, y: 0, facing: 0 },
        MT: { x: 0, y: -14.5 },
        ST: { x: 14.5, y: 0 },
        H1: { x: -14.5, y: 0 },
        H2: { x: 0, y: 14.5 },
        D1: { x: -10.5, y: 10.5 },
        D2: { x: 10.5, y: 10.5 },
        D3: { x: -10.5, y: -10.5 },
        D4: { x: 10.5, y: -10.5 },
      },
    },
    {
      id: 'step-1-hold',
      time: 4.6,
      title: '散開着弾待機',
      description: '散開AoEが着弾するまで位置を維持します。',
      easing: 'linear',
      actors: {
        BOSS: { x: 0, y: 0, facing: 0 },
        MT: { x: 0, y: -14.5 },
        ST: { x: 14.5, y: 0 },
        H1: { x: -14.5, y: 0 },
        H2: { x: 0, y: 14.5 },
        D1: { x: -10.5, y: 10.5 },
        D2: { x: 10.5, y: 10.5 },
        D3: { x: -10.5, y: -10.5 },
        D4: { x: 10.5, y: -10.5 },
      },
    },
    {
      id: 'step-3',
      time: 8.2,
      title: '4:4 頭割り集合（扇AoE安置）',
      description:
        'ボスの東向き120°扇AoEを避けながら、北西でMT組・南西でST組が頭割り。',
      easing: 'easeInOut',
      actors: {
        BOSS: { x: 0, y: 0, facing: 90 },
        MT: { x: -8.2, y: -7.6 },
        H1: { x: -9.2, y: -6.2 },
        D1: { x: -7.2, y: -5.8 },
        D3: { x: -10.2, y: -7.5 },
        ST: { x: -7.4, y: 7.4 },
        H2: { x: -9.0, y: 6.4 },
        D2: { x: -6.8, y: 5.8 },
        D4: { x: -9.8, y: 8.0 },
      },
    },
    {
      id: 'step-3-hold',
      time: 9.5,
      title: '4:4 頭割り着弾',
      description: '頭割り着弾を確認してから中央へ移動します。',
      easing: 'linear',
      actors: {
        BOSS: { x: 0, y: 0, facing: 90 },
        MT: { x: -8.2, y: -7.6 },
        H1: { x: -9.2, y: -6.2 },
        D1: { x: -7.2, y: -5.8 },
        D3: { x: -10.2, y: -7.5 },
        ST: { x: -7.4, y: 7.4 },
        H2: { x: -9.0, y: 6.4 },
        D2: { x: -6.8, y: 5.8 },
        D4: { x: -9.8, y: 8.0 },
      },
    },
    {
      id: 'step-4',
      time: 12.2,
      title: '中央集合（ノックバック起点合わせ）',
      description: '中央からのノックバック（11m）に備え、各担当方向へ飛ばされるようボス足元へ密着します。',
      easing: 'easeInOut',
      actors: {
        BOSS: { x: 0, y: 0, facing: 0 },
        MT: { x: 0, y: -3.2 },
        ST: { x: 0, y: 3.2 },
        H1: { x: -2.4, y: -2.4 },
        D4: { x: 2.4, y: -2.4 },
        H2: { x: 2.4, y: 2.4 },
        D3: { x: -2.4, y: 2.4 },
        D1: { x: -3.0, y: 0 },
        D2: { x: 3.0, y: 0 },
      },
    },
    {
      id: 'step-5',
      time: 13.6,
      title: 'ノックバック着弾 → 塔踏み＆線伸ばし',
      description: 'ノックバックで4つの塔に着地、タンク2人は外周まで線を伸ばし、D1/D2は東西へ直線誘導。',
      easing: 'easeOut',
      actors: {
        BOSS: { x: 0, y: 0, facing: 0 },
        MT: { x: 0, y: -15.5 },
        ST: { x: 0, y: 15.5 },
        H1: { x: -10.5, y: -10.5 },
        D4: { x: 10.5, y: -10.5 },
        H2: { x: 10.5, y: 10.5 },
        D3: { x: -10.5, y: 10.5 },
        D1: { x: -14.0, y: 0 },
        D2: { x: 14.0, y: 0 },
      },
    },
    {
      id: 'step-5-hold',
      time: 15.5,
      title: '塔・線・直線着弾待機',
      description: '各ギミック着弾まで位置を維持します。',
      easing: 'linear',
      actors: {
        BOSS: { x: 0, y: 0, facing: 0 },
        MT: { x: 0, y: -15.5 },
        ST: { x: 0, y: 15.5 },
        H1: { x: -10.5, y: -10.5 },
        D4: { x: 10.5, y: -10.5 },
        H2: { x: 10.5, y: 10.5 },
        D3: { x: -10.5, y: 10.5 },
        D1: { x: -14.0, y: 0 },
        D2: { x: 14.0, y: 0 },
      },
    },
    {
      id: 'step-6',
      time: 17.5,
      title: 'ギミック処理完了・中央復帰',
      description: '全員中央へ戻ってヒールをもらい、次のフェーズへ備えます。',
      easing: 'easeInOut',
      actors: {
        BOSS: { x: 0, y: 0, facing: 0 },
        MT: { x: 0, y: -6 },
        ST: { x: 5.0, y: 2.5 },
        H1: { x: -5.0, y: 4.0 },
        H2: { x: 5.0, y: 4.5 },
        D1: { x: -3.0, y: 6.0 },
        D2: { x: 3.0, y: 6.0 },
        D3: { x: -6.8, y: 1.0 },
        D4: { x: 6.8, y: 1.0 },
      },
    },
  ],
  mechanics: [
    {
      id: 'cast-1',
      type: 'cast',
      actorId: 'BOSS',
      castName: 'クリムゾン・バースト',
      startTime: 0.4,
      endTime: 4.4,
    },
    {
      id: 'aoe-chariot',
      type: 'aoe_circle',
      label: 'ボス足元チャリオット',
      targetActorId: 'BOSS',
      radius: 8.5,
      startTime: 1.2,
      resolveTime: 4.4,
      endTime: 4.9,
    },
    ...(['MT', 'ST', 'H1', 'H2', 'D1', 'D2', 'D3', 'D4'] as const).map((id) => ({
      id: `spread-${id}`,
      type: 'aoe_circle' as const,
      label: `散開AoE (${id})`,
      targetActorId: id,
      radius: 4.2,
      startTime: 1.8,
      resolveTime: 4.4,
      endTime: 4.9,
      color: '#fb923c',
      relatedActorIds: [id],
    })),
    {
      id: 'cast-2',
      type: 'cast',
      actorId: 'BOSS',
      castName: 'ブレイズ・クリーヴ ＆ ツインメテオ',
      startTime: 5.2,
      endTime: 9.2,
    },
    {
      id: 'aoe-cone-east',
      type: 'aoe_cone',
      label: 'ボス前方120°扇',
      sourceActorId: 'BOSS',
      useSourceFacing: true,
      angle: 0,
      spreadAngle: 120,
      radius: 22,
      startTime: 5.6,
      resolveTime: 9.2,
      endTime: 9.8,
    },
    {
      id: 'stack-mt',
      type: 'stack',
      label: 'MT組 頭割り',
      targetActorId: 'H1',
      radius: 5.5,
      startTime: 5.8,
      resolveTime: 9.2,
      endTime: 9.8,
      relatedActorIds: ['MT', 'H1', 'D1', 'D3'],
    },
    {
      id: 'stack-st',
      type: 'stack',
      label: 'ST組 頭割り',
      targetActorId: 'H2',
      radius: 5.5,
      startTime: 5.8,
      resolveTime: 9.2,
      endTime: 9.8,
      relatedActorIds: ['ST', 'H2', 'D2', 'D4'],
    },
    {
      id: 'kb-center',
      type: 'knockback',
      label: '中央ノックバック (11m)',
      sourceActorId: 'BOSS',
      direction: 'radial',
      distance: 11,
      startTime: 10.4,
      resolveTime: 13.0,
      endTime: 13.6,
    },
    {
      id: 'tower-nw',
      type: 'tower',
      label: '北西塔 (H1)',
      x: -10.5,
      y: -10.5,
      radius: 3.0,
      requiredCount: 1,
      startTime: 10.6,
      resolveTime: 15.2,
      endTime: 15.8,
      relatedActorIds: ['H1'],
    },
    {
      id: 'tower-ne',
      type: 'tower',
      label: '北東塔 (D4)',
      x: 10.5,
      y: -10.5,
      radius: 3.0,
      requiredCount: 1,
      startTime: 10.6,
      resolveTime: 15.2,
      endTime: 15.8,
      relatedActorIds: ['D4'],
    },
    {
      id: 'tower-se',
      type: 'tower',
      label: '南東塔 (H2)',
      x: 10.5,
      y: 10.5,
      radius: 3.0,
      requiredCount: 1,
      startTime: 10.6,
      resolveTime: 15.2,
      endTime: 15.8,
      relatedActorIds: ['H2'],
    },
    {
      id: 'tower-sw',
      type: 'tower',
      label: '南西塔 (D3)',
      x: -10.5,
      y: 10.5,
      radius: 3.0,
      requiredCount: 1,
      startTime: 10.6,
      resolveTime: 15.2,
      endTime: 15.8,
      relatedActorIds: ['D3'],
    },
    {
      id: 'tether-mt',
      type: 'tether',
      label: 'MT 線伸ばし',
      fromActorId: 'BOSS',
      toActorId: 'MT',
      style: 'stretch',
      safeDistance: 13,
      startTime: 10.8,
      resolveTime: 15.2,
      endTime: 15.7,
      relatedActorIds: ['MT'],
    },
    {
      id: 'tether-st',
      type: 'tether',
      label: 'ST 線伸ばし',
      fromActorId: 'BOSS',
      toActorId: 'ST',
      style: 'stretch',
      safeDistance: 13,
      startTime: 10.8,
      resolveTime: 15.2,
      endTime: 15.7,
      relatedActorIds: ['ST'],
    },
    {
      id: 'line-d1',
      type: 'aoe_line',
      label: 'D1誘導 直線AoE',
      sourceActorId: 'BOSS',
      targetActorId: 'D1',
      width: 4.5,
      length: 22,
      startTime: 13.7,
      resolveTime: 15.2,
      endTime: 15.8,
      relatedActorIds: ['D1'],
    },
    {
      id: 'line-d2',
      type: 'aoe_line',
      label: 'D2誘導 直線AoE',
      sourceActorId: 'BOSS',
      targetActorId: 'D2',
      width: 4.5,
      length: 22,
      startTime: 13.7,
      resolveTime: 15.2,
      endTime: 15.8,
      relatedActorIds: ['D2'],
    },
  ],
  annotations: [],
};
