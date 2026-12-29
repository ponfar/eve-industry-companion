// Recursive build planner: expands a product through components, reactions and (optionally)
// planetary schematics down to raw materials, aggregating demand per item so that shared
// intermediates are built in one batch and rounded once.
import type { Recipe, Mat, RecipeKind } from './sde';
import {
  type Env,
  type FacilityRole,
  jobMaterials,
  jobTime,
  missingSkills,
  roleMods,
} from './industry';

export interface PlanOptions {
  buildComponents: boolean;
  runReactions: boolean;
  expandPlanetary: boolean;
  /** per-item override: true = buy from market, false = build */
  buy: Record<number, boolean>;
  /** ME/TE of blueprints used for intermediate products, by product type id */
  bp: Record<number, { me: number; te: number }>;
  componentMe: number;
  componentTe: number;
}

export interface PlanRequest {
  typeId: number;
  runs: number;
  me: number;
  te: number;
  options: PlanOptions;
}

export interface Job {
  typeId: number;
  recipe: Recipe;
  kind: RecipeKind;
  runs: number;
  /** units demanded by parent jobs (or the order itself for the root) */
  needed: number;
  produced: number;
  surplus: number;
  me: number;
  te: number;
  mats: Mat[];
  timeSec: number;
  missingSkills: Mat[];
  /** how many different jobs consume this item */
  consumers: number;
  depth: number;
}

export interface Plan {
  rootId: number;
  /** jobs keyed by product type id, root first, in dependency order (consumers before inputs) */
  jobs: Map<number, Job>;
  order: number[];
  /** items bought rather than built: type id -> units */
  raw: Map<number, number>;
  /** buildable items the options chose to buy (so the UI can offer "build instead") */
  buildable: Set<number>;
  totalTimeSec: number;
}

function wantsBuild(recipe: Recipe | undefined, typeId: number, o: PlanOptions): boolean {
  if (!recipe) return false;
  const override = o.buy[typeId];
  if (override !== undefined) return !override;
  if (recipe.kind === 'man') return o.buildComponents;
  if (recipe.kind === 'rx') return o.runReactions;
  return o.expandPlanetary;
}

export function defaultBpEfficiency(env: Env, recipe: Recipe, o: PlanOptions): { me: number; te: number } {
  if (recipe.kind !== 'man') return { me: 0, te: 0 };
  // Invented (T2/T3) blueprint copies come out at ME 2 / TE 4.
  if (env.sde.invention.has(recipe.bpId)) return { me: 2, te: 4 };
  return { me: o.componentMe, te: o.componentTe };
}

export function buildPlan(env: Env, req: PlanRequest): Plan | null {
  const { sde } = env;
  const rootRecipe = sde.recipes.get(req.typeId);
  if (!rootRecipe) return null;
  const o = req.options;

  // 1. Discover the graph and a dependency order (post-order DFS, reversed).
  const chosen = new Map<number, Recipe>();
  const depth = new Map<number, number>();
  const post: number[] = [];
  const state = new Map<number, 1 | 2>();
  const visit = (typeId: number, recipe: Recipe, d: number) => {
    depth.set(typeId, Math.max(depth.get(typeId) ?? 0, d));
    if (state.get(typeId)) return;
    state.set(typeId, 1);
    chosen.set(typeId, recipe);
    for (const [matId] of recipe.mats) {
      const r = sde.recipes.get(matId);
      // state 1 = still on the stack: a cycle, treat the material as bought.
      if (r && wantsBuild(r, matId, o) && state.get(matId) !== 1) visit(matId, r, d + 1);
    }
    state.set(typeId, 2);
    post.push(typeId);
  };
  visit(req.typeId, rootRecipe, 0);
  const order = post.reverse();
  const position = new Map(order.map((id, i) => [id, i]));

  // 2. Walk consumers-first, accumulating demand.
  const demand = new Map<number, number>();
  const consumers = new Map<number, number>();
  const jobs = new Map<number, Job>();
  const raw = new Map<number, number>();
  const buildable = new Set<number>();
  const mods: Record<FacilityRole, ReturnType<typeof roleMods>> = {
    man: roleMods(env, 'man'),
    rx: roleMods(env, 'rx'),
    sci: roleMods(env, 'sci'),
  };
  let totalTimeSec = 0;

  for (const typeId of order) {
    const recipe = chosen.get(typeId)!;
    const isRoot = typeId === req.typeId;
    const needed = isRoot ? req.runs * recipe.outQty : (demand.get(typeId) ?? 0);
    const runs = isRoot ? req.runs : Math.ceil(needed / recipe.outQty);
    const eff = isRoot ? { me: req.me, te: req.te } : (o.bp[typeId] ?? defaultBpEfficiency(env, recipe, o));
    const me = recipe.kind === 'man' ? eff.me : 0;
    const te = recipe.kind === 'man' ? eff.te : 0;
    const matMod = recipe.kind === 'pi' ? 1 : mods[recipe.kind === 'rx' ? 'rx' : 'man'].mat;
    const mats = jobMaterials(recipe, runs, me, matMod);
    const timeSec = jobTime(env, recipe, runs, te);
    totalTimeSec += timeSec;
    jobs.set(typeId, {
      typeId,
      recipe,
      kind: recipe.kind,
      runs,
      needed,
      produced: runs * recipe.outQty,
      surplus: runs * recipe.outQty - needed,
      me,
      te,
      mats,
      timeSec,
      missingSkills: missingSkills(env, recipe.skills),
      consumers: consumers.get(typeId) ?? 0,
      depth: depth.get(typeId) ?? 0,
    });
    for (const [matId, qty] of mats) {
      consumers.set(matId, (consumers.get(matId) ?? 0) + 1);
      if (chosen.has(matId) && position.get(matId)! > position.get(typeId)!) {
        demand.set(matId, (demand.get(matId) ?? 0) + qty);
      } else {
        raw.set(matId, (raw.get(matId) ?? 0) + qty);
        if (sde.recipes.has(matId)) buildable.add(matId);
      }
    }
  }
  for (const job of jobs.values()) job.consumers = consumers.get(job.typeId) ?? 0;

  return { rootId: req.typeId, jobs, order, raw, buildable, totalTimeSec };
}

/** Every type id whose price matters for costing this plan. */
export function planTypeIds(plan: Plan): number[] {
  const ids = new Set<number>([plan.rootId]);
  for (const job of plan.jobs.values()) {
    ids.add(job.typeId);
    for (const [id] of job.recipe.mats) ids.add(id);
  }
  for (const id of plan.raw.keys()) ids.add(id);
  return [...ids];
}
