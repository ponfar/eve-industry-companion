import { useEffect, useMemo, useState } from 'react';
import { copyTime, meResearchTime, researchValueUnits, skillLevel, teResearchTime } from '../lib/industry';
import { installFee } from '../lib/costing';
import { inventionFor } from '../lib/invention';
import { duration, int, isk, pct } from '../lib/format';
import { currentHub, ensureHubPrices, marketView, updatePlan, useAppState, useMarketState } from '../lib/store';
import { NumInput, TypeIcon, useData, useEnv } from './common';
import { itemProps } from './itemui';

export function BlueprintPage() {
  const { sde } = useData();
  const env = useEnv();
  const s = useAppState();
  const m = useMarketState();
  const market = useMemo(() => marketView(m), [m]);
  const recipe = s.plan.typeId ? sde.recipes.get(s.plan.typeId) : undefined;
  const bp = recipe ? sde.blueprints[recipe.bpId] : undefined;
  const owned = recipe ? s.character?.blueprints[recipe.bpId] : undefined;

  const [meFrom, setMeFrom] = useState(0);
  const [meTo, setMeTo] = useState(10);
  const [teFrom, setTeFrom] = useState(0);
  const [teTo, setTeTo] = useState(20);
  const [copies, setCopies] = useState(1);
  const [copyRuns, setCopyRuns] = useState(1);
  useEffect(() => {
    setMeFrom(Math.min(owned?.me ?? 0, 10));
    setTeFrom(Math.min(owned?.te ?? 0, 20));
    setCopyRuns(bp?.max ?? 1);
    setCopies(1);
  }, [recipe?.bpId, owned?.me, owned?.te, bp?.max]);

  const inventionIds = useMemo(() => {
    if (!recipe) return [];
    const ids = new Set<number>();
    for (const src of sde.invention.get(recipe.bpId) ?? []) for (const [id] of src.act.m ?? []) ids.add(id);
    if (ids.size) for (const d of sde.decryptors) ids.add(d.id);
    return [...ids];
  }, [recipe, sde]);
  useEffect(() => {
    if (inventionIds.length) void ensureHubPrices(currentHub(s), inventionIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inventionIds, s.hubStationId]);

  if (!recipe || !bp) {
    return (
      <div className="card empty">
        <h2>No blueprint selected</h2>
        <div>Choose an item on the Build tab first; its blueprint's research, copying and invention details show up here.</div>
      </div>
    );
  }
  if (recipe.kind !== 'man') {
    return (
      <div className="card empty">
        <h2>{sde.name(recipe.productId)}</h2>
        <div>{recipe.kind === 'rx' ? 'Reaction formulas cannot be researched, copied or invented.' : 'Planetary schematics have no blueprint.'}</div>
      </div>
    );
  }

  // Research job value is 2% of the blueprint's estimated item value, scaled by the levels researched.
  let eiv = 0;
  for (const [id, q] of recipe.mats) eiv += q * market.adjusted(id);
  const meTime = bp.me ? meResearchTime(env, bp.me, meFrom, meTo) : 0;
  const teTime = bp.te ? teResearchTime(env, bp.te, teFrom / 2, teTo / 2) : 0;
  const meFee = installFee(env, market, s.trade, 'sci', 'researching_material_efficiency', eiv * 0.02 * researchValueUnits(meFrom, meTo));
  const teFee = installFee(env, market, s.trade, 'sci', 'researching_time_efficiency', eiv * 0.02 * researchValueUnits(teFrom / 2, teTo / 2));
  const cpTime = bp.copy ? copyTime(env, bp.copy, copies, copyRuns) : 0;
  const cpFee = installFee(env, market, s.trade, 'sci', 'copying', eiv * 0.02 * copies * copyRuns);
  const sources = sde.invention.get(recipe.bpId);
  const options = sources ? [null, ...sde.decryptors.map((d) => d.id)].map((id) => ({ id, r: inventionFor(env, market, s.trade, recipe.bpId, id)! })) : [];
  const best = options.length ? Math.min(...options.map((o) => o.r.costPerRun)) : 0;

  return (
    <>
      <div className="card">
        <div className="card-body hero" {...itemProps(recipe.productId)}>
          <TypeIcon id={recipe.bpId} size={44} />
          <div style={{ marginRight: 'auto' }}>
            <h1>{sde.name(recipe.bpId)}</h1>
            <div className="muted">
              Makes {int(recipe.outQty)} × {sde.name(recipe.productId)} per run · up to {int(bp.max)} run{bp.max === 1 ? "" : "s"} per copy
              {owned && (
                <span className="badge good" style={{ marginLeft: 8 }}>
                  Yours: ME {owned.me} / TE {owned.te} {owned.original ? 'original' : 'copy'}
                </span>
              )}
            </div>
          </div>
          <div>
            <div className="muted small">Required skills</div>
            <div className="row" style={{ gap: 6 }}>
              {recipe.skills.map(([id, lvl]) => (
                <span key={id} className={`badge ${skillLevel(env, id) >= lvl ? 'good' : 'bad'}`}>
                  {sde.name(id)} {lvl}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {bp.me === undefined && bp.copy === undefined ? (
        <div className="notice info">This blueprint cannot be researched or copied{sources ? ' — it only exists as an invented copy.' : '.'}</div>
      ) : (
        <div className="grid-3">
          <div className="card">
            <div className="card-head">
              <h2>Material efficiency research</h2>
            </div>
            <div className="card-body">
              <div className="row" style={{ marginBottom: 12 }}>
                From ME <NumInput value={meFrom} min={0} max={10} width={60} onChange={(v) => { setMeFrom(v); if (v > meTo) setMeTo(v); }} /> to{' '}
                <NumInput value={meTo} min={0} max={10} width={60} onChange={(v) => { setMeTo(v); if (v < meFrom) setMeFrom(v); }} />
              </div>
              <dl className="kv">
                <dt>Time</dt>
                <dd>{duration(meTime)}</dd>
                <dt>Job fee</dt>
                <dd>{isk(meFee)} ISK</dd>
              </dl>
            </div>
          </div>
          <div className="card">
            <div className="card-head">
              <h2>Time efficiency research</h2>
            </div>
            <div className="card-body">
              <div className="row" style={{ marginBottom: 12 }}>
                From TE <NumInput value={teFrom} min={0} max={20} step={2} width={60} onChange={(v) => { const e = v - (v % 2); setTeFrom(e); if (e > teTo) setTeTo(e); }} /> to{' '}
                <NumInput value={teTo} min={0} max={20} step={2} width={60} onChange={(v) => { const e = v - (v % 2); setTeTo(e); if (e < teFrom) setTeFrom(e); }} />
              </div>
              <dl className="kv">
                <dt>Time</dt>
                <dd>{duration(teTime)}</dd>
                <dt>Job fee</dt>
                <dd>{isk(teFee)} ISK</dd>
              </dl>
            </div>
          </div>
          <div className="card">
            <div className="card-head">
              <h2>Copying</h2>
            </div>
            <div className="card-body">
              <div className="row" style={{ marginBottom: 12 }}>
                <NumInput value={copies} min={1} max={1000} width={64} onChange={setCopies} /> copies of <NumInput value={copyRuns} min={1} max={bp.max} width={72} onChange={setCopyRuns} /> runs
              </div>
              <dl className="kv">
                <dt>Time</dt>
                <dd>{duration(cpTime)}</dd>
                <dt>Job fee</dt>
                <dd>{isk(cpFee)} ISK</dd>
              </dl>
            </div>
          </div>
        </div>
      )}

      {sources && (
        <div className="card">
          <div className="card-head">
            <h2>Invention</h2>
            <span className="muted small">
              from {sde.name(options[0].r.source.sourceBpId)} · {duration(options[0].r.timeSec)} per attempt · needs{' '}
              {(options[0].r.source.act.m ?? []).map(([id, q]) => `${q} × ${sde.name(id)}`).join(', ')}
            </span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Decryptor</th>
                  <th className="num">Success chance</th>
                  <th className="num">Runs</th>
                  <th className="num">ME</th>
                  <th className="num">TE</th>
                  <th className="num">ISK per attempt</th>
                  <th className="num">ISK per success</th>
                  <th className="num">Blueprint ISK per run</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {options.map(({ id, r }) => (
                  <tr key={id ?? 0} {...(id ? itemProps(id) : {})}>
                    <td>
                      <div className="cell-item">
                        {id ? <TypeIcon id={id} /> : <span className="icon" style={{ width: 20, height: 20 }} />}
                        <span className="name">{id ? sde.name(id) : 'No decryptor'}</span>
                      </div>
                    </td>
                    <td className="num">{pct(r.chance)}</td>
                    <td className="num">{r.runs}</td>
                    <td className="num">{r.me}</td>
                    <td className="num">{r.te}</td>
                    <td className="num">{isk(r.attemptCost)}</td>
                    <td className="num">{isk(r.costPerSuccess)}</td>
                    <td className="num">
                      {isk(r.costPerRun)} {r.costPerRun === best && <span className="badge good">cheapest</span>}
                    </td>
                    <td className="num">
                      {s.plan.includeInvention && s.plan.decryptorId === id ? (
                        <span className="badge good">used in build</span>
                      ) : (
                        <button className="btn sm" onClick={() => updatePlan({ includeInvention: true, decryptorId: id })}>
                          Use in build
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card-body muted small" style={{ borderTop: '1px solid var(--line-soft)' }}>
            "Cheapest per run" ignores that decryptors with better ME also save materials on every run — pick one with "Use in build" and compare total profit on the Build tab.
          </div>
        </div>
      )}
    </>
  );
}
