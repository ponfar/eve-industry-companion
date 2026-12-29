// Invention: chance, resulting blueprint copy and the cost it adds to each manufactured run.
import type { InventionSource, Mat } from './sde';
import { type Env, inventionChance, inventionTime } from './industry';
import { installFee, type Market, type TradeSettings } from './costing';

export interface InventionResult {
  source: InventionSource;
  chance: number;
  /** runs / ME / TE of the invented blueprint copy */
  runs: number;
  me: number;
  te: number;
  mats: Mat[];
  materialCost: number;
  fee: number;
  attemptCost: number;
  costPerSuccess: number;
  costPerRun: number;
  timeSec: number;
  missingPrices: number[];
}

export function inventionFor(env: Env, market: Market, trade: TradeSettings, productBpId: number, decryptorId: number | null): InventionResult | null {
  const sources = env.sde.invention.get(productBpId);
  if (!sources?.length) return null;
  const source = [...sources].sort((a, b) => b.probability - a.probability)[0];
  const dec = env.sde.decryptors.find((d) => d.id === decryptorId);
  const chance = inventionChance(env, source.probability, source.act.s ?? [], dec?.prob ?? 1);
  const mats: Mat[] = [...(source.act.m ?? [])];
  if (dec) mats.push([dec.id, 1]);
  const missingPrices: number[] = [];
  let materialCost = 0;
  for (const [id, q] of mats) {
    const p = market.price(id, trade.materialSide);
    if (p === undefined) missingPrices.push(id);
    materialCost += (p ?? 0) * q;
  }
  // Job value for invention is 2% of the estimated item value of one run of the invented blueprint.
  let eiv = 0;
  for (const [id, q] of env.sde.blueprints[productBpId]?.man?.m ?? []) eiv += q * market.adjusted(id);
  const fee = installFee(env, market, trade, 'sci', 'invention', eiv * 0.02);
  const attemptCost = materialCost + fee;
  const runs = source.runs + (dec?.runs ?? 0);
  const costPerSuccess = chance > 0 ? attemptCost / chance : Infinity;
  return {
    source,
    chance,
    runs,
    me: 2 + (dec?.me ?? 0),
    te: 4 + (dec?.te ?? 0),
    mats,
    materialCost,
    fee,
    attemptCost,
    costPerSuccess,
    costPerRun: costPerSuccess / runs,
    timeSec: inventionTime(env, source.act.t),
    missingPrices,
  };
}
