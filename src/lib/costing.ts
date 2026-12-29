// Turns a build plan into ISK: material cost, job installation fees, revenue and profit.
import type { Plan, Job } from './planner';
import type { Env, FacilityRole } from './industry';
import { roleMods } from './industry';

export type PriceSide = 'sell' | 'buy';
export type IndexActivity = 'manufacturing' | 'reaction' | 'researching_material_efficiency' | 'researching_time_efficiency' | 'copying' | 'invention';

export interface Market {
  /** best hub price for the side, falling back to the universe average; undefined when unknown */
  price(typeId: number, side: PriceSide): number | undefined;
  /** CCP's adjusted price, used for estimated item value */
  adjusted(typeId: number): number;
  /** system cost index for an activity (0 when unknown) */
  costIndex(systemId: number | null, activity: IndexActivity): number;
}

export interface TradeSettings {
  /** price side used when acquiring materials: 'sell' = buy from sell orders now, 'buy' = place buy orders */
  materialSide: PriceSide;
  /** price side used when selling the product: 'sell' = list sell orders, 'buy' = dump to buy orders */
  productSide: PriceSide;
  salesTaxPct: number;
  brokerFeePct: number;
  /** SCC surcharge added to every industry job, percent of job value */
  sccSurchargePct: number;
}

export interface JobCost {
  eiv: number;
  fee: number;
  /** cost of all inputs (built inputs at build cost, bought inputs at market) */
  inputs: number;
  total: number;
  unitCost: number;
  /** market price of one unit, for build-vs-buy comparison */
  unitMarket: number | undefined;
}

export interface PlanCost {
  jobs: Map<number, JobCost>;
  raw: Map<number, { qty: number; unit: number | undefined; total: number }>;
  materials: number;
  fees: number;
  extra: number;
  total: number;
  productQty: number;
  unitCost: number;
  revenueGross: number;
  revenueNet: number;
  profit: number;
  margin: number;
  iskPerHour: number;
  missingPrices: number[];
  volume: number;
}

/** Fee to install a job with the given estimated value. */
export function installFee(env: Env, market: Market, t: TradeSettings, role: FacilityRole, activity: IndexActivity, jobValue: number): number {
  const f = env.facilities[role];
  const idx = market.costIndex(f.systemId, activity);
  const cost = roleMods(env, role).cost;
  return jobValue * (idx * cost + f.taxPct / 100 + t.sccSurchargePct / 100);
}

export function jobEiv(job: Pick<Job, 'recipe' | 'runs'>, market: Market): number {
  let v = 0;
  for (const [id, q] of job.recipe.mats) v += q * market.adjusted(id);
  return v * job.runs;
}

export function costPlan(env: Env, plan: Plan, market: Market, t: TradeSettings, extraCost = 0): PlanCost {
  const missing = new Set<number>();
  const unit = new Map<number, number>();
  const raw: PlanCost['raw'] = new Map();
  let materials = 0;
  let volume = 0;
  for (const [id, qty] of plan.raw) {
    const p = market.price(id, t.materialSide);
    if (p === undefined) missing.add(id);
    const total = (p ?? 0) * qty;
    raw.set(id, { qty, unit: p, total });
    unit.set(id, p ?? 0);
    materials += total;
    volume += (env.sde.types[id]?.v ?? 0) * qty;
  }

  const jobs = new Map<number, JobCost>();
  let fees = 0;
  // Inputs before consumers.
  for (const typeId of [...plan.order].reverse()) {
    const job = plan.jobs.get(typeId)!;
    let eiv = 0;
    let fee = 0;
    if (job.kind !== 'pi') {
      eiv = jobEiv(job, market);
      fee = installFee(env, market, t, job.kind === 'rx' ? 'rx' : 'man', job.kind === 'rx' ? 'reaction' : 'manufacturing', eiv);
    }
    let inputs = 0;
    for (const [id, q] of job.mats) inputs += q * (unit.get(id) ?? 0);
    const total = inputs + fee;
    const unitCost = total / job.produced;
    unit.set(typeId, unitCost);
    fees += fee;
    jobs.set(typeId, { eiv, fee, inputs, total, unitCost, unitMarket: market.price(typeId, t.materialSide) });
  }

  const root = plan.jobs.get(plan.rootId)!;
  const productQty = root.produced;
  const sellPrice = market.price(plan.rootId, t.productSide);
  if (sellPrice === undefined) missing.add(plan.rootId);
  const revenueGross = (sellPrice ?? 0) * productQty;
  const feePct = t.salesTaxPct + (t.productSide === 'sell' ? t.brokerFeePct : 0);
  const revenueNet = revenueGross * (1 - feePct / 100);
  const total = materials + fees + extraCost;
  const profit = revenueNet - total;
  return {
    jobs,
    raw,
    materials,
    fees,
    extra: extraCost,
    total,
    productQty,
    unitCost: total / productQty,
    revenueGross,
    revenueNet,
    profit,
    margin: total > 0 ? profit / total : 0,
    iskPerHour: plan.totalTimeSec > 0 ? profit / (plan.totalTimeSec / 3600) : 0,
    missingPrices: [...missing],
    volume,
  };
}
