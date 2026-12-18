# Realm VTT Ruleset Compiler

A CLI tool that compiles a [Realm VTT](https://www.realmvtt.com) ruleset directory into a JSON payload and uploads it to the Realm VTT API.

Instead of editing rulesets entirely through the Realm VTT web editor, you can maintain your ruleset as local files — HTML tabs, JavaScript rollhandlers, and a single `ruleset.config.json` — and use this tool to compile and push changes.

## Installation

```bash
npm install
```

Requires **Node.js 18+** (uses native `fetch`).

## Quick Start

```bash
# Compile and upload (interactive — prompts for credentials and target)
node src/cli.js rulesets ./my-ruleset

# Compile to a file (no upload)
node src/cli.js rulesets ./my-ruleset --output build.json

# Dry run — preview what would be uploaded
node src/cli.js rulesets ./my-ruleset --dry-run

# Upload to a specific ruleset by ID
node src/cli.js rulesets ./my-ruleset -e you@example.com -p yourpassword -i 64a1b2c3d4e5f6
```

## Usage

```
ruleset-compiler rulesets <directory> [options]

Arguments:
  directory              Path to ruleset directory (must contain ruleset.config.json)

Options:
  -e, --email <email>    Realm VTT email
  -p, --password <pass>  Realm VTT password
  -t, --token <token>    JWT token (bypasses login)
  -i, --id <rulesetId>   Ruleset ID to update
  --new                  Create a new ruleset
  --url <url>            API base URL (default: https://utilities.realmvtt.com)
  --dry-run              Build JSON and write to stdout (no upload)
  --output <file>        Build JSON and write to file (no upload)
  --ref <ref>            Deploy ref for REALM_DEPLOY_TOKEN deploys (default: CI commit SHA or git HEAD)
  -v, --verbose          Verbose logging
```

If you omit `--id` and `--new`, the tool will fetch your owned rulesets and let you pick one interactively.

## Deploying from CI (deploy tokens)

For CI, use a deploy token instead of your password. The ruleset owner generates one in the Realm VTT
ruleset editor under **Deploy**. A token can only replace the content of that one ruleset.

```bash
REALM_DEPLOY_TOKEN=rvtt_deploy_... node src/cli.js rulesets ./my-ruleset --id <rulesetId>
```

When `REALM_DEPLOY_TOKEN` is set:

- It sends `PUT /rulesets/:id/deploy` instead of logging in and sending `PATCH /rulesets/:id`.
- It never prompts. `--id` is required, and `--new`, `--email`, `--password`, and `--token` are rejected.
- It sends the commit SHA as `X-Deploy-Ref` (`--ref`, then `CIRCLE_SHA1` / `GITHUB_SHA`, then `git rev-parse HEAD`).
- It prints the deploy ID and warns about any fields the server ignored (for example `published`).

Without `REALM_DEPLOY_TOKEN`, everything works exactly as before.

Store the token as a secret only your `main` branch deploy can read: a GitHub Environment secret with
required reviewers, or a CircleCI restricted context behind an approval job. Never pass secrets to builds
from forked pull requests.

Example CircleCI job (pin the compiler to a commit you have reviewed):

```yaml
version: 2.1
jobs:
  deploy-ruleset:
    docker:
      - image: cimg/node:20.11
    steps:
      - checkout
      - run: |
          git clone https://github.com/seansps/ruleset-compiler.git /tmp/rc
          git -C /tmp/rc checkout <commit-sha>
          npm ci --omit=dev --prefix /tmp/rc
      - run: node /tmp/rc/src/cli.js rulesets ./ruleset --id "$REALM_RULESET_ID"
workflows:
  deploy:
    jobs:
      - hold:
          type: approval
          filters: { branches: { only: main } }
      - deploy-ruleset:
          requires: [hold]
          context: [realm-deploy]   # holds REALM_DEPLOY_TOKEN
          filters: { branches: { only: main } }
```

## Modules (bulk upload)

`modules push` uploads a module that was built outside Realm VTT (for example
by a script that converts a whole game line) straight into an existing module.
Use it for modules too large to author through a campaign: it sends records in
batches of up to 5,000 and only rewrites records whose content changed.

Create the module in Realm VTT first (Export Module), then push to its ID. You
must own the module. Sign in with your email and password, or pass `--token`.

```bash
# Check the build without uploading (no login)
node src/cli.js modules push ./dist --module <moduleId> --dry-run

# Upload and finalize
node src/cli.js modules push ./dist --module <moduleId> -e you@example.com
```

```
ruleset-compiler modules push <directory> --module <id> [options]

Options:
  -m, --module <id>   Module ID to upload to (required)
  --build-id <id>     Build id (default: cli-<timestamp>)
  --dry-run           Read and check the build only
  --no-finalize       Upload but don't finalize
  --allow-errors      Finalize even if some records were rejected
  --errors <file>     Write every rejected record to a JSON file
```

A module maintained this way can no longer be published from a campaign:
Realm refuses, because a campaign publish would delete its records.

### Build directory

```
dist/
  manifest.json            optional: selective import settings
  folders.json             optional: the folder tree
  records/<anything>.ndjson   ruleset records (items, spells, feats, ...)
  npcs.ndjson              collection files, named after the collection
  effects.ndjson
  journals.ndjson
  tables.ndjson
```

Every `.ndjson` file holds one JSON record per line. In `records/`, each line
uploads under its own `recordType`, so one file may hold several types. A file
named `npcs`, `effects`, `journals` or `tables` (in `dist/` or `records/`)
uploads to that collection.

### Records

- **`_id` (required):** a 24-character lowercase hex id (MongoDB ObjectId
  shape) that never changes between builds. Realm finds links and references by
  this shape, so other id formats break every link after import. If your
  source has its own ids, map them, e.g. the first 24 hex characters of
  `sha1(sourceId)`, and use the mapped id everywhere: `_id`, `requires`,
  `folderId`, record links, journal page ids, table links, `alwaysImport`.
- **Fields:** the same fields the API accepts for that type. Unknown top-level
  fields are rejected (strip build-only fields first). Server fields
  (`campaignId`, `moduleId`, `sourceId`, timestamps, `locked`) are ignored.
- **`category`:** the record's source, e.g. `Pathfinder 1e - Core Rulebook`.
  Selective import lists one source per category.
- **`requires`:** ids of records this one can't work without (a spell and its
  effect). Importing the record brings these too, whatever their source.
- **`folderId`:** the `_id` of a folder in `folders.json`.
- **Journals:** pages go inline as `pages: [{ _id?, name, content, pageNumber?, indent? }]`.
  A page without `_id` gets a stable id from its journal and position.
- **Tables:** a row column links a record with `recordLink`.
- **Effects:** `name`, `description` and `stackable` are required.

### `folders.json`

A flat list. Parents may come in any order; depth is limited to 20.

```json
[
  { "_id": "<24-hex>", "name": "Spells", "recordType": "spell", "parentId": null },
  { "_id": "<24-hex>", "name": "Evocation", "recordType": "spell", "parentId": "<Spells _id>" },
  { "_id": "<24-hex>", "name": "Dragons", "recordType": "npcs" }
]
```

`recordType` is the ruleset type for ruleset records, or the collection name
(`npcs`, `effects`, `journals`, `tables`).

### `manifest.json`

Turns on selective import: when a GM imports the module, they pick which
sources (categories) and record types to bring in, and can add more later.

```json
{
  "selectiveImport": true,
  "groups": [
    { "label": "Core Hardcovers", "categories": ["Pathfinder 1e - Core Rulebook"] }
  ],
  "presets": [
    { "label": "Core Rulebook only", "categories": ["Pathfinder 1e - Core Rulebook"] },
    { "label": "Core hardcovers", "groups": ["Core Hardcovers"] },
    { "label": "Everything", "all": true }
  ],
  "alwaysImport": ["<24-hex>"]
}
```

Categories in no group are listed under "Other". `alwaysImport` records come
with every import (conditions, the license journal).

### How a push works

1. `PUT /vtt-modules/:id/bulk/manifest` (if `manifest.json` exists)
2. `PUT /vtt-modules/:id/bulk/folders?buildId=` (if `folders.json` exists)
3. `POST /vtt-modules/:id/bulk/records?type=&buildId=` per type, NDJSON, in batches.
   Each call returns `{ received, inserted, updated, unchanged, errors: [{ line, _id, error }] }`.
   A rejected record doesn't fail the rest of its batch.
4. `POST /vtt-modules/:id/bulk/finalize?buildId=` removes the module's records
   and folders this build didn't send, refreshes the source list, and bumps
   the module version if anything changed.

Finalize only runs when every record and folder was accepted: a rejected
record that already existed in the module would otherwise be removed with it.
Fix the errors and push again, or pass `--allow-errors`. Pushing the same
build again is safe; unchanged records are not rewritten.

## Ruleset Directory Structure

A ruleset directory contains a `ruleset.config.json` and all referenced files:

```
my-ruleset/
  ruleset.config.json
  character-main.html
  character-skills.html
  character-combat.html
  items-main.html
  rollhandlers/
    common.js
    attack.js
    damage.js
  scripts/
    damage-apply.js
```

## Skins

A ruleset can ship UI skins that restyle Realm (windows, chat, sheets, tags,
macro buttons). Put each one in its own folder:

```
my-ruleset/
  skins/
    pathfinder/          # folder name = skin id (lowercase letters, digits, dashes)
      skin.json          # the manifest
      frames/paper.png   # textures and fonts the manifest points at
      fonts/Body.woff2
```

Skins upload after the ruleset on every push, with either a login or a
deploy token (`PUT /rulesets/:id/skins/:slug`). Only images and fonts are
uploaded (png, jpg, webp, avif, woff2, woff, ttf, otf); anything else in the
folder, such as a font license, is skipped. The build fails if `skin.json` is
missing, invalid JSON, or points at a file that is not in the folder. Pass
`--skip-skins` to push only the ruleset.

Set the ruleset's default skin with `settings.skin` (the folder name):

```json
{ "settings": { "skin": "pathfinder" } }
```

Once the ruleset is published, anyone can use its skins in any campaign. Each
player can pick their own per ruleset in Settings; otherwise they see the default.

## Variants

A variant is a second ruleset built from the same source files, such as
Starfinder Second Edition built from the Pathfinder Second Edition repo. It
deploys to its own ruleset ID, so it has its own campaigns, modules, skin picks
and campaign settings, while one fix to a shared file ships to both.

```
my-ruleset/
  ruleset.config.json
  variants/
    space/
      variant.json        # what differs from the base
      skins/starfield/    # skins uploaded with the variant (base skins/ is not)
      characters-notes.html
```

```bash
ruleset-compiler rulesets . --variant space --output space.json
REALM_DEPLOY_TOKEN=... ruleset-compiler rulesets . --variant space --id <variant ruleset id>
```

`variant.json` (every key optional; paths are relative to the ruleset root,
like the base config's):

```json
{
  "name": "Space Game",
  "description": "...",
  "compatibility": [{ "rulesetId": "<base ruleset id>", "name": "Base Game", "typeMap": {} }],
  "settings": { "skin": "starfield" },
  "omitCampaignSettings": ["mythic"],
  "addCampaignSettings": [{ "name": "Grades", "key": "grades", "values": [{ "label": "On", "value": "on" }] }],
  "files": { "characters-notes.html": "variants/space/characters-notes.html" },
  "patches": [{ "file": "characters-main.html", "find": ">Ethnicity<", "replace": ">Home World<" }]
}
```

| Key | Effect |
|-----|--------|
| `name`, `description`, `version`, `published`, `compatibility` | Replace the base value |
| `settings` | Deep-merged into the base settings: objects merge, arrays and scalars replace, a `{ "file" }` ref replaces. Use the two keys below for campaign settings |
| `omitCampaignSettings` | Keys of base campaign settings to drop. Naming a key the base lacks fails the build |
| `addCampaignSettings` | Campaign settings to add. One with an existing key replaces it in place |
| `files` | Read the replacement wherever the base config reads that file (tabs, roll types, scripts, wizard steps) |
| `patches` | Exact text replacement in a file as it is read. Must match `count` times (default 1) or the build fails. `ruleset.config.json` can be patched too (before it is parsed), for lists inside arrays that a `settings` merge would replace whole |

A `files` override or patch for a file the build never reads also fails the
build, so renaming a base file cannot silently drop a variant change.

**Build-time constant.** Every file the compiler reads has
`__RULESET_VARIANT__` replaced with the variant id. A base build uses the
config's top-level `variantId` (not sent to the API), or `""`. Shared scripts
branch on it:

```js
const RULESET_VARIANT = "__RULESET_VARIANT__";
const isSpace = () => RULESET_VARIANT === "space";
```

A compiler older than variant support leaves the token as-is, which compares
unequal to every variant id, so the base behavior is the safe default.

## `ruleset.config.json`

This is the main configuration file. It defines the ruleset name, record types, and settings. Any value can reference an external file using `{ "file": "path/to/file" }` — the compiler inlines file contents automatically.

### Top-Level Fields

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Ruleset display name |
| `description` | string | Short description |
| `version` | number | Version number |
| `records` | array | Record type definitions (see below) |
| `settings` | object | Ruleset settings — rollTypes, damage, effects, etc. |
| `compatibility` | array | Cross-ruleset import compatibility (see below) |

### Compatibility

`compatibility` lets a ruleset import content from other rulesets, remapping record
types that are named differently. Each entry declares a source ruleset (by its
`rulesetId`, which is stable across dev/prod for official rulesets) and a `typeMap`
of `their record type → this ruleset's record type`. Record types not in the map
import unchanged (they just won't be compendium-searchable under this ruleset).

Modules built for a listed ruleset then appear in this ruleset's in-campaign Modules
window, and on import their remappable record types are converted automatically.

```json
"compatibility": [
  {
    "rulesetId": "66e37156b49c73d33593dbfd",
    "name": "D&D 5e (2024)",
    "typeMap": { "species": "heritage", "subclass": "archetypes" }
  }
]
```

Each ruleset declares its own compatibility independently — e.g. Level Up maps 5e's
`species` → `heritage`, while 5e maps Level Up's `heritage` → `species`.

### Records

Each record definition is a standard record, list, or reusable panel:

**Standard records** — full record sheets with tabs:

```json
{
  "name": "Characters",
  "type": "characters",
  "minX": 550,
  "minY": 600,
  "tabs": [
    { "name": "Main", "file": "character-main.html" },
    { "name": "Skills", "file": "character-skills.html" }
  ],
  "hideFromCompendium": false,
  "isList": false,
  "icon": "",
  "filters": {}
}
```

**List records** — embedded lists used inside other records (e.g., inventory, attack list):

```json
{
  "name": "Inventory List",
  "type": "inventory_list",
  "isList": true,
  "singleRow": false,
  "showAddButton": true,
  "showDeleteButton": true,
  "addButtonText": "Add Item",
  "newItemName": "New Item",
  "emptyListText": "Drop Items Here",
  "allowedListTypes": ["items"],
  "tabs": [{ "name": "Main", "file": "inventory-list.html" }]
}
```

List records support additional fields:

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `showAddButton` | boolean | false | Show the "Add" button |
| `showDeleteButton` | boolean | false | Show delete buttons on rows |
| `addButtonText` | string | "" | Label for the add button |
| `newItemName` | string | "" | Default name for new items |
| `emptyListText` | string | "" | Placeholder when list is empty |
| `allowedListTypes` | string[] | [] | Record types that can be dropped into this list |
| `singleRow` | boolean | false | Render as a single-row inline list |
| `maxLength` | number | 0 | Max items (0 = unlimited) |
| `stackDuplicates` | boolean | false | Stack duplicate items instead of adding new rows |
| `countFieldName` | string | "" | Field name for stack count |
| `disableDrop` | boolean | false | Prevent drag-and-drop onto this list |
| `filterCriteria` | array | [] | Filter items shown in the list |
| `orderCriteria` | array | [] | Sort order for items |

**Panel records** are reusable embedded layouts. They are not standalone
Compendium records and store their child values beneath the `<panel>` field on
the parent record:

```json
{
  "name": "Attributes Panel",
  "type": "attributes_panel",
  "isPanel": true,
  "tabs": [{ "name": "Main", "file": "panels/attributes.html" }]
}
```

Embed that layout from any record or list layout:

```html
<panel paneltype="attributes_panel" field="attributes"></panel>
```

If `attributes.html` contains `<numberfield field="strength">`, its value is
stored at `record.data.attributes.strength`. Panel definitions use their first
tab as the embedded layout. Panels can contain normal fields, lists, and other
non-recursive panels.

The `field` attribute is optional. If it is omitted or empty, panel fields stay
at the current data path, so `strength` is stored at `record.data.strength`.

### File References

Anywhere in the config, use `{ "file": "relative/path" }` to inline a file's contents:

```json
{
  "settings": {
    "otherSettings": {
      "commonScript": { "file": "rollhandlers/common.js" }
    },
    "rollTypes": [
      { "name": "attack", "file": "rollhandlers/attack.js" }
    ],
    "combatTracker": {
      "onRollInitiative": { "file": "scripts/on-roll-initiative.js" }
    }
  }
}
```

- **Tab files**: `{ "file": "character-main.html" }` → compiled to `{ "layout": "<html content>" }`
- **Roll types**: `{ "file": "rollhandlers/attack.js" }` → compiled to `{ "handleResult": "<js content>" }`
- **Everything else**: `{ "file": "..." }` → replaced with the file's text content

### Settings

The `settings` object configures gameplay mechanics. Key sections:

- **`rollTypes`** — Roll handler scripts (attack, damage, skill checks, etc.)
- **`otherSettings.commonScript`** — Shared JavaScript available to all rollhandlers
- **`healthIndicator`** — Token health bar configuration
- **`tokenStatuses`** — Computed statuses such as "Bloodied" (a formula over token data), drawn on tokens and read with `api.hasStatus`. See WIKI.md, "Token statuses"
- **`combatTracker`** — Initiative and combat tracking
- **`damage`** — Damage/healing system configuration
- **`effects`** — Status effects available in the game
- **`partySheet`** — Party sheet column configuration
- **`tokenSize`** — Available token sizes

See the [example config](example/ruleset.config.json) for a complete reference.

## Example

See the [example/](example/) directory for a minimal ruleset configuration that demonstrates the structure.
