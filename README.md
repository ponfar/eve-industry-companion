# EVE Industry Companion

![Build screen](docs/screenshot.png)

A browser app for EVE Online industry. Pick anything buildable and get:

- **The full bill of materials**, expanded through components, reactions and (optionally) planetary
  production down to exact mineral / raw-material quantities, using EVE's real rounding rules.
- **Live prices** from EVE's market API (ESI) at Jita, Amarr, Dodixie, Rens or Hek, plus cost, sale value,
  profit, margin and ISK/hour. Per-component "build vs buy" comparison.
- **Job times and fees** based on your skills, the structure you build in (Raitaru / Azbel / Sotiyo /
  Athanor / Tatara / NPC station), its rigs, the system's security and its live cost index.
- **Blueprint research, copying and invention**: ME/TE research time and fee, copy time, invention chance
  and blueprint cost per run for every decryptor.
- **EVE login (optional)**: pulls your trained skills, owned blueprints (ME/TE) and the station or
  structure you are docked in, and points the facility settings at it.

## Run it

Requires [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:5173. Everything runs in your browser; there is no server component.

`npm run build` produces a static site in `dist/` that can be hosted anywhere.

## Hosted version

Every push to `main` is built and deployed to GitHub Pages by `.github/workflows/pages.yml`
(enable it once under **Settings → Pages → Source: GitHub Actions**). The site is then at
https://ponfar.github.io/eve-industry-companion/ — use that exact address as the EVE application's
callback URL when logging in from the hosted version.

## Logging in with your character

EVE requires every third-party app to be registered, which is free and takes a few minutes:

1. Go to https://developers.eveonline.com/applications and create an application.
2. Choose **Authentication & API Access** and add these scopes:
   `esi-skills.read_skills.v1`, `esi-location.read_location.v1`,
   `esi-universe.read_structures.v1`, `esi-characters.read_blueprints.v1`
3. Set the **callback URL** to the address you open the app at, exactly — `http://localhost:5173/` for
   local use. (The app shows the exact value under *Character & facilities*.)
4. Paste the **Client ID** into the app (or put `VITE_EVE_CLIENT_ID=...` in a `.env.local` file).
   No secret key is used: the app signs in with the PKCE flow.

All scopes are read-only. Tokens are kept in your browser's local storage and sent only to CCP.

Without logging in, set skill levels and facilities by hand on the same page.

## Updating game data

Blueprints, items and star systems come from CCP's Static Data Export, pre-processed into
`public/data/`. After an EVE patch:

```bash
npm run update-data
```

Prices, adjusted prices and system cost indices are always fetched live (hub prices are cached for
10 minutes, universe-wide data for an hour).

## How things are calculated

- Materials per job: `max(runs, ceil(round(runs × base × (1 − ME%) × structure × rig, 2)))`.
  Shared intermediates are batched into one job and rounded once.
- Manufacturing time: base × (1 − TE%) × Industry (4%/level) × Advanced Industry (3%/level) ×
  1%/level for each skill the blueprint requires that grants it × structure × rig × implant.
- Reaction time: base × Reactions (4%/level) × Tatara bonus × rig.
- Rigs: T1 2% / T2 2.4% materials and 20% / 24% time, multiplied by 1.0 (high-sec), 1.9 (low-sec) or
  2.1 (null-sec / wormhole) for engineering rigs and 1.0 / 1.1 for reaction rigs.
- Job fee: estimated item value × (system cost index × structure cost bonus + facility tax + SCC surcharge).
- Invention chance: base × (1 + science skills / 30 + encryption skill / 40) × decryptor.

Skill, structure and decryptor bonuses are read from the game data where it carries them.

## Known limits

- Structure rigs are not exposed by EVE's API, so rig tiers are set by hand.
- Very large orders are treated as one job per product; EVE's per-job run limits (which change
  rounding slightly when a job is split) are not modelled.
- Invention cost covers datacores, decryptor and the invention job fee, not the T1 blueprint copy.
- Research and copy fees are estimates from the blueprint's estimated item value.

## Development

```bash
npm test          # calculation engine tests
npm run typecheck
```

EVE Online and all related assets are property of CCP hf. This project is not affiliated with CCP.
