import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { indexSde } from './sde';
import { type Env, type Facility, copyTime, facilityMods, inventionChance, materialQty, meResearchTime } from './industry';
import { buildPlan, type PlanOptions } from './planner';
import { costPlan, type Market, type TradeSettings } from './costing';

const sde = indexSde(JSON.parse(readFileSync('public/data/industry.json', 'utf8')));
const id = (name: string) => {
  const p = Object.entries(sde.types).find(([, t]) => t.n === name);
  if (!p) throw new Error(`no type ${name}`);
  return Number(p[0]);
};
const npc: Facility = { kind: 'npc', name: '', systemId: 1, meRig: 0, teRig: 0, taxPct: 0.25 };
const env = (over: Partial<Env> = {}): Env => ({
  sde,
  skills: {},
  defaultSkillLevel: 5,
  facilities: { man: npc, rx: { ...npc, kind: 'tatara' }, sci: npc },
  security: () => 0.9,
  implantTimePct: 0,
  ...over,
});
const opts = (over: Partial<PlanOptions> = {}): PlanOptions => ({
  buildComponents: true,
  runReactions: true,
  expandPlanetary: false,
  buy: {},
  bp: {},
  componentMe: 10,
  componentTe: 20,
  ...over,
});
const TRIT = 34;

describe('material formula', () => {
  it('applies ME and rounds up per job', () => {
    expect(materialQty(32000, 1, 10, 1)).toBe(28800);
    expect(materialQty(32000, 1, 10, 0.99)).toBe(28512);
    expect(materialQty(5, 1, 10, 1)).toBe(5); // ceil(4.5)
    expect(materialQty(5, 10, 10, 1)).toBe(45);
    expect(materialQty(1, 7, 10, 0.9)).toBe(7); // never below one per run
  });
  it('rounds to two decimals before the ceiling', () => {
    // 3 runs x 100 x 0.9 x 0.99 x 0.958 = 256.0734 -> 257; 10 x 10 x 0.9 = 90.000000001-style noise must not become 91
    expect(materialQty(10, 10, 10, 1)).toBe(90);
    expect(materialQty(100, 3, 10, 0.99 * 0.958)).toBe(257);
  });
});

describe('facility modifiers', () => {
  it('scales rigs by security', () => {
    const f: Facility = { ...npc, kind: 'sotiyo', meRig: 2, teRig: 2 };
    expect(facilityMods(f, 'man', 'high').mat).toBeCloseTo(0.99 * 0.976, 6);
    expect(facilityMods(f, 'man', 'null').mat).toBeCloseTo(0.99 * (1 - 0.024 * 2.1), 6);
    expect(facilityMods(f, 'man', 'null').time).toBeCloseTo(0.7 * (1 - 0.24 * 2.1), 6);
    expect(facilityMods(f, 'man', 'high').cost).toBeCloseTo(0.95, 6);
    expect(facilityMods(npc, 'man', 'high')).toEqual({ mat: 1, time: 1, cost: 1 });
    expect(facilityMods({ ...npc, kind: 'tatara', teRig: 1 }, 'rx', 'null').time).toBeCloseTo(0.75 * (1 - 0.2 * 1.1), 6);
  });
});

describe('planner', () => {
  it('builds a Rifter from minerals', () => {
    const plan = buildPlan(env(), { typeId: id('Rifter'), runs: 1, me: 10, te: 20, options: opts() })!;
    expect(plan.jobs.size).toBe(1);
    expect(plan.raw.get(TRIT)).toBe(28800);
    // 6000s x 0.8 (TE 20) x 0.8 (Industry V) x 0.85 (Advanced Industry V)
    expect(plan.totalTimeSec).toBeCloseTo(3264, 3);
  });
  it('uses skills and structures for time', () => {
    const e = env({ skills: { 3380: 3, 3388: 0 }, facilities: { man: { ...npc, kind: 'raitaru' }, rx: npc, sci: npc } });
    const plan = buildPlan(e, { typeId: id('Rifter'), runs: 2, me: 0, te: 0, options: opts() })!;
    expect(plan.totalTimeSec).toBeCloseTo(6000 * 2 * 0.88 * 0.85, 3);
    expect(plan.raw.get(TRIT)).toBe(63360); // 2 x 32000 x 0.99
  });
  it('expands a T2 ship through components and reactions to raw inputs', () => {
    const plan = buildPlan(env(), { typeId: id('Wolf'), runs: 1, me: 2, te: 4, options: opts() })!;
    const kinds = new Set([...plan.jobs.values()].map((j) => j.kind));
    expect(kinds.has('man') && kinds.has('rx')).toBe(true);
    // every job's inputs are either another job or a bought raw material
    for (const job of plan.jobs.values()) {
      expect(job.produced).toBeGreaterThanOrEqual(job.needed);
      for (const [m] of job.mats) expect(plan.jobs.has(m) || plan.raw.has(m)).toBe(true);
    }
    // nothing that is being built is also on the shopping list
    for (const m of plan.raw.keys()) expect(plan.jobs.has(m)).toBe(false);
    // the T1 hull is built in-house and minerals end up on the shopping list
    expect(plan.jobs.has(id('Rifter'))).toBe(true);
    expect(plan.raw.get(TRIT)).toBeGreaterThan(0);
    // consumers always come before their inputs
    const pos = new Map(plan.order.map((t, i) => [t, i]));
    for (const job of plan.jobs.values()) for (const [m] of job.mats) if (plan.jobs.has(m)) expect(pos.get(m)!).toBeGreaterThan(pos.get(job.typeId)!);
  });
  it('honours buy overrides and switches', () => {
    const wolf = id('Wolf');
    const noRx = buildPlan(env(), { typeId: wolf, runs: 1, me: 2, te: 4, options: opts({ runReactions: false }) })!;
    expect([...noRx.jobs.values()].some((j) => j.kind === 'rx')).toBe(false);
    const buyHull = buildPlan(env(), { typeId: wolf, runs: 1, me: 2, te: 4, options: opts({ buy: { [id('Rifter')]: true } }) })!;
    expect(buyHull.raw.get(id('Rifter'))).toBe(1);
    expect(buyHull.buildable.has(id('Rifter'))).toBe(true);
    const flat = buildPlan(env(), { typeId: wolf, runs: 1, me: 2, te: 4, options: opts({ buildComponents: false, runReactions: false }) })!;
    expect(flat.jobs.size).toBe(1);
  });
  it('plans every buildable item without cycles or NaN', () => {
    const e = env();
    for (const p of sde.products) {
      const plan = buildPlan(e, { typeId: p.id, runs: 3, me: 10, te: 20, options: opts({ expandPlanetary: true }) })!;
      expect(Number.isFinite(plan.totalTimeSec)).toBe(true);
      for (const q of plan.raw.values()) expect(q > 0 && Number.isInteger(q)).toBe(true);
    }
  });
});

describe('costing', () => {
  const market: Market = { price: () => 10, adjusted: () => 5, costIndex: () => 0.05 };
  const trade: TradeSettings = { materialSide: 'sell', productSide: 'sell', salesTaxPct: 0, brokerFeePct: 0, sccSurchargePct: 4 };
  it('adds materials and job fees', () => {
    const rifter = id('Rifter');
    const plan = buildPlan(env(), { typeId: rifter, runs: 1, me: 10, te: 20, options: opts() })!;
    const cost = costPlan(env(), plan, market, trade);
    const units = [...plan.raw.values()].reduce((a, b) => a + b, 0);
    const base = sde.recipes.get(rifter)!.mats.reduce((a, [, q]) => a + q, 0);
    expect(cost.materials).toBe(units * 10);
    // EIV uses ME0 quantities at adjusted price; fee = EIV x (index + 0.25% tax + 4% SCC)
    expect(cost.fees).toBeCloseTo(base * 5 * (0.05 + 0.0025 + 0.04), 6);
    expect(cost.profit).toBeCloseTo(10 - cost.total, 6);
  });
});

describe('science', () => {
  it('research and copy times', () => {
    // Rifter blueprint: ME research level 1 base 2100s; all skills V in an NPC station
    expect(meResearchTime(env(), 2100, 0, 1)).toBeCloseTo(2100 * 0.75 * 0.85, 3);
    expect(meResearchTime(env(), 2100, 0, 10)).toBeCloseTo((2100 * (105 + 250 + 595 + 1414 + 3360 + 8000 + 19000 + 45255 + 107700 + 256000)) / 105 * 0.75 * 0.85, 0);
    expect(copyTime(env(), 4800, 2, 10)).toBeCloseTo(4800 * 20 * 0.75 * 0.85, 3);
  });
  it('invention chance', () => {
    const bp = sde.blueprints[sde.recipes.get(id('Rifter'))!.bpId];
    expect(inventionChance(env(), 0.3, bp.inv!.s!)).toBeCloseTo(0.3 * (1 + 10 / 30 + 5 / 40), 6);
    expect(inventionChance(env({ defaultSkillLevel: 0 }), 0.3, bp.inv!.s!)).toBeCloseTo(0.3, 6);
  });
});
