import { useState } from 'react';
import { FACILITY_LABEL, SKILL, facilityMods, secBand, type FacilityKind, type FacilityRole, type RigTier } from '../lib/industry';
import { HUBS } from '../lib/esi';
import { ago, int, pct } from '../lib/format';
import { beginLogin, redirectUri } from '../lib/sso';
import { activeSkills, applyLocation, marketView, setState, syncCharacter, updateFacility, useAppState, useMarketState } from '../lib/store';
import { Check, NumInput, SecLabel, Seg, SystemPicker, useData } from './common';

export function SetupPage() {
  return (
    <>
      <CharacterCard />
      <div className="grid-3">
        <FacilityCard role="man" title="Manufacturing facility" />
        <FacilityCard role="rx" title="Reaction facility" />
        <FacilityCard role="sci" title="Research & invention facility" />
      </div>
      <div className="grid-2">
        <SkillsCard />
        <TradeCard />
      </div>
    </>
  );
}

function CharacterCard() {
  const s = useAppState();
  const { sde, universe } = useData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = s.character;
  const sync = async () => {
    setBusy(true);
    setError(null);
    try {
      await syncCharacter();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const login = async () => {
    setError(null);
    try {
      await beginLogin(s.clientId.trim());
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const system = c?.location ? universe.systems.get(c.location.systemId) : undefined;
  return (
    <div className="card">
      <div className="card-head">
        <h2>Character</h2>
        <span className="spacer" />
        {c && (
          <>
            <span className="muted small">synced {ago(c.syncedAt)}</span>
            <button className="btn sm" onClick={() => void sync()} disabled={busy}>
              {busy ? 'Syncing…' : 'Sync now'}
            </button>
            <button className="btn sm" onClick={() => setState({ character: null })}>
              Log out
            </button>
          </>
        )}
      </div>
      <div className="card-body">
        {error && <div className="notice error" style={{ marginBottom: 12 }}>{error}</div>}
        {c ? (
          <div className="row" style={{ gap: 28, alignItems: 'flex-start' }}>
            <div className="row">
              <img src={`https://images.evetech.net/characters/${c.tokens.characterId}/portrait?size=128`} width={64} height={64} alt="" style={{ borderRadius: 8 }} />
              <div>
                <div style={{ fontSize: 17, fontWeight: 600 }}>{c.tokens.characterName}</div>
                <div className="muted">
                  {int(c.totalSp)} SP · {Object.keys(c.skills).length} skills · {Object.keys(c.blueprints).length} blueprints
                </div>
              </div>
            </div>
            <div>
              <div className="muted small">Current location</div>
              {c.location ? (
                <>
                  <div>{c.location.dockedName ?? (c.location.structureId ? 'Docked in a structure (name not readable)' : 'In space')}</div>
                  <div className="muted">
                    {system?.name ?? `System ${c.location.systemId}`} {system && <SecLabel security={system.security} />}
                    {c.location.structureTypeId ? ` · ${sde.name(c.location.structureTypeId)}` : ''}
                  </div>
                </>
              ) : (
                <div className="muted">Not synced yet</div>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Check checked={s.useCharacterSkills} onChange={(v) => setState({ useCharacterSkills: v })}>
                Use this character's trained skills
              </Check>
              <Check checked={s.followLocation} onChange={(v) => { setState({ followLocation: v }); if (v && c.location) applyLocation(c.location); }}>
                Set facilities from where I'm docked
              </Check>
            </div>
          </div>
        ) : (
          <div className="grid-2">
            <div>
              <p style={{ marginTop: 0 }}>
                Log in with EVE Online to pull your trained skills, owned blueprints and the station or structure you are docked in. Until then the calculator uses the manual skill levels below.
              </p>
              <div className="row end">
                <label className="field" style={{ flex: 1, minWidth: 220 }}>
                  <span>EVE application Client ID</span>
                  <input type="text" value={s.clientId} placeholder="32-character client ID" onChange={(e) => setState({ clientId: e.target.value })} />
                </label>
                <button className="btn primary" disabled={s.clientId.trim().length < 16} onClick={() => void login()}>
                  Log in with EVE Online
                </button>
              </div>
              <p className="muted small" style={{ marginBottom: 0 }}>
                Read-only access: skills, location, structure names and blueprints. Tokens stay in this browser and are only ever sent to EVE's own servers.
              </p>
            </div>
            <div>
              <h3 style={{ marginBottom: 8 }}>One-time setup (about 5 minutes)</h3>
              <ol className="steps">
                <li>
                  Open <a href="https://developers.eveonline.com/applications" target="_blank" rel="noreferrer">developers.eveonline.com/applications</a> and create an application.
                </li>
                <li>
                  Choose <em>Authentication &amp; API Access</em> and add the scopes <code>esi-skills.read_skills.v1</code>, <code>esi-location.read_location.v1</code>, <code>esi-universe.read_structures.v1</code> and{' '}
                  <code>esi-characters.read_blueprints.v1</code>.
                </li>
                <li>
                  Set the callback URL to exactly <code>{redirectUri()}</code>
                </li>
                <li>Copy the Client ID it gives you into the box on the left. No secret key is needed.</li>
              </ol>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const ROLE_KINDS: Record<FacilityRole, FacilityKind[]> = {
  man: ['npc', 'raitaru', 'azbel', 'sotiyo', 'other'],
  rx: ['athanor', 'tatara'],
  sci: ['npc', 'raitaru', 'azbel', 'sotiyo', 'other'],
};
const RIGS: { value: RigTier; label: string }[] = [
  { value: 0, label: 'None' },
  { value: 1, label: 'T1' },
  { value: 2, label: 'T2' },
];

function FacilityCard({ role, title }: { role: FacilityRole; title: string }) {
  const s = useAppState();
  const m = useMarketState();
  const { universe } = useData();
  const f = s.facilities[role];
  const system = f.systemId !== null ? universe.systems.get(f.systemId) : undefined;
  const band = secBand(system?.security);
  const mods = facilityMods(f, role, band);
  const market = marketView(m);
  const idx = market.costIndex(f.systemId, role === 'man' ? 'manufacturing' : role === 'rx' ? 'reaction' : 'researching_material_efficiency');
  const structure = f.kind !== 'npc';
  const bonus = (x: number) => (x === 1 ? 'none' : `−${((1 - x) * 100).toFixed(2).replace(/\.?0+$/, '')}%`);
  return (
    <div className="card">
      <div className="card-head">
        <h2>{title}</h2>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {f.name && <div className="muted">{f.name}</div>}
        <label className="field">
          <span>Type</span>
          <select value={f.kind} onChange={(e) => updateFacility(role, { kind: e.target.value as FacilityKind, ...(e.target.value === 'npc' ? { meRig: 0, teRig: 0, taxPct: 0.25 } : {}) })}>
            {ROLE_KINDS[role].map((k) => (
              <option key={k} value={k}>
                {FACILITY_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          <span>
            Solar system {system && <>· <SecLabel security={system.security} /> {band === 'high' ? 'high-sec' : band === 'low' ? 'low-sec' : 'null-sec / wormhole'}</>}
          </span>
          <SystemPicker systemId={f.systemId} onChange={(id) => updateFacility(role, { systemId: id, name: '' })} />
        </div>
        {structure && (
          <div className="row">
            {role !== 'sci' && (
              <div className="field">
                <span>Material rig</span>
                <Seg value={f.meRig} options={RIGS} onChange={(v) => updateFacility(role, { meRig: v })} />
              </div>
            )}
            <div className="field">
              <span>Time rig</span>
              <Seg value={f.teRig} options={RIGS} onChange={(v) => updateFacility(role, { teRig: v })} />
            </div>
          </div>
        )}
        <label className="field" style={{ maxWidth: 140 }}>
          <span>Facility tax %</span>
          <NumInput value={f.taxPct} min={0} max={100} step={0.05} onChange={(v) => updateFacility(role, { taxPct: v })} />
        </label>
        <dl className="kv" style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 10 }}>
          {role !== 'sci' && (
            <>
              <dt>Material bonus</dt>
              <dd>{bonus(mods.mat)}</dd>
            </>
          )}
          <dt>Time bonus</dt>
          <dd>{bonus(mods.time)}</dd>
          <dt>Job cost bonus</dt>
          <dd>{bonus(mods.cost)}</dd>
          <dt>System cost index</dt>
          <dd>{f.systemId === null ? 'pick a system' : m.indicesTs ? pct(idx, 2) : '…'}</dd>
        </dl>
        {structure && <div className="muted small">Rigs can't be read from EVE's API. Set the tier of the rig that covers what you build here; its strength is scaled for the system's security automatically.</div>}
      </div>
    </div>
  );
}

function SkillsCard() {
  const s = useAppState();
  const { sde } = useData();
  const fromCharacter = !!s.character && s.useCharacterSkills;
  const levels = activeSkills(s);
  const core: number[] = [SKILL.industry, SKILL.advancedIndustry, SKILL.reactions, SKILL.metallurgy, SKILL.research, SKILL.science];
  const others = Object.keys(sde.skills)
    .map(Number)
    .filter((id) => !core.includes(id))
    .sort((a, b) => sde.name(a).localeCompare(sde.name(b)));
  const level = (id: number) => levels[id] ?? (fromCharacter ? 0 : s.defaultSkillLevel);
  const effect: Record<number, string> = {
    [SKILL.industry]: '−4% manufacturing time per level',
    [SKILL.advancedIndustry]: '−3% time on all industry jobs per level',
    [SKILL.reactions]: '−4% reaction time per level',
    [SKILL.metallurgy]: '−5% ME research time per level',
    [SKILL.research]: '−5% TE research time per level',
    [SKILL.science]: '−5% copy time per level',
  };
  const row = (id: number) => (
    <tr key={id}>
      <td>{sde.name(id)}</td>
      <td className="muted small">{effect[id] ?? (sde.skills[id]?.manTimeReq ? '−1% build time per level on blueprints that need it' : 'required by some blueprints; invention chance')}</td>
      <td className="num">
        <span className="levels">
          {[1, 2, 3, 4, 5].map((l) => (
            <button
              key={l}
              disabled={fromCharacter}
              className={level(id) >= l ? 'on' : ''}
              aria-label={`${sde.name(id)} level ${l}`}
              onClick={() => setState({ manualSkills: { ...s.manualSkills, [id]: level(id) === l ? l - 1 : l } })}
            >
              {l}
            </button>
          ))}
        </span>
      </td>
    </tr>
  );
  return (
    <div className="card">
      <div className="card-head">
        <h2>Skills</h2>
        <span className="muted small">{fromCharacter ? `from ${s.character!.tokens.characterName}` : 'manual'}</span>
        <span className="spacer" />
        {!fromCharacter &&
          [0, 4, 5].map((l) => (
            <button key={l} className="btn sm" onClick={() => setState({ manualSkills: {}, defaultSkillLevel: l })}>
              All {l === 0 ? 'untrained' : `level ${l}`}
            </button>
          ))}
      </div>
      <div className="table-wrap" style={{ maxHeight: 460 }}>
        <table>
          <tbody>
            {core.map(row)}
            {others.map(row)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TradeCard() {
  const s = useAppState();
  const t = s.trade;
  const set = (patch: Partial<typeof t>) => setState({ trade: { ...t, ...patch } });
  return (
    <div className="card">
      <div className="card-head">
        <h2>Market &amp; fees</h2>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <label className="field">
          <span>Trade hub for prices</span>
          <select value={s.hubStationId} onChange={(e) => setState({ hubStationId: Number(e.target.value) })}>
            {HUBS.map((h) => (
              <option key={h.stationId} value={h.stationId}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          <span>Materials are acquired…</span>
          <Seg
            value={t.materialSide}
            options={[
              { value: 'sell', label: 'Immediately, from sell orders' },
              { value: 'buy', label: 'Patiently, with buy orders' },
            ]}
            onChange={(v) => set({ materialSide: v })}
          />
        </div>
        <div className="field">
          <span>Products are sold…</span>
          <Seg
            value={t.productSide}
            options={[
              { value: 'sell', label: 'Listed as sell orders' },
              { value: 'buy', label: 'Immediately, to buy orders' },
            ]}
            onChange={(v) => set({ productSide: v })}
          />
        </div>
        <div className="row">
          <label className="field">
            <span>Sales tax %</span>
            <NumInput value={t.salesTaxPct} min={0} max={100} step={0.01} width={90} onChange={(v) => set({ salesTaxPct: v })} />
          </label>
          <label className="field">
            <span>Broker fee %</span>
            <NumInput value={t.brokerFeePct} min={0} max={100} step={0.01} width={90} onChange={(v) => set({ brokerFeePct: v })} />
          </label>
          <label className="field">
            <span>SCC surcharge %</span>
            <NumInput value={t.sccSurchargePct} min={0} max={100} step={0.1} width={90} onChange={(v) => set({ sccSurchargePct: v })} />
          </label>
          <label className="field">
            <span>Implant build-time bonus %</span>
            <NumInput value={s.implantTimePct} min={0} max={10} step={1} width={90} onChange={(v) => setState({ implantTimePct: v })} />
          </label>
        </div>
        <div className="muted small">
          Sales tax and broker fee depend on your Accounting and Broker Relations skills and standings; the defaults assume Accounting V and a typical NPC-station broker fee. The broker fee is only charged when products are listed as sell orders.
        </div>
      </div>
    </div>
  );
}
