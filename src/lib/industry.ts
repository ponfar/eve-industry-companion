// Core industry formulas: material requirements, job times, facility and skill modifiers.
import type { Mat, Recipe, Sde } from './sde';

export type SecBand = 'high' | 'low' | 'null';
export type FacilityKind = 'npc' | 'raitaru' | 'azbel' | 'sotiyo' | 'athanor' | 'tatara' | 'other';
export type RigTier = 0 | 1 | 2;
export type FacilityRole = 'man' | 'rx' | 'sci';

export interface Facility {
  kind: FacilityKind;
  name: string;
  systemId: number | null;
  /** material-efficiency rig covering the jobs run here: none / T1 / T2 */
  meRig: RigTier;
  /** time-efficiency rig covering the jobs run here */
  teRig: RigTier;
  /** facility tax, percent of estimated item value */
  taxPct: number;
}

export const FACILITY_LABEL: Record<FacilityKind, string> = {
  npc: 'NPC station',
  raitaru: 'Raitaru',
  azbel: 'Azbel',
  sotiyo: 'Sotiyo',
  athanor: 'Athanor',
  tatara: 'Tatara',
  other: 'Other structure (no industry bonus)',
};

/** Upwell structure type ids, used to recognise where the character is docked. */
export const STRUCTURE_TYPE_KIND: Record<number, FacilityKind> = {
  35825: 'raitaru',
  35826: 'azbel',
  35827: 'sotiyo',
  35835: 'athanor',
  35836: 'tatara',
};

// Hull role bonuses (dogma: strEngMatBonus / strEngCostBonus / strEngTimeBonus / strReactionTimeMultiplier).
const ENGINEERING: Partial<Record<FacilityKind, { mat: number; cost: number; time: number }>> = {
  raitaru: { mat: 0.99, cost: 0.97, time: 0.85 },
  azbel: { mat: 0.99, cost: 0.96, time: 0.8 },
  sotiyo: { mat: 0.99, cost: 0.95, time: 0.7 },
};
const REACTION_TIME: Partial<Record<FacilityKind, number>> = { tatara: 0.75 };

const RIG_MAT_PCT = [0, 2, 2.4];
const RIG_TIME_PCT = [0, 20, 24];
/** Rig strength multipliers by security band. */
const ENG_RIG_SEC: Record<SecBand, number> = { high: 1, low: 1.9, null: 2.1 };
const RX_RIG_SEC: Record<SecBand, number> = { high: 1, low: 1, null: 1.1 };

export function secBand(security: number | undefined): SecBand {
  if (security === undefined) return 'high';
  if (security >= 0.45) return 'high';
  if (security > 0) return 'low';
  return 'null';
}

export interface Mods {
  mat: number;
  time: number;
  cost: number;
}

export function facilityMods(f: Facility, role: FacilityRole, band: SecBand): Mods {
  const mods: Mods = { mat: 1, time: 1, cost: 1 };
  const isStructure = f.kind !== 'npc';
  if (role === 'rx') {
    mods.time *= REACTION_TIME[f.kind] ?? 1;
    if (f.kind === 'athanor' || f.kind === 'tatara') {
      mods.mat *= 1 - (RIG_MAT_PCT[f.meRig] / 100) * RX_RIG_SEC[band];
      mods.time *= 1 - (RIG_TIME_PCT[f.teRig] / 100) * RX_RIG_SEC[band];
    }
    return mods;
  }
  const eng = ENGINEERING[f.kind];
  if (eng) {
    mods.time *= eng.time;
    mods.cost *= eng.cost;
    if (role === 'man') mods.mat *= eng.mat;
  }
  if (isStructure) {
    // Engineering rigs can be fitted to any Upwell structure with the right service module.
    if (role === 'man') mods.mat *= 1 - (RIG_MAT_PCT[f.meRig] / 100) * ENG_RIG_SEC[band];
    mods.time *= 1 - (RIG_TIME_PCT[f.teRig] / 100) * ENG_RIG_SEC[band];
  }
  return mods;
}

/** Well-known skill type ids. */
export const SKILL = {
  industry: 3380,
  advancedIndustry: 3388,
  metallurgy: 3409,
  research: 3403,
  science: 3402,
  reactions: 45746,
} as const;

export type SkillLevels = Record<number, number>;

export interface Env {
  sde: Sde;
  /** skill type id -> trained level; missing entries use `defaultSkillLevel` */
  skills: SkillLevels;
  defaultSkillLevel: number;
  facilities: Record<FacilityRole, Facility>;
  /** security status of a solar system, if known */
  security: (systemId: number | null) => number | undefined;
  /** extra manufacturing time reduction from implants, percent */
  implantTimePct: number;
}

export function skillLevel(env: Pick<Env, 'skills' | 'defaultSkillLevel'>, id: number): number {
  return env.skills[id] ?? env.defaultSkillLevel;
}

export function roleMods(env: Env, role: FacilityRole): Mods {
  const f = env.facilities[role];
  return facilityMods(f, role, secBand(env.security(f.systemId)));
}

/**
 * Units of one material for a whole job.
 * EVE rounds to 2 decimals before taking the ceiling, and never goes below one unit per run.
 */
export function materialQty(baseQty: number, runs: number, me: number, matMod: number): number {
  if (runs <= 0) return 0;
  if (baseQty === 1) return runs;
  const raw = runs * baseQty * (1 - me / 100) * matMod;
  return Math.max(runs, Math.ceil(Math.round(raw * 100) / 100));
}

export function jobMaterials(recipe: Recipe, runs: number, me: number, matMod: number): Mat[] {
  if (recipe.kind === 'pi') return recipe.mats.map(([id, q]) => [id, q * runs]);
  return recipe.mats.map(([id, q]) => [id, materialQty(q, runs, recipe.kind === 'man' ? me : 0, matMod)]);
}

/** Skill-based time multiplier for a manufacturing or reaction job. */
export function skillTimeMod(env: Env, recipe: Recipe): number {
  const { sde } = env;
  if (recipe.kind === 'pi') return 1;
  if (recipe.kind === 'rx') {
    const pct = sde.skills[SKILL.reactions]?.rxTime ?? -4;
    return 1 + (pct / 100) * skillLevel(env, SKILL.reactions);
  }
  let mod = 1;
  mod *= 1 + ((sde.skills[SKILL.industry]?.manTime ?? -4) / 100) * skillLevel(env, SKILL.industry);
  mod *= 1 + ((sde.skills[SKILL.advancedIndustry]?.advInd ?? -3) / 100) * skillLevel(env, SKILL.advancedIndustry);
  for (const [skillId] of recipe.skills) {
    const pct = sde.skills[skillId]?.manTimeReq;
    if (pct) mod *= 1 + (pct / 100) * skillLevel(env, skillId);
  }
  mod *= 1 - env.implantTimePct / 100;
  return mod;
}

/** Total job time in seconds. */
export function jobTime(env: Env, recipe: Recipe, runs: number, te: number): number {
  if (recipe.kind === 'pi') return recipe.time * runs;
  const role: FacilityRole = recipe.kind === 'rx' ? 'rx' : 'man';
  const teMod = recipe.kind === 'man' ? 1 - te / 100 : 1;
  return recipe.time * runs * teMod * skillTimeMod(env, recipe) * roleMods(env, role).time;
}

export function missingSkills(env: Env, skills: Mat[]): Mat[] {
  return skills.filter(([id, level]) => skillLevel(env, id) < level);
}

// ---------------------------------------------------------------- research

/** Time multipliers for researching to level 1..10 (the SDE stores the level-1 time). */
export const RESEARCH_LEVEL_MULT = [0, 105, 250, 595, 1414, 3360, 8000, 19000, 45255, 107700, 256000];

function researchLevelUnits(from: number, to: number): number {
  let units = 0;
  for (let l = from + 1; l <= to; l++) units += RESEARCH_LEVEL_MULT[l];
  return units / 105;
}

function scienceTimeMod(env: Env, skillId: number, key: 'meRes' | 'teRes' | 'copy'): number {
  const pct = env.sde.skills[skillId]?.[key] ?? -5;
  const adv = env.sde.skills[SKILL.advancedIndustry]?.advInd ?? -3;
  return (
    (1 + (pct / 100) * skillLevel(env, skillId)) *
    (1 + (adv / 100) * skillLevel(env, SKILL.advancedIndustry)) *
    roleMods(env, 'sci').time
  );
}

/** Seconds to research material efficiency from level `from` to `to` (levels are 0-10, i.e. ME 0%-10%). */
export function meResearchTime(env: Env, baseTime: number, from: number, to: number): number {
  return baseTime * researchLevelUnits(from, to) * scienceTimeMod(env, SKILL.metallurgy, 'meRes');
}

/** Seconds to research time efficiency from level `from` to `to` (levels are 0-10, i.e. TE 0%-20%). */
export function teResearchTime(env: Env, baseTime: number, from: number, to: number): number {
  return baseTime * researchLevelUnits(from, to) * scienceTimeMod(env, SKILL.research, 'teRes');
}

export function copyTime(env: Env, baseTime: number, copies: number, runsPerCopy: number): number {
  return baseTime * copies * runsPerCopy * scienceTimeMod(env, SKILL.science, 'copy');
}

export function inventionTime(env: Env, baseTime: number): number {
  const adv = env.sde.skills[SKILL.advancedIndustry]?.advInd ?? -3;
  return baseTime * (1 + (adv / 100) * skillLevel(env, SKILL.advancedIndustry)) * roleMods(env, 'sci').time;
}

/** Share of the full research job value represented by going from level `from` to `to`. */
export function researchValueUnits(from: number, to: number): number {
  return researchLevelUnits(from, to);
}

/** Invention success chance. Encryption skill counts 1/40 per level, the two science skills 1/30. */
export function inventionChance(env: Env, baseProbability: number, skills: Mat[], decryptorMult = 1): number {
  let enc = 0;
  let sci = 0;
  for (const [id] of skills) {
    const lvl = skillLevel(env, id);
    if (/Encryption Methods/i.test(env.sde.name(id))) enc += lvl;
    else sci += lvl;
  }
  return Math.min(1, baseProbability * (1 + sci / 30 + enc / 40) * decryptorMult);
}
