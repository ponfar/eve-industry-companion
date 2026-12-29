#!/usr/bin/env node
// Rebuilds public/data/*.json from CCP's official Static Data Export (JSON Lines edition).
//
//   npm run update-data              download the latest export and convert it
//   npm run update-data -- sde.zip   convert a zip you already downloaded
//
// Run this after an EVE patch that changes blueprints, items or star systems.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';

const SDE_URL = 'https://developers.eveonline.com/static-data/eve-online-static-data-latest-jsonl.zip';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
const FILES = ['_sde', 'types', 'groups', 'categories', 'blueprints', 'planetSchematics', 'typeDogma', 'mapSolarSystems', 'mapRegions'];

const CATEGORY_SKILL = 16;
const GROUP_DECRYPTOR = 1304;
// Dogma attributes that carry industry bonuses on skills.
const SKILL_ATTRS = { 440: 'manTime', 1961: 'advInd', 468: 'meRes', 453: 'teRes', 452: 'copy', 2660: 'rxTime', 1982: 'manTimeReq' };
const DECRYPTOR_ATTRS = { prob: 1112, me: 1113, te: 1114, runs: 1124 };

async function loadZip() {
  const arg = process.argv[2];
  if (arg) return readFileSync(arg);
  console.log(`Downloading ${SDE_URL} …`);
  const res = await fetch(SDE_URL);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const zip = await loadZip();
const wanted = new Set(FILES.map((f) => `${f}.jsonl`));
const entries = unzipSync(new Uint8Array(zip), { filter: (f) => wanted.has(f.name) });
const rows = (name) => {
  const data = entries[`${name}.jsonl`];
  if (!data) throw new Error(`${name}.jsonl is missing from the export; its format may have changed.`);
  const out = new Map();
  for (const line of strFromU8(data).split('\n')) {
    if (!line) continue;
    const row = JSON.parse(line);
    out.set(row._key, row);
  }
  return out;
};

const meta = rows('_sde').get('sde');
const types = rows('types');
const groups = rows('groups');
const categories = rows('categories');
const dogma = rows('typeDogma');
const attrs = (typeId) => Object.fromEntries((dogma.get(typeId)?.dogmaAttributes ?? []).map((a) => [a.attributeID, a.value]));
const published = (typeId) => types.get(typeId)?.published === true;

// ---- blueprints
const activity = (a, withProbability = false) => {
  if (!a) return null;
  const r = { t: a.time ?? 0 };
  if (a.materials?.length) r.m = a.materials.filter((m) => types.has(m.typeID)).map((m) => [m.typeID, m.quantity]);
  if (a.products?.length) {
    r.p = a.products.filter((p) => published(p.typeID)).map((p) => (withProbability ? [p.typeID, p.quantity, p.probability ?? 0] : [p.typeID, p.quantity]));
  }
  if (a.skills?.length) r.s = a.skills.map((s) => [s.typeID, s.level]);
  return r;
};

const blueprints = {};
for (const [bpId, bp] of rows('blueprints')) {
  if (!published(bpId)) continue;
  const A = bp.activities ?? {};
  const o = { max: bp.maxProductionLimit ?? 1 };
  const man = activity(A.manufacturing);
  const rx = activity(A.reaction);
  const inv = activity(A.invention, true);
  if (man?.p?.length) o.man = man;
  if (rx?.p?.length) o.rx = rx;
  if (inv?.p?.length) o.inv = inv;
  if (!o.man && !o.rx && !o.inv) continue;
  if (A.copying) o.copy = A.copying.time ?? 0;
  if (A.research_material) o.me = A.research_material.time ?? 0;
  if (A.research_time) o.te = A.research_time.time ?? 0;
  blueprints[bpId] = o;
}
// Invention only matters when it leads to a blueprint we kept.
for (const [bpId, o] of Object.entries(blueprints)) {
  if (!o.inv) continue;
  o.inv.p = o.inv.p.filter((p) => blueprints[p[0]]);
  if (!o.inv.p.length) delete o.inv;
  if (!o.man && !o.rx && !o.inv) delete blueprints[bpId];
}

const used = new Set();
for (const [bpId, o] of Object.entries(blueprints)) {
  used.add(Number(bpId));
  for (const act of [o.man, o.rx, o.inv]) for (const key of ['m', 'p', 's']) for (const x of act?.[key] ?? []) used.add(x[0]);
}

// ---- planetary schematics
const schematics = [];
for (const s of rows('planetSchematics').values()) {
  const m = s.types.filter((t) => t.isInput).map((t) => [t._key, t.quantity]);
  const p = s.types.filter((t) => !t.isInput).map((t) => [t._key, t.quantity]);
  schematics.push({ t: s.cycleTime, m, p });
  for (const x of [...m, ...p]) used.add(x[0]);
}

// ---- decryptors and skills
const decryptors = [];
const skills = {};
for (const [typeId, t] of types) {
  if (!t.published) continue;
  if (t.groupID === GROUP_DECRYPTOR) {
    const a = attrs(typeId);
    decryptors.push({ id: typeId, prob: a[DECRYPTOR_ATTRS.prob] ?? 1, me: a[DECRYPTOR_ATTRS.me] ?? 0, te: a[DECRYPTOR_ATTRS.te] ?? 0, runs: a[DECRYPTOR_ATTRS.runs] ?? 0 });
    used.add(typeId);
  } else if (groups.get(t.groupID)?.categoryID === CATEGORY_SKILL) {
    const a = attrs(typeId);
    const bonus = {};
    for (const [attrId, key] of Object.entries(SKILL_ATTRS)) if (a[attrId] !== undefined) bonus[key] = a[attrId];
    if (Object.keys(bonus).length || used.has(typeId)) {
      skills[typeId] = bonus;
      used.add(typeId);
    }
  }
}

// ---- the types, groups and categories those reference
const outTypes = {};
const outGroups = {};
const outCategories = {};
for (const typeId of [...used].sort((a, b) => a - b)) {
  const t = types.get(typeId);
  if (!t) continue;
  const e = { n: t.name?.en ?? `Type ${typeId}`, g: t.groupID, v: t.volume ?? 0 };
  if (t.portionSize && t.portionSize !== 1) e.ps = t.portionSize;
  if (t.metaGroupID) e.mg = t.metaGroupID;
  if (!t.marketGroupID) e.nm = 1;
  outTypes[typeId] = e;
  const g = groups.get(t.groupID);
  if (g) {
    outGroups[t.groupID] = { n: g.name?.en ?? '', c: g.categoryID };
    outCategories[g.categoryID] = categories.get(g.categoryID)?.name?.en ?? '';
  }
}

// ---- star systems
const regions = {};
for (const [id, r] of rows('mapRegions')) regions[id] = r.name?.en ?? String(id);
const systems = [...rows('mapSolarSystems')]
  .map(([id, s]) => [id, s.name?.en ?? String(id), Math.round((s.securityStatus ?? 0) * 1000) / 1000, s.regionID])
  .sort((a, b) => a[0] - b[0]);

mkdirSync(OUT, { recursive: true });
const version = `build ${meta?.buildNumber ?? '?'} (${String(meta?.releaseDate ?? '').slice(0, 10)})`;
writeFileSync(join(OUT, 'industry.json'), JSON.stringify({ version, types: outTypes, groups: outGroups, categories: outCategories, blueprints, schematics, decryptors, skills }));
writeFileSync(join(OUT, 'systems.json'), JSON.stringify({ systems, regions }));
console.log(`Static data ${version}: ${Object.keys(blueprints).length} blueprints, ${Object.keys(outTypes).length} items, ${Object.keys(skills).length} skills, ${systems.length} systems → ${OUT}`);
