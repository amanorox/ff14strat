import type { StrategyPlan } from '../types/strategy.js';
import { createStrategyTemplate } from './templates.js';

export interface DraftEntry {
  id: string;
  plan: StrategyPlan;
  updatedAt: string;
}

/**
 * In-memory store for iterative StrategyPlan JSON authoring during an MCP session.
 */
export class DraftStore {
  private readonly drafts = new Map<string, DraftEntry>();

  public list(): Array<{
    draftId: string;
    title: string;
    duration: number;
    actorCount: number;
    stepCount: number;
    mechanicCount: number;
    annotationCount: number;
    updatedAt: string;
  }> {
    return Array.from(this.drafts.values()).map((entry) => ({
      draftId: entry.id,
      title: entry.plan.title,
      duration: entry.plan.duration,
      actorCount: entry.plan.actors.length,
      stepCount: entry.plan.steps.length,
      mechanicCount: entry.plan.mechanics.length,
      annotationCount: (entry.plan.annotations ?? []).length,
      updatedAt: entry.updatedAt,
    }));
  }

  public has(draftId = 'default'): boolean {
    return this.drafts.has(draftId);
  }

  public get(draftId = 'default'): StrategyPlan | undefined {
    const entry = this.drafts.get(draftId);
    if (!entry) return undefined;
    return structuredClone(entry.plan);
  }

  public getOrCreate(draftId = 'default'): StrategyPlan {
    const existing = this.get(draftId);
    if (existing) return existing;
    const created = createStrategyTemplate();
    this.set(created, draftId);
    return structuredClone(created);
  }

  public set(plan: StrategyPlan, draftId = 'default'): DraftEntry {
    const entry: DraftEntry = {
      id: draftId,
      plan: structuredClone(plan),
      updatedAt: new Date().toISOString(),
    };
    this.drafts.set(draftId, entry);
    return entry;
  }

  public delete(draftId = 'default'): boolean {
    return this.drafts.delete(draftId);
  }
}
