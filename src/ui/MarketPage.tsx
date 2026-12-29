import { useEffect, useMemo } from 'react';
import { HUBS } from '../lib/esi';
import { ago, int, isk, pct } from '../lib/format';
import { buildPlan, planTypeIds } from '../lib/planner';
import { currentHub, ensureHubPrices, ensureUniverseData, setState, useAppState, useMarketState } from '../lib/store';
import { Autocomplete, TypeIcon, useData, useEnv } from './common';
import { itemProps } from './itemui';

export function MarketPage() {
  const { sde } = useData();
  const env = useEnv();
  const s = useAppState();
  const m = useMarketState();
  const hub = currentHub(s);

  const tradeable = useMemo(
    () =>
      Object.entries(sde.types)
        .filter(([, t]) => !t.nm)
        .map(([id, t]) => ({ id: Number(id), name: t.n, lower: t.n.toLowerCase() })),
    [sde],
  );
  const search = useMemo(
    () => (q: string) => {
      const l = q.toLowerCase();
      return tradeable
        .filter((t) => t.lower.includes(l))
        .sort((a, b) => Number(b.lower.startsWith(l)) - Number(a.lower.startsWith(l)) || a.lower.length - b.lower.length)
        .slice(0, 25);
    },
    [tradeable],
  );

  const buildIds = useMemo(() => {
    const p = s.plan.typeId ? buildPlan(env, { typeId: s.plan.typeId, runs: s.plan.runs, me: s.plan.me, te: s.plan.te, options: s.plan.options }) : null;
    return p ? planTypeIds(p).filter((id) => !sde.types[id]?.nm) : [];
  }, [env, s.plan, sde]);

  const all = useMemo(() => [...new Set([...s.watchlist, ...buildIds])], [s.watchlist, buildIds]);
  const key = all.join(',');
  useEffect(() => {
    void ensureHubPrices(hub, all);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, hub.stationId]);

  const refresh = () => {
    void ensureUniverseData(true);
    void ensureHubPrices(hub, all, true);
  };

  const table = (title: string, ids: number[], removable: boolean) => (
    <div className="card">
      <div className="card-head">
        <h2>{title}</h2>
        <span className="muted small">{ids.length} items</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Sell (lowest)</th>
              <th className="num">Buy (highest)</th>
              <th className="num">Spread</th>
              <th className="num">Sell volume</th>
              <th className="num">Universe average</th>
              <th className="num">Updated</th>
              {removable && <th />}
            </tr>
          </thead>
          <tbody>
            {ids.map((id) => {
              const h = m.hub[id];
              const avg = m.universe.get(id)?.[1];
              return (
                <tr key={id} {...itemProps(id)}>
                  <td>
                    <div className="cell-item">
                      <TypeIcon id={id} />
                      <span className="name">{sde.name(id)}</span>
                    </div>
                  </td>
                  <td className="num">{h ? isk(h[0] ?? undefined) : '…'}</td>
                  <td className="num">{h ? isk(h[1] ?? undefined) : '…'}</td>
                  <td className="num muted">{h?.[0] && h[1] ? pct((h[0] - h[1]) / h[0]) : '—'}</td>
                  <td className="num muted">{h ? int(h[3]) : '—'}</td>
                  <td className="num muted">{isk(avg || undefined)}</td>
                  <td className="num muted small">{ago(h?.[2])}</td>
                  {removable && (
                    <td className="num">
                      <button className="btn sm ghost" aria-label={`Remove ${sde.name(id)}`} onClick={() => setState({ watchlist: s.watchlist.filter((x) => x !== id) })}>
                        ✕
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
            {ids.length === 0 && (
              <tr>
                <td colSpan={8} className="muted">
                  Nothing here yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <>
      <div className="row">
        <div style={{ flex: 1, minWidth: 240 }}>
          <Autocomplete
            placeholder="Add any item to your watchlist…"
            search={search}
            itemKey={(t) => t.id}
            onPick={(t) => setState({ watchlist: s.watchlist.includes(t.id) ? s.watchlist : [...s.watchlist, t.id] })}
            render={(t) => (
              <>
                <TypeIcon id={t.id} />
                <span>{t.name}</span>
                <span className="sub">{sde.groupName(t.id)}</span>
              </>
            )}
          />
        </div>
        <label className="row" style={{ gap: 6 }}>
          <span className="muted">Trade hub</span>
          <select value={s.hubStationId} onChange={(e) => setState({ hubStationId: Number(e.target.value) })}>
            {HUBS.map((h) => (
              <option key={h.stationId} value={h.stationId}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" onClick={refresh} disabled={m.loading > 0}>
          {m.loading > 0 ? 'Updating…' : 'Refresh all prices'}
        </button>
      </div>
      <div className="muted small">
        Hub prices come live from EVE's market API and refresh automatically when older than 10 minutes. Universe averages and system cost indices were updated {ago(m.universeTs)}.
      </div>
      {table('Watchlist', s.watchlist, true)}
      {buildIds.length > 0 && table(`Current build — ${sde.name(s.plan.typeId!)}`, buildIds, false)}
    </>
  );
}
