# Realm VTT Ruleset Compiler

CLI tool that compiles a ruleset directory into a JSON payload and uploads it to the Realm VTT API.

## Communication

- Answer at the altitude asked. Do not restate what the code already shows.
- Do not narrate steps as you take them, and do not explain reasoning that was not requested.
- Report what changed and anything that broke or is still outstanding. Skip the rest — no preamble, no recap of small edits, no summarizing the summary.

## Where to look first

- `example/ruleset.config.json` — reference config showing every supported setting. Read this first when you need to know what shape a ruleset config can take.
- `WIKI.md` — authoring guide for ruleset authors; deeper than the README.
- `example/test-records.csv` / `example/test-effects.csv` — runnable samples for the `records` and `effects` imports.

## How It Works

1. Reads `ruleset.config.json` from the target directory
2. Resolves all `{ "file": "path" }` references — tab HTML, rollhandlers, scripts — into inline content
3. Fills in default fields for records (list vs non-list)
4. Builds a JSON payload matching the Realm VTT API schema
5. Uploads via `POST /rulesets` (new) or `PATCH /rulesets/:id` (update)
   - With `REALM_DEPLOY_TOKEN` set: non-interactive `PUT /rulesets/:id/deploy` instead (`src/deploy.js`); requires `--id`, no login
6. Uploads each `skins/<slug>/` folder (`src/skins.js`): `POST /ruleset-skins` with a login, `PUT /rulesets/:id/skins/:slug` with a deploy token. Only images and fonts upload; a missing file referenced by `skin.json` fails the build. `--skip-skins` opts out

## Key Conventions

- `{ "file": "relative/path" }` anywhere in config is resolved to file contents
- `rollTypes` entries use `file` → compiled to `handleResult` (the API field name)
- Tab entries use `file` → compiled to `layout`
- Prompts write to stderr so stdout stays clean for `--dry-run` / `--output`
- Auth: email/password login, direct JWT token via `--token`, or a per-ruleset deploy token via `REALM_DEPLOY_TOKEN` (never print it)

## Variants

`--variant <id>` (`src/variants.js`) compiles `variants/<id>/variant.json` on top of the base config: a second ruleset (own ID) from the same files. All source reads go through `createSourceReader`, which applies `files` overrides and exact-match `patches` and fills `__RULESET_VARIANT__` (base: config `variantId`, else `""`). Unused overrides/patches, mismatched patch counts and unknown omitted campaign settings fail the build. Variant skins come from `variants/<id>/skins` only. A base build must stay byte-identical when a `variants/` folder is added. Docs: README "Variants".

## Records Import (CSV)

`records <csvfile>` imports compendium records into a campaign.

- **CSV shape:** column 1 is `recordType`, column 2 is `name`. Each remaining header is
  a dot-separated path into the record's `data` object — e.g. header `notes` →
  `data.notes`, header `actions.0.name` → `data.actions[0].name` (numeric segments
  build arrays). Empty cells are skipped, so a blank column never clobbers an existing
  value on update.
- **Cell coercion** (`csv.js`): cells starting with `{` or `[` are parsed as JSON —
  this is how nested objects and lists are authored (e.g. an `actions` column holding a
  whole JSON array); `true`/`false` become booleans; numbers that round-trip exactly
  become numbers (`007`, `1/4`, `1e3` stay strings); everything else stays a string.
- **List `_id`s:** any object that is an element of an array and lacks an `_id` is
  stamped with a UUID — Realm VTT list entries (actions, traits, …) require one, so
  CSV authors omit `_id` and let the importer fill it in.
- **Target campaign:** pass `--campaign <id>` *or* `--invite <code>`. An invite code is
  resolved to a campaign ID via `GET /campaigns?inviteCode=` (requires auth, so an
  invite-code import authenticates even for `--dry-run`).
- **Upsert by name:** each row is looked up by name within the campaign (`findRecord`).
  If a match exists it is updated via `PATCH /<endpoint>/:id`; otherwise it is created
  via `POST`. The PATCH body omits `name`, `campaignId`, and `recordType` (immutable /
  lookup fields).
- **Endpoint routing:** `recordType` of `npcs` → `/npcs`, `tables` → `/tables`,
  everything else → `/records` (with `recordType` kept in the create body).
- `example/test-records.csv` is a runnable sample — one NPC (with a 5e/Level Up
  `actions` list) and one item.

## Effects Import (CSV)

`effects <csvfile>` imports status effects into a campaign via the `/effects` API.

- **Why it's separate from `records`:** effects are not records. They have no
  `recordType`, no `data` wrapper, and no `identified` / `unidentifiedName`. Their
  fields (`name`, `description`, `stackable`, `rules`, `duration`, …) live at the top
  level. The schema is `src/services/effects/effects.schema.ts` in the realm15-vtt
  backend.
- **CSV shape:** there is no `recordType` column and no `name`-in-column-2 convention.
  *Every* header is a dot-separated path into the effect object itself. One header
  **must** be `name` — it is the upsert lookup key. `csv.js` enforces this.
- **Cell coercion:** identical to records (`coerceCell`) — `{`/`[` cells parse as JSON,
  `true`/`false` become booleans, round-tripping numbers become numbers. The `rules`
  array is authored as a single JSON cell.
- **No list `_id` stamping:** unlike record list entries, effect `rules` are plain
  config objects, not list sub-records — `readEffectsCSV` does *not* call
  `assignListIds`, so rules stay exactly as authored.
- **Create-only defaults:** the API requires `name`, `description` and `stackable` on
  create. Since empty CSV cells are skipped (so a blank column never clobbers on
  update), `effects.js` fills `description: ""` / `stackable: false` **only** on the
  create path (`withCreateDefaults`) — an update never overwrites them with defaults.
- **Target campaign / upsert / delay:** same as `records` — `--campaign <id>` or
  `--invite <code>`, look up by name within the campaign (`findEffect`), `PATCH` if
  found else `POST`, `--delay` between calls. The PATCH body omits `name` and
  `campaignId`.
- **Endpoint:** always `/effects` (`findEffect` / `createEffect` / `updateEffect` in
  `api-client.js`) — no per-recordType routing.
- `example/test-effects.csv` is a runnable sample — three effects (a condition with
  an AC-penalty rule, a timed buff, and a stackable damage-over-time condition).

## Modules Push (bulk upload)

`modules push <dist> --module <id>` (`src/modules.js`) uploads a module built
outside Realm to the realm15-vtt bulk routes (`/vtt-modules/:id/bulk/*`, see
`src/services/vtt-modules/bulk-upload-*.ts` in the backend). Login or `--token`
only: no deploy tokens for modules yet (it's run by hand, not from CI).

- Order: manifest, folders, records per type (NDJSON, `batchLines` keeps each
  request under 5,000 records / 32 MB), finalize.
- Files in `records/` upload each line under its own `recordType`; files named
  `npcs` / `effects` / `journals` / `tables` upload to that collection.
- `_id`s must be 24-hex. `collectBuild` checks this before any request.
- Finalize deletes what the build didn't send, so `runModulesPush` skips it
  when the server rejected anything (unless `--allow-errors`).
- Docs: README "Modules (bulk upload)".

No bundler and no build step — Node.js built-ins plus `commander`, requiring Node 18+ for native `fetch`.

## Token statuses

`settings.tokenStatuses` defines computed statuses (e.g. Bloodied): `{ id, label, formula, recordTypes?, visibleTo?, indicator: { style, color, icon? } }`. The client draws an indicator whenever the formula over the token's `data` holds (`style`: `badge` (default), `ring`, `pulse`, `none`) and removes it on its own when the formula stops holding. Scripts check it with `api.hasStatus(id, target)` or `api.getStatuses(target)`.

When advising on a ruleset, use a token status for any condition that is purely a function of a token's numbers (bloodied, wounded, staggered). Do not auto-apply an effect for one, and have scripts call `api.hasStatus` rather than look for an effect by name. The formula is a safe expression language, not JavaScript: field names, `token.<field>`, arithmetic, comparisons, `&& || !` / `and or not`, and `floor ceil round min max abs`. WIKI.md, "Token statuses", has the full reference.

## Combat Tracker — Initiative Mode

`settings.combatTracker.initiativeMode` selects how the tracker decides whose turn it is. Pick one of:

- **`"standard"`** — numeric initiative. Default. Each token has a per-token init value (in the `initiative` field, or whatever `combatTracker.initiative` names). Sorted by `combatTracker.order` (`"desc"` = highest acts first, `"asc"` = lowest first). Use for d20-style games where every combatant rolls their own init.
- **`"slot"`** — initiative slots. Same numeric model, but the GM assigns tokens to slot rows. `combatTracker.clearSlotsPerRound: true` resets the assignments each round.
- **`"manual"`** — GM-driven, no fixed numeric order; the GM clicks the active token. Sides come from each token's `faction` (`"friend"` / `"enemy"` / `"neutral"`). Configure via `settings.combatTracker.manualOptions`:
  - `groupBySide` (default `true`) — render the tracker as friend/enemy/neutral sections, with the side acting first this round on top. Turn off for spotlight-style flat lists (Daggerheart, PBTA).
  - `sideOrder` — `"manual"` (default) means whoever the GM (or `defaultStartSide`) chose acts first; `"rolled"` means each round the side whose token rolls best on `combatTracker.initiative` wins, with `combatTracker.order` deciding direction (`"desc"` = high wins, `"asc"` = low wins, e.g. 1d6 OSR-style). In `rolled` mode the per-token init column and Roll Init buttons stay visible, and the existing `onRollInitiative` hook drives the dice.
  - `defaultStartSide` — `"friend"` / `"enemy"` / `"neutral"`, or omitted. In `manual` order this side auto-starts each round (GM can override per-round). In `rolled` order it's the tiebreaker when faction max-init values are equal.

Back-compat: the legacy `slotBased: true` boolean is still read — if `initiativeMode` is missing it's treated as `"slot"`. New rulesets should set `initiativeMode` explicitly.

When advising on a new ruleset, pick the mode that matches the source system:

| System | initiativeMode | sideOrder | defaultStartSide |
|---|---|---|---|
| D&D 5e / PF2e / Cypher / Fate | `standard` | — | — |
| Some indie / Daggerheart-style | `slot` | — | — |
| OSR / Vagabond / OD&D (PCs always first) | `manual` | `manual` | `friend` |
| B/X / OSE (each side rolls 1d6) | `manual` | `rolled` (with `order: "asc"`) | — |
| Daggerheart / PBTA / Forged in the Dark | `manual` (with `groupBySide: false`) | `manual` | — |

The example in `example/ruleset.config.json` and the deeper docs in `WIKI.md` ("Combat tracker — initiative modes") show the full JSON shape.

## Combat tracker: campaign setting overrides

`settings.combatTracker.campaignSettingOverrides` changes the initiative settings based on one of the ruleset's own campaign settings, so one ruleset can offer, for example, side initiative or individual initiative as a campaign option:

```json
"combatTracker": {
  "initiativeMode": "manual",
  "manualOptions": { "groupBySide": true, "sideOrder": "rolled" },
  "campaignSettingOverrides": [
    {
      "setting": "initiativeStyle",
      "value": "individual",
      "overrides": { "initiativeMode": "standard" }
    }
  ]
}
```

- `setting` is a key from `settings.campaignSettings`. Its value is read the same way `api.getSetting` reads it: the campaign's stored value, else the setting's first listed value.
- `value` is a string, or an array of strings to match any of them.
- `overrides` may set `initiative`, `initiativeWidth`, `initiativeMode`, `slotBased`, `clearSlotsPerRound`, `order`, and `manualOptions`. Other keys (scripts, `additionalFields`) are ignored. `manualOptions` merges into the base `manualOptions`; every other key replaces the base value.
- Matching entries apply in order, so a later entry wins on the same key.

The combat tracker, the token context menu, the 2D and 3D renderers, and MCP combat all read the resolved settings. Ruleset scripts that branch on the setting (an `onRollInitiative` that rolls per side or per combatant, for example) still read it with `api.getSetting`.

## Language

All writing uses **American English**. This covers UI copy, marketing text, docs,
comments, commit messages, and anything else that ships. No British English:
write "color" not "colour", "organization" not "organisation", "math" not
"maths", "license" not "licence", "traveling" not "travelling", "gray" not
"grey". No em dashes in user-facing copy either.
