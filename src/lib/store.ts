// App state: user settings + character (persisted to localStorage) and market data caches.
import { useSyncExternalStore } from 'react';
import type { Facility, FacilityRole, FacilityKind } from './industry';
import { STRUCTURE_TYPE_KIND } from './industry';
import type { PlanOptions } from './planner';
import type { TradeSettings, Market, IndexActivity, PriceSide } from './costing';
import { HUBS, INDEX_ACTIVITIES, esiGet, esiGetAllPages, fetchCostIndices, fetchHubQuote, fetchUniversePrices, pool, type TradeHub } from './esi';
import { refreshTokens, type Tokens } from './sso';

export interface CharacterLocation {
  systemId: number;
  stationId?: number;
  structureId?: number;
  /** name of the station or structure, when docked */
  dockedName?: string;
  structureTypeId?: number;
}

export interface Character {
  tokens: Tokens;
  skills: Record<number, number>;
  totalSp: number;
  location?: CharacterLocation;
  /** best owned blueprint per blueprint type id */
  blueprints: Record<number, { me: number; te: number; original: boolean }>;
  syncedAt?: number;
}

export interface PlanState {
  typeId: number | null;
  runs: number;
  me: number;
  te: number;
  options: PlanOptions;
  includeInvention: boolean;
  decryptorId: number | null;
}

export interface AppState {
  clientId: string;
  character: Character | null;
  useCharacterSkills: boolean;
  /** keep facilities in sync with where the character is docked */
  followLocation: boolean;
  manualSkills: Record<number, number>;
  defaultSkillLevel: number;
  implantTimePct: number;
  facilities: Record<FacilityRole, Facility>;
  hubStationId: number;
  trade: TradeSettings;
  plan: PlanState;
  watchlist: number[];
}

const facility = (kind: FacilityKind, name: string, taxPct: number): Facility => ({ kind, name, systemId: 30000142, meRig: 0, teRig: 0, taxPct });

export const DEFAULT_STATE: AppState = {
  clientId: (import.meta.env?.VITE_EVE_CLIENT_ID as string | undefined) ?? '',
  character: null,
  useCharacterSkills: true,
  followLocation: true,
  manualSkills: {},
  defaultSkillLevel: 5,
  implantTimePct: 0,
  facilities: {
    man: facility('npc', '', 0.25),
    rx: { ...facility('athanor', '', 1), systemId: null },
    sci: facility('npc', '', 0.25),
  },
  hubStationId: HUBS[0].stationId,
  trade: { materialSide: 'sell', productSide: 'sell', salesTaxPct: 3.37, brokerFeePct: 1.5, sccSurchargePct: 4 },
  plan: {
    typeId: null,
    runs: 1,
    me: 10,
    te: 20,
    options: { buildComponents: true, runReactions: true, expandPlanetary: false, buy: {}, bp: {}, componentMe: 10, componentTe: 20 },
    includeInvention: true,
    decryptorId: null,
  },
  // Minerals, by default.
  watchlist: [34, 35, 36, 37, 38, 39, 40, 11399],
};

const KEY = 'eic.state.v1';

function loadState(): AppState {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!saved) return DEFAULT_STATE;
    return {
      ...DEFAULT_STATE,
      ...saved,
      clientId: saved.clientId || DEFAULT_STATE.clientId,
      facilities: { ...DEFAULT_STATE.facilities, ...saved.facilities },
      trade: { ...DEFAULT_STATE.trade, ...saved.trade },
      plan: { ...DEFAULT_STATE.plan, ...saved.plan, options: { ...DEFAULT_STATE.plan.options, ...saved.plan?.options } },
    };
  } catch {
    return DEFAULT_STATE;
  }
}

let state: AppState = typeof localStorage === 'undefined' ? DEFAULT_STATE : loadState();
const listeners = new Set<() => void>();

export function getState(): AppState {
  return state;
}

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage full or unavailable: keep working in memory */
  }
  listeners.forEach((l) => l());
}

export function updatePlan(patch: Partial<PlanState>): void {
  setState((s) => ({ plan: { ...s.plan, ...patch } }));
}

export function updateOptions(patch: Partial<PlanOptions>): void {
  setState((s) => ({ plan: { ...s.plan, options: { ...s.plan.options, ...patch } } }));
}

export function updateFacility(role: FacilityRole, patch: Partial<Facility>): void {
  setState((s) => ({ facilities: { ...s.facilities, [role]: { ...s.facilities[role], ...patch } } }));
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getState);
}

/** Skill levels the calculations should use right now. */
export function activeSkills(s: AppState): Record<number, number> {
  return s.character && s.useCharacterSkills ? s.character.skills : s.manualSkills;
}

export function currentHub(s: AppState): TradeHub {
  return HUBS.find((h) => h.stationId === s.hubStationId) ?? HUBS[0];
}

// ------------------------------------------------------------------ character sync

export async function accessToken(): Promise<string> {
  const c = state.character;
  if (!c) throw new Error('Not logged in');
  const tokens = await refreshTokens(state.clientId, c.tokens);
  if (tokens !== c.tokens) setState((s) => (s.character ? { character: { ...s.character, tokens } } : {}));
  return tokens.access;
}

export async function syncCharacter(): Promise<void> {
  const token = await accessToken();
  const id = state.character!.tokens.characterId;
  const [skills, loc, bps] = await Promise.all([
    esiGet<{ skills: { skill_id: number; trained_skill_level: number }[]; total_sp: number }>(`/characters/${id}/skills/`, { token }),
    esiGet<{ solar_system_id: number; station_id?: number; structure_id?: number }>(`/characters/${id}/location/`, { token }),
    esiGetAllPages<{ type_id: number; material_efficiency: number; time_efficiency: number; quantity: number }>(`/characters/${id}/blueprints/`, { token }).catch(() => []),
  ]);
  const location: CharacterLocation = { systemId: loc.data.solar_system_id, stationId: loc.data.station_id, structureId: loc.data.structure_id };
  try {
    if (location.stationId) {
      location.dockedName = (await esiGet<{ name: string }>(`/universe/stations/${location.stationId}/`)).data.name;
    } else if (location.structureId) {
      const st = (await esiGet<{ name: string; type_id?: number }>(`/universe/structures/${location.structureId}/`, { token })).data;
      location.dockedName = st.name;
      location.structureTypeId = st.type_id;
    }
  } catch {
    /* no docking access to read the structure: the system is still known */
  }
  const blueprints: Character['blueprints'] = {};
  for (const b of bps) {
    const original = b.quantity !== -2;
    const cur = blueprints[b.type_id];
    if (!cur || b.material_efficiency > cur.me || (b.material_efficiency === cur.me && b.time_efficiency > cur.te)) {
      blueprints[b.type_id] = { me: b.material_efficiency, te: b.time_efficiency, original };
    }
  }
  setState((s) =>
    s.character
      ? {
          character: {
            ...s.character,
            skills: Object.fromEntries(skills.data.skills.map((k) => [k.skill_id, k.trained_skill_level])),
            totalSp: skills.data.total_sp,
            location,
            blueprints,
            syncedAt: Date.now(),
          },
        }
      : {},
  );
  if (state.followLocation) applyLocation(location);
}

/** Point the facilities at the place the character is docked. Rigs cannot be read from the API, so they reset when the structure changes. */
export function applyLocation(loc: CharacterLocation): void {
  if (!loc.stationId && !loc.structureId) return;
  const patch = facilityFromLocation(loc);
  const roles: FacilityRole[] = patch.kind === 'athanor' || patch.kind === 'tatara' ? ['rx'] : ['man', 'sci'];
  setState((s) => {
    const facilities = { ...s.facilities };
    for (const role of roles) {
      const cur = facilities[role];
      const same = cur.name === patch.name && cur.systemId === patch.systemId && cur.kind === patch.kind;
      facilities[role] = same ? cur : { ...cur, meRig: 0, teRig: 0, ...patch };
    }
    return { facilities };
  });
}

/** Facility settings implied by where the character is docked. */
export function facilityFromLocation(loc: CharacterLocation): Partial<Facility> {
  if (loc.stationId) return { kind: 'npc', systemId: loc.systemId, name: loc.dockedName ?? '', taxPct: 0.25, meRig: 0, teRig: 0 };
  const kind = (loc.structureTypeId && STRUCTURE_TYPE_KIND[loc.structureTypeId]) || 'other';
  return { kind, systemId: loc.systemId, name: loc.dockedName ?? '' };
}

// ------------------------------------------------------------------ market data

interface Cached<T> {
  ts: number;
  data: T;
}

function readCache<T>(key: string): Cached<T> | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function writeCache<T>(key: string, data: T, ts = Date.now()): void {
  try {
    localStorage.setItem(key, JSON.stringify({ ts, data }));
  } catch {
    /* quota: prices simply will not survive a reload */
  }
}

type HubEntry = [sell: number | null, buy: number | null, ts: number, sellVol: number, buyVol: number];

export interface MarketState {
  /** type id -> [adjusted, average] */
  universe: Map<number, [number, number]>;
  universeTs: number;
  indices: Record<number, number[]>;
  indicesTs: number;
  hub: Record<number, HubEntry>;
  hubStationId: number;
  loading: number;
  error: string | null;
}

const HUB_TTL = 10 * 60_000;
const UNIVERSE_TTL = 60 * 60_000;

let market: MarketState = { universe: new Map(), universeTs: 0, indices: {}, indicesTs: 0, hub: {}, hubStationId: 0, loading: 0, error: null };
const marketListeners = new Set<() => void>();
const setMarket = (patch: Partial<MarketState>) => {
  market = { ...market, ...patch };
  marketListeners.forEach((l) => l());
};

export function useMarketState(): MarketState {
  return useSyncExternalStore(
    (l) => {
      marketListeners.add(l);
      return () => marketListeners.delete(l);
    },
    () => market,
  );
}

function loadHub(stationId: number): void {
  if (market.hubStationId === stationId) return;
  setMarket({ hubStationId: stationId, hub: readCache<Record<number, HubEntry>>(`eic.hub.${stationId}`)?.data ?? {} });
}

let universeLoad: Promise<void> | null = null;

/** Load universe-wide prices and system cost indices (cached for an hour). */
export function ensureUniverseData(force = false): Promise<void> {
  if (universeLoad && !force) return universeLoad;
  universeLoad = (async () => {
    const cachedP = readCache<[number, number, number][]>('eic.prices');
    const cachedI = readCache<Record<number, number[]>>('eic.indices');
    if (cachedP && cachedI) {
      setMarket({ universe: new Map(cachedP.data.map(([id, adj, avg]) => [id, [adj, avg]])), universeTs: cachedP.ts, indices: cachedI.data, indicesTs: cachedI.ts });
      if (!force && Date.now() - cachedP.ts < UNIVERSE_TTL && Date.now() - cachedI.ts < UNIVERSE_TTL) return;
    }
    setMarket({ loading: market.loading + 1 });
    try {
      const [prices, indices] = await Promise.all([fetchUniversePrices(), fetchCostIndices()]);
      writeCache('eic.prices', prices);
      writeCache('eic.indices', indices);
      setMarket({ universe: new Map(prices.map(([id, adj, avg]) => [id, [adj, avg]])), universeTs: Date.now(), indices, indicesTs: Date.now(), error: null });
    } catch (e) {
      setMarket({ error: `Could not reach EVE's market API: ${(e as Error).message}` });
      universeLoad = null;
    } finally {
      setMarket({ loading: market.loading - 1 });
    }
  })();
  return universeLoad;
}

const inflight = new Set<number>();

/** Fetch live hub prices for the given items, skipping anything fetched in the last ten minutes. */
export async function ensureHubPrices(hub: TradeHub, typeIds: number[], force = false): Promise<void> {
  loadHub(hub.stationId);
  const now = Date.now();
  const todo = typeIds.filter((id) => !inflight.has(id) && (force || !market.hub[id] || now - market.hub[id][2] > HUB_TTL));
  if (!todo.length) return;
  todo.forEach((id) => inflight.add(id));
  setMarket({ loading: market.loading + 1 });
  let failed = 0;
  let lastError = '';
  try {
    await pool(todo, 10, async (id) => {
      try {
        const q = await fetchHubQuote(hub, id);
        if (market.hubStationId !== hub.stationId) return;
        market.hub = { ...market.hub, [id]: [q.sell ?? null, q.buy ?? null, Date.now(), q.sellVolume, q.buyVolume] };
      } catch (e) {
        failed++;
        lastError = (e as Error).message;
      } finally {
        inflight.delete(id);
      }
    });
  } finally {
    if (market.hubStationId === hub.stationId) writeCache(`eic.hub.${hub.stationId}`, market.hub);
    setMarket({
      loading: market.loading - 1,
      error: failed ? `Could not fetch prices for ${failed} of ${todo.length} items (${lastError}).` : market.error?.startsWith('Could not fetch prices') ? null : market.error,
    });
  }
}

export function hubQuote(m: MarketState, typeId: number): HubEntry | undefined {
  return m.hub[typeId];
}

/** Price lookups for costing, backed by the current market state. */
export function marketView(m: MarketState): Market {
  return {
    price(typeId: number, side: PriceSide) {
      const h = m.hub[typeId];
      const live = h ? (side === 'sell' ? (h[0] ?? h[1]) : (h[1] ?? h[0])) : null;
      if (live) return live;
      const u = m.universe.get(typeId);
      return u && (u[1] || u[0]) ? u[1] || u[0] : undefined;
    },
    adjusted: (typeId: number) => m.universe.get(typeId)?.[0] ?? 0,
    costIndex(systemId: number | null, activity: IndexActivity) {
      if (systemId === null) return 0;
      return m.indices[systemId]?.[INDEX_ACTIVITIES.indexOf(activity)] ?? 0;
    },
  };
}
