// Thin client for EVE's public API (ESI). Everything here runs in the browser; ESI allows cross-origin requests.
export const ESI_BASE = 'https://esi.evetech.net/latest';

export class EsiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

interface EsiResult<T> {
  data: T;
  pages: number;
}

export async function esiGet<T>(path: string, opts: { token?: string; query?: Record<string, string | number> } = {}): Promise<EsiResult<T>> {
  const url = new URL(ESI_BASE + path);
  url.searchParams.set('datasource', 'tranquility');
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, String(v));
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers });
      if (res.ok) return { data: (await res.json()) as T, pages: Number(res.headers.get('x-pages') ?? 1) || 1 };
      const body = await res.text().catch(() => '');
      let message = `ESI ${res.status}`;
      try {
        message = JSON.parse(body).error ?? message;
      } catch {
        /* not json */
      }
      // 4xx will not get better by retrying (and burns ESI's error budget).
      if (res.status < 500 && res.status !== 420) throw new EsiError(res.status, message);
      lastError = new EsiError(res.status, message);
    } catch (e) {
      if (e instanceof EsiError && e.status < 500 && e.status !== 420) throw e;
      lastError = e;
    }
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
  }
  throw lastError instanceof Error ? lastError : new Error('ESI request failed');
}

export async function esiGetAllPages<T>(path: string, opts: { token?: string; query?: Record<string, string | number> } = {}): Promise<T[]> {
  const first = await esiGet<T[]>(path, opts);
  if (first.pages <= 1) return first.data;
  const rest = await Promise.all(
    Array.from({ length: first.pages - 1 }, (_, i) => esiGet<T[]>(path, { ...opts, query: { ...opts.query, page: i + 2 } })),
  );
  return first.data.concat(...rest.map((r) => r.data));
}

/** Run `fn` over `items` with limited concurrency. */
export async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

export interface TradeHub {
  name: string;
  stationId: number;
  regionId: number;
  systemId: number;
}

export const HUBS: TradeHub[] = [
  { name: 'Jita 4-4', stationId: 60003760, regionId: 10000002, systemId: 30000142 },
  { name: 'Amarr VIII (Oris)', stationId: 60008494, regionId: 10000043, systemId: 30002187 },
  { name: 'Dodixie IX-20', stationId: 60011866, regionId: 10000032, systemId: 30002659 },
  { name: 'Rens VI-8', stationId: 60004588, regionId: 10000030, systemId: 30002510 },
  { name: 'Hek VIII-12', stationId: 60005686, regionId: 10000042, systemId: 30002053 },
];

interface EsiOrder {
  is_buy_order: boolean;
  location_id: number;
  price: number;
  volume_remain: number;
}

export interface HubQuote {
  sell?: number;
  buy?: number;
  sellVolume: number;
  buyVolume: number;
}

/** Best sell and buy price for one item at a hub station. */
export async function fetchHubQuote(hub: TradeHub, typeId: number): Promise<HubQuote> {
  const orders = await esiGetAllPages<EsiOrder>(`/markets/${hub.regionId}/orders/`, { query: { order_type: 'all', type_id: typeId } });
  const q: HubQuote = { sellVolume: 0, buyVolume: 0 };
  for (const o of orders) {
    if (o.location_id !== hub.stationId) continue;
    if (o.is_buy_order) {
      q.buy = Math.max(q.buy ?? 0, o.price);
      q.buyVolume += o.volume_remain;
    } else {
      q.sell = Math.min(q.sell ?? Infinity, o.price);
      q.sellVolume += o.volume_remain;
    }
  }
  return q;
}

export async function fetchUniversePrices(): Promise<[typeId: number, adjusted: number, average: number][]> {
  const { data } = await esiGet<{ type_id: number; adjusted_price?: number; average_price?: number }[]>('/markets/prices/');
  return data.map((p) => [p.type_id, p.adjusted_price ?? 0, p.average_price ?? 0]);
}

export const INDEX_ACTIVITIES = ['manufacturing', 'reaction', 'researching_material_efficiency', 'researching_time_efficiency', 'copying', 'invention'] as const;

/** system id -> cost indices in INDEX_ACTIVITIES order */
export async function fetchCostIndices(): Promise<Record<number, number[]>> {
  const { data } = await esiGet<{ solar_system_id: number; cost_indices: { activity: string; cost_index: number }[] }[]>('/industry/systems/');
  const out: Record<number, number[]> = {};
  for (const s of data) {
    out[s.solar_system_id] = INDEX_ACTIVITIES.map((a) => s.cost_indices.find((c) => c.activity === a)?.cost_index ?? 0);
  }
  return out;
}
