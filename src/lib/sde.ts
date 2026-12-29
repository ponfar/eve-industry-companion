// Static game data (pre-processed from CCP's Static Data Export into public/data).

export type Mat = [typeId: number, qty: number];
export type Prod = [typeId: number, qty: number, probability?: number];

export interface Activity {
  /** base time in seconds per run */
  t: number;
  m?: Mat[];
  p?: Prod[];
  s?: Mat[]; // [skillTypeId, level]
}

export interface Blueprint {
  max: number;
  man?: Activity;
  rx?: Activity;
  copy?: number;
  me?: number;
  te?: number;
  inv?: Activity;
}

export interface SdeType {
  n: string;
  g: number;
  v: number;
  ps?: number;
  mg?: number;
  nm?: 1;
}

export interface SkillBonus {
  manTime?: number;
  advInd?: number;
  meRes?: number;
  teRes?: number;
  copy?: number;
  rxTime?: number;
  /** % manufacturing time per level, applies when the skill is required by the blueprint */
  manTimeReq?: number;
}

export interface Decryptor {
  id: number;
  prob: number;
  me: number;
  te: number;
  runs: number;
}

interface RawSde {
  version: string;
  types: Record<string, SdeType>;
  groups: Record<string, { n: string; c: number }>;
  categories: Record<string, string>;
  blueprints: Record<string, Blueprint>;
  schematics: { t: number; m: Mat[]; p: Mat[] }[];
  decryptors: Decryptor[];
  skills: Record<string, SkillBonus>;
}

export type RecipeKind = 'man' | 'rx' | 'pi';

export interface Recipe {
  kind: RecipeKind;
  /** blueprint / formula type id (0 for planetary schematics) */
  bpId: number;
  productId: number;
  outQty: number;
  time: number;
  mats: Mat[];
  skills: Mat[];
  maxRuns: number;
}

export interface InventionSource {
  /** blueprint (or relic) the invention job runs on */
  sourceBpId: number;
  probability: number;
  /** runs on the resulting blueprint copy, before decryptors */
  runs: number;
  act: Activity;
}

export interface Sde {
  version: string;
  types: Record<number, SdeType>;
  groups: Record<number, { n: string; c: number }>;
  categories: Record<number, string>;
  blueprints: Record<number, Blueprint>;
  decryptors: Decryptor[];
  skills: Record<number, SkillBonus>;
  /** product type id -> how it is made */
  recipes: Map<number, Recipe>;
  /** invented blueprint id -> where it comes from */
  invention: Map<number, InventionSource[]>;
  /** everything that can be built, for search */
  products: { id: number; name: string; lower: string; kind: RecipeKind; group: string; category: string }[];
  name(id: number): string;
  groupName(id: number): string;
  categoryName(id: number): string;
}

export function indexSde(raw: RawSde): Sde {
  const types = raw.types as unknown as Record<number, SdeType>;
  const groups = raw.groups as unknown as Record<number, { n: string; c: number }>;
  const categories = raw.categories as unknown as Record<number, string>;
  const blueprints = raw.blueprints as unknown as Record<number, Blueprint>;
  const recipes = new Map<number, Recipe>();
  const invention = new Map<number, InventionSource[]>();

  for (const [id, bp] of Object.entries(raw.blueprints)) {
    const bpId = Number(id);
    for (const kind of ['man', 'rx'] as const) {
      const a = bp[kind];
      if (!a?.p?.length) continue;
      const [productId, outQty] = a.p[0];
      // A few products have more than one blueprint; keep the first.
      if (recipes.has(productId)) continue;
      recipes.set(productId, {
        kind,
        bpId,
        productId,
        outQty,
        time: a.t,
        mats: a.m ?? [],
        skills: a.s ?? [],
        maxRuns: bp.max,
      });
    }
    if (bp.inv?.p) {
      for (const [prodBp, runs, probability] of bp.inv.p) {
        const list = invention.get(prodBp) ?? [];
        list.push({ sourceBpId: bpId, probability: probability ?? 0, runs, act: bp.inv });
        invention.set(prodBp, list);
      }
    }
  }
  for (const s of raw.schematics) {
    const [productId, outQty] = s.p[0];
    if (recipes.has(productId)) continue;
    recipes.set(productId, { kind: 'pi', bpId: 0, productId, outQty, time: s.t, mats: s.m, skills: [], maxRuns: 1e9 });
  }

  const name = (id: number) => types[id]?.n ?? `Type ${id}`;
  const groupName = (id: number) => groups[types[id]?.g]?.n ?? '';
  const categoryName = (id: number) => categories[groups[types[id]?.g]?.c] ?? '';

  const products = [...recipes.values()]
    .filter((r) => r.kind !== 'pi')
    .map((r) => ({
      id: r.productId,
      name: name(r.productId),
      lower: name(r.productId).toLowerCase(),
      kind: r.kind,
      group: groupName(r.productId),
      category: categoryName(r.productId),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    version: raw.version,
    types,
    groups,
    categories,
    blueprints,
    decryptors: raw.decryptors,
    skills: raw.skills as unknown as Record<number, SkillBonus>,
    recipes,
    invention,
    products,
    name,
    groupName,
    categoryName,
  };
}

export interface SolarSystem {
  id: number;
  name: string;
  security: number;
  regionId: number;
}

export interface Universe {
  systems: Map<number, SolarSystem>;
  list: SolarSystem[];
  regions: Record<number, string>;
}

export async function loadSde(base = './data'): Promise<Sde> {
  const res = await fetch(`${base}/industry.json`);
  if (!res.ok) throw new Error(`Could not load game data (${res.status})`);
  return indexSde(await res.json());
}

export async function loadUniverse(base = './data'): Promise<Universe> {
  const res = await fetch(`${base}/systems.json`);
  if (!res.ok) throw new Error(`Could not load star systems (${res.status})`);
  const raw = (await res.json()) as { systems: [number, string, number, number][]; regions: Record<number, string> };
  const list = raw.systems.map(([id, name, security, regionId]) => ({ id, name, security, regionId }));
  return { systems: new Map(list.map((s) => [s.id, s])), list, regions: raw.regions };
}

export function searchProducts(sde: Sde, query: string, limit = 30) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/);
  const hits: { p: Sde['products'][number]; score: number }[] = [];
  for (const p of sde.products) {
    if (!words.every((w) => p.lower.includes(w))) continue;
    const score = (p.lower === q ? 0 : p.lower.startsWith(q) ? 1 : p.lower.includes(q) ? 2 : 3) * 1000 + p.lower.length;
    hits.push({ p, score });
  }
  hits.sort((a, b) => a.score - b.score);
  return hits.slice(0, limit).map((h) => h.p);
}
