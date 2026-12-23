# Ruleset Compiler

The **Ruleset Compiler** is a CLI tool that lets you maintain a Realm VTT ruleset as a local folder of HTML, JavaScript, and JSON files — then compile and push it to the Realm VTT API with a single command.

Instead of editing every tab, rollhandler, and setting through the in-app ruleset editor, you can keep your ruleset under version control (git), edit it in your favorite editor, and publish changes whenever you're ready.

- **Source**: [`tools/ruleset-compiler`](https://github.com/realmvtt/realmvtt-rulesets/tree/main/tools/ruleset-compiler)
- **Requires**: Node.js 18 or later (uses native `fetch`)

## Table of Contents

1. [Ruleset Compiler](#ruleset-compiler) — installation, CLI usage, and the `ruleset.config.json` reference
2. [Advanced Ruleset Creation — Understanding Record Data](#advanced-ruleset-creation--understanding-record-data) — anatomy of a record, `fields` vs `data`, and embedded list records
3. [Advanced — Using the Record API Directly](#advanced--using-the-record-api-directly) — auth, CRUD endpoints, query operators, and import patterns

---

## Installation

Clone the `realmvtt-rulesets` repository and install dependencies:

```bash
git clone https://github.com/realmvtt/realmvtt-rulesets.git
cd realmvtt-rulesets/tools/ruleset-compiler
npm install
```

That's it — there is no build step.

---

## Quick Start

From the `tools/ruleset-compiler` directory:

```bash
# Compile and upload (interactive — prompts for credentials and target ruleset)a
node src/cli.js ../../my-ruleset

# Compile to a file (no upload — useful for inspection or CI)
node src/cli.js ../../my-ruleset --output build.json

# Dry run — print the compiled JSON to stdout
node src/cli.js ../../my-ruleset --dry-run

# Upload to a specific ruleset by ID
node src/cli.js ../../my-ruleset -e you@example.com -p yourpassword -i 64a1b2c3d4e5f6

# Create a brand-new ruleset
node src/cli.js ../../my-ruleset --new
```

If you omit both `--id` and `--new`, the tool fetches the list of rulesets you own and lets you pick one interactively.

### Command-line options

| Option                  | Description                                              |
| ----------------------- | -------------------------------------------------------- |
| `-e, --email <email>`   | Realm VTT account email                                  |
| `-p, --password <pass>` | Realm VTT account password                               |
| `-t, --token <token>`   | JWT token (bypasses login)                               |
| `-i, --id <rulesetId>`  | Update this ruleset by ID                                |
| `--new`                 | Create a new ruleset instead of updating                 |
| `--url <url>`           | API base URL (default: `https://utilities.realmvtt.com`) |
| `--dry-run`             | Build JSON and print to stdout — does not upload         |
| `--output <file>`       | Build JSON and write to a file — does not upload         |
| `--skip-skins`          | Don't upload the skins in `skins/`                       |
| `-v, --verbose`         | Verbose logging                                          |

---

## Directory Layout

A ruleset directory is just a folder containing a `ruleset.config.json` and any HTML/JS files it references:

```
my-ruleset/
  ruleset.config.json
  character-main.html
  character-skills.html
  character-combat.html
  items-main.html
  abilities-main.html
  skill-list.html
  inventory-list.html
  attack-list.html
  rollhandlers/
    common.js
    skill.js
    damage.js
    attack.js
  scripts/
    on-roll-initiative.js
    damage-apply.js
    healing-apply.js
    rest.js
  skins/                 # optional UI skins (see Skins)
    my-skin/
      skin.json
      frames/paper.png
```

File paths inside `ruleset.config.json` are resolved **relative to the ruleset directory**.

---

## `ruleset.config.json`

This is the single source of truth. It defines the ruleset's name, all record types, and the settings object (rollhandlers, damage, effects, combat tracker, party sheet, etc.).

Anywhere in the config you can replace a string value with `{ "file": "relative/path" }` and the compiler will inline that file's contents at build time. This works for:

- **Tab HTML** — compiled to the tab's `layout` field
- **Roll handlers** — compiled to the roll type's `handleResult` field
- **Any other script field** — replaced with the file's raw text

### Top-level fields

| Field         | Type   | Description                                         |
| ------------- | ------ | --------------------------------------------------- |
| `name`        | string | Ruleset display name                                |
| `description` | string | Short description                                   |
| `version`     | number | Version number                                      |
| `records`     | array  | Record type definitions                             |
| `settings`    | object | Ruleset settings (rollTypes, damage, effects, etc.) |

### Records

Each entry in `records` is a **standard record** (a full sheet with tabs), a
**list record** (an embedded array), or a **panel record** (a reusable embedded
object layout).

List records set `"isList": true` and support extra fields like `showAddButton`, `allowedListTypes`, `filterCriteria`, and `orderCriteria`.

Panel records set `"isPanel": true`. Their first tab supplies the reusable
layout, and they are embedded with:

```html
<panel paneltype="attributes_panel" field="attributes"></panel>
```

Fields in the panel are scoped beneath the embedding field. For example,
`<numberfield field="strength">` in this panel reads and writes
`record.data.attributes.strength`. Panel records are hidden from the Compendium
and module record-type selectors because they define layout, not standalone
campaign content.

The embedding `field` is optional. When omitted or empty, the panel stays at the
current data path, so the same `strength` field reads and writes
`record.data.strength`.

### Full example

Here's an example `ruleset.config.json` you can copy as a starting point. It defines a small ruleset with characters, NPCs, items, abilities, a few list types, and wires up rollhandlers + scripts from external files. Another, more complete can be found in `tools/ruleset-compiler/example/ruleset.config.json`.

```json
{
  "name": "My Custom RPG",
  "description": "A custom tabletop RPG ruleset for Realm VTT",
  "version": 1,

  "records": [
    {
      "name": "Characters",
      "type": "characters",
      "minX": 550,
      "minY": 600,
      "tabs": [
        { "name": "Main", "file": "character-main.html" },
        { "name": "Skills", "file": "character-skills.html" },
        { "name": "Combat", "file": "character-combat.html" },
        { "name": "Inventory", "file": "character-inventory.html" },
        { "name": "Notes", "file": "character-notes.html" }
      ],
      "hideFromCompendium": false,
      "isList": false,
      "icon": "",
      "filters": {}
    },
    {
      "name": "NPCs",
      "type": "npcs",
      "minX": 500,
      "minY": 500,
      "tabs": [
        { "name": "Main", "file": "npcs-main.html" },
        { "name": "Inventory", "file": "npcs-inventory.html" },
        { "name": "Description", "file": "npcs-description.html" }
      ],
      "isList": false,
      "icon": ""
    },
    {
      "name": "Items",
      "type": "items",
      "tabs": [
        { "name": "Main", "file": "items-main.html" },
        { "name": "Rules", "file": "items-rules.html" }
      ],
      "icon": "IconBox"
    },
    {
      "name": "Abilities",
      "type": "abilities",
      "tabs": [
        { "name": "Main", "file": "abilities-main.html" },
        { "name": "Rules", "file": "abilities-rules.html" }
      ],
      "icon": "IconStar"
    },
    {
      "name": "Skill List",
      "type": "skill_list",
      "isList": true,
      "showAddButton": true,
      "showDeleteButton": true,
      "addButtonText": "Add Skill",
      "newItemName": "New Skill",
      "disableDrop": true,
      "tabs": [{ "name": "Main", "file": "skill-list.html" }]
    },
    {
      "name": "Attack List",
      "type": "attack_list",
      "isList": true,
      "disableDrop": true,
      "emptyListText": "Equip weapons on the Inventory tab",
      "filterCriteria": [
        {
          "field": "type",
          "operator": "equals",
          "value": "weapon",
          "isOr": false
        },
        {
          "field": "carried",
          "operator": "equals",
          "value": "equipped",
          "isOr": false
        }
      ],
      "tabs": [{ "name": "Main", "file": "attack-list.html" }]
    },
    {
      "name": "Inventory List",
      "type": "inventory_list",
      "isList": true,
      "showAddButton": true,
      "showDeleteButton": true,
      "addButtonText": "Add Item",
      "newItemName": "New Item",
      "emptyListText": "Drop Items Here",
      "allowedListTypes": ["items"],
      "orderCriteria": [{ "field": "name", "descending": false }],
      "tabs": [{ "name": "Main", "file": "inventory-list.html" }]
    }
  ],

  "settings": {
    "healthIndicator": {
      "disabled": false,
      "maxHealthField": "maxHp",
      "currentHealthField": "curHp",
      "color": [
        { "percentage": 0, "color": "#4A0000", "label": "Dead" },
        { "percentage": 1, "color": "#8B0000", "label": "Critical" },
        { "percentage": 25, "color": "#CC4400", "label": "Bloodied" },
        { "percentage": 50, "color": "#FF8C00", "label": "Injured" },
        { "percentage": 75, "color": "#B8860B", "label": "Hurt" },
        { "percentage": 100, "color": "#00FF00", "label": "Healthy" }
      ]
    },
    "combatTracker": {
      "initiativeMode": "standard",
      "initiative": "initiative",
      "initiativeWidth": 50,
      "order": "desc",
      "slotBased": false,
      "clearSlotsPerRound": false,
      "manualOptions": {
        "groupBySide": true,
        "sideOrder": "manual",
        "defaultStartSide": "friend"
      },
      "additionalFields": [],
      "onRollInitiative": { "file": "scripts/on-roll-initiative.js" },
      "onRollInitiativeGroup": {
        "file": "scripts/on-roll-initiative-group.js"
      },
      "onTokenAdd": { "file": "scripts/on-token-add.js" },
      "onEncounterStart": { "file": "scripts/on-encounter-start.js" },
      "onEncounterEnd": { "file": "scripts/on-encounter-end.js" },
      "onTurnStart": { "file": "scripts/on-turn-start.js" },
      "onTurnEnd": { "file": "scripts/on-turn-end.js" },
      "onRoundStart": { "file": "scripts/on-round-start.js" },
      "onRoundEnd": { "file": "scripts/on-round-end.js" }
    },
    "rollTypes": [
      { "name": "skill", "file": "rollhandlers/skill.js" },
      { "name": "damage", "file": "rollhandlers/damage.js" },
      { "name": "attack", "file": "rollhandlers/attack.js" }
    ],
    "damage": {
      "enableDamage": true,
      "enableHealing": true,
      "damageScript": { "file": "scripts/damage-apply.js" },
      "healingScript": { "file": "scripts/healing-apply.js" }
    },
    "otherSettings": {
      "commonScript": { "file": "rollhandlers/common.js" },
      "scripts": {
        "rest": { "file": "scripts/rest.js" }
      },
      "defaultDice": "default",
      "defaultUnitsPerSquare": 1,
      "defaultUnits": "feet"
    },
    "partySheet": {
      "awards": {
        "enabled": true,
        "xpName": "XP",
        "xpField": "xp",
        "xpMethod": "award_equally"
      }
    },
    "tokenSize": [
      { "size": 0.5, "label": "Tiny" },
      { "size": 1, "label": "Medium" },
      { "size": 2, "label": "Large" },
      { "size": 3, "label": "Huge" }
    ]
  }
}
```

#### Some Things to Note

- The `filters` field on record types defines filters available in the Compendium for users. Using `dynamic` is a good choice here because it tells the VTT to build the options based on what is set in the database. You can also provide an array of string values that they can select from as options for that filter.
- The `hasToken` field is a newer feature for record types. By default all Characters and NPCs have a token. If you want to define other record types such as Vehicles that have tokens, set `hasToken` to true.
- The `icon` field can be set to a Tabler icon (https://tabler.io/icons) or a React GameIcon icon (https://react-icons.github.io/react-icons/icons/gi/). You should set one on all non-list record types (besides Characters and NPCs which have defaults) so that they have proper icons within the VTT.

#### Health indicator

`settings.healthIndicator` controls the colored bar shown on tokens on the map:

| Field                | Type    | Description                                                                                  |
| -------------------- | ------- | -------------------------------------------------------------------------------------------- |
| `disabled`           | boolean | Set `true` to hide the health bar entirely for all tokens in this ruleset                    |
| `maxHealthField`     | string  | The `data.*` field name that holds a token's maximum HP (e.g. `"maxHp"`, `"hitpoints"`)     |
| `currentHealthField` | string  | The `data.*` field name that holds a token's current HP (e.g. `"curHp"`, `"curhp"`)         |
| `color`              | array   | Threshold list — see below                                                                   |

The `color` array defines how the bar looks at different HP percentages. Each entry has:

| Key          | Description                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------- |
| `percentage` | The HP percentage **at or below which** this entry applies (0 = dead, 100 = fully healthy)         |
| `color`      | Hex color string for the bar at this threshold (e.g. `"#00FF00"`)                                  |
| `label`      | Short text shown to describe the health state — this is the **health text** (e.g. `"Bloodied"`)    |

Entries are matched from **lowest percentage upward**: the first entry whose `percentage` is ≥ the current HP% is used. A typical setup has `0` ("Dead"), a handful of intermediate bands, and `100` ("Healthy"). At 0 HP the `0`-entry fires; at full HP the `100`-entry fires.

```json
"healthIndicator": {
  "disabled": false,
  "maxHealthField": "maxHp",
  "currentHealthField": "curHp",
  "color": [
    { "percentage": 0,   "color": "#4A0000", "label": "Dead"     },
    { "percentage": 1,   "color": "#8B0000", "label": "Critical" },
    { "percentage": 25,  "color": "#CC4400", "label": "Bloodied" },
    { "percentage": 50,  "color": "#FF8C00", "label": "Injured"  },
    { "percentage": 75,  "color": "#B8860B", "label": "Hurt"     },
    { "percentage": 100, "color": "#00FF00", "label": "Healthy"  }
  ]
}
```

#### Token statuses

`settings.tokenStatuses` defines **computed statuses**: conditions such as "Bloodied" that a token has whenever a formula over its data is true. Nothing is applied to the token. The VTT draws an indicator on every token whose formula holds, updates it the moment its data changes, and removes it on its own once the formula stops holding (for example, after healing). Ruleset scripts read the same status with `api.hasStatus`.

Use a token status instead of an auto-applied effect when the condition is purely a function of the token's numbers. An effect has to be added and removed at the right moments, and goes stale if a script misses one. A status can't.

```json
"tokenStatuses": [
  {
    "id": "bloodied",
    "label": "Bloodied",
    "formula": "curhp > 0 && curhp <= floor(hitpoints / 2)",
    "recordTypes": ["npcs"],
    "visibleTo": "all",
    "indicator": { "style": "badge", "color": "#b3261e", "icon": "droplet" }
  }
]
```

| Field         | Type     | Description |
| ------------- | -------- | ----------- |
| `id`          | string   | **Required.** Stable identifier scripts pass to `api.hasStatus(id)`. Case-insensitive. |
| `label`       | string   | Name shown in hover text and tooltips. Defaults to `id`. |
| `formula`     | string   | **Required.** Expression that is true while the token has the status. See the formula syntax below. |
| `recordTypes` | string[] | Record types it applies to, e.g. `["npcs"]`. Omit for every type. |
| `visibleTo`   | string   | Who sees the indicator: `"all"` (default), `"friendly"` (the GM, plus everyone on friendly tokens), or `"gm"`. `api.hasStatus` ignores this. |
| `indicator`   | object   | How it looks on the map (below). |

**Indicator.** `indicator.style` picks one of:

| Style     | Look |
| --------- | ---- |
| `"badge"` | Default. A colored disc with a white icon in the token's top-left corner (effect icons use the top-right). Several badges stack downward. |
| `"ring"`  | A solid colored ring around the token. Several rings step outward. |
| `"pulse"` | The same ring, pulsing. Use it for something that needs attention. |
| `"none"`  | No map indicator: only the hover label, the combat tracker icon, and `api.hasStatus`. |

`indicator.color` is a hex color (default `"#b3261e"`). `indicator.icon` applies to badges and the combat tracker. Use one of the built-in icons (`droplet`, `skull`, `heart-broken`, `alert-triangle`, `flame`, `star`, `shield`, `bolt`, `swords`, `eye-off`) or an image URL. With no icon, the badge shows the label's first letter.

Every visible status also appears as a colored line in the token's hover text (2D and 3D) and as a small icon in the top-left corner of its combat tracker card.

**Formula syntax.** A formula is a small, safe expression language rather than JavaScript:

- **Field names** read the token's `data`: the token's own data first, then its linked record's (characters keep HP on the record), the same way the health bar does. Use dots for nested fields (`stats.hp.current`). A missing field reads as `0`, and a numeric string reads as a number.
- **`token.<field>`** reads the token itself, e.g. `token.faction == 'enemy'`.
- **Numbers**, **strings** in single or double quotes, `true` and `false`.
- **Operators:** `+ - * / %` (dividing by zero gives `0`), `< <= > >=`, `== !=` (also `=== !==`; strings compare as text, everything else as numbers), `&& || !` (also `and or not`), and parentheses.
- **Functions:** `floor`, `ceil`, `round`, `min`, `max`, `abs`.

A formula that doesn't parse turns its status off and logs a warning in the browser console. It never throws.

```text
curhp > 0 && curhp <= floor(hitpoints / 2)    // bloodied (5e 2024, A5e)
curhp < hitpoints                             // wounded
curhp > 0 && curhp <= hitpoints * 0.25        // critical
stress >= 10 and token.faction == 'friend'    // nested logic, token fields
```

**Reading a status in scripts.** `api.hasStatus(statusId, target)` returns `true` while the target's formula holds, and `api.getStatuses(target)` returns the ids of every status it has. `target` is any token or record. It defaults to the script's own token, else its record. Visibility doesn't apply.

```js
if (api.hasStatus("bloodied", target)) {
  // e.g. add bloodied-only attack bonuses
}
```

Check the status with `api.hasStatus`, not by looking for an effect of the same name. The status stays correct even when no effect was ever applied.

#### Damage types

`settings.damage.damageTypes` is a plain object mapping each damage type name (e.g. `"fire"`, `"slashing"`) to a display descriptor. These names are what your rollhandlers pass as the damage type when calling the damage system, and what the damage/healing UI shows to the user.

> **The roll must be of type `"damage"`.** Damage typing — the colored icon, resistance/immunity/vulnerability handling, and the Apply Damage UI — only kicks in when the roll is dispatched as a roll of type `"damage"`. That is the final argument to `api.promptRoll(name, formula, modifiers, metadata, 'damage')` (and the `name: "damage"` entry under `rollTypes`). A roll dispatched under any other type (`"attack"`, `"skill"`, a custom type, …) is treated as an untyped roll regardless of what damage-type string you pass in, so the icon won't render and damage won't be reduced/scaled by the target's resistances. Healing works the same way via roll type `"healing"`.

```json
"damageTypes": {
  "bludgeoning": { "icon": "icon-bludgeoning", "color": "default" },
  "slashing":    { "icon": "icon-slashing",    "color": "default" },
  "fire":        { "icon": "icon-fire",        "color": "orange"  },
  "cold":        { "icon": "icon-cold",        "color": "blue"    },
  "lightning":   { "icon": "icon-lightning",   "color": "yellow"  },
  "acid":        { "icon": "icon-acid",        "color": "lime"    },
  "poison":      { "icon": "icon-poison",      "color": "green"   },
  "healing":     { "icon": "icon-healing",     "color": "teal"    }
}
```

| Property | Description                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------ |
| `icon`   | Icon identifier — a Realm VTT DamageTypes glyph (`icon-*`, see list below), a Tabler icon, or a GameIcons icon (see **Using Tabler or GameIcons icons** below) |
| `color`  | Named Mantine color — one of `"default"`, `"dark"`, `"gray"`, `"red"`, `"pink"`, `"grape"`, `"violet"`, `"indigo"`, `"blue"`, `"cyan"`, `"teal"`, `"green"`, `"lime"`, `"yellow"`, `"orange"` — or any CSS color string (e.g. `"#8b6fc9"`) |

**Available icon values:**

| Icon class          | Icon class         |
| ------------------- | ------------------ |
| `icon-acid`         | `icon-mental`      |
| `icon-bleed`        | `icon-necrotic`    |
| `icon-bludgeoning`  | `icon-piercing`    |
| `icon-cold`         | `icon-poison`      |
| `icon-explosive`    | `icon-precision`   |
| `icon-fire`         | `icon-psychic`     |
| `icon-force`        | `icon-radiant`     |
| `icon-grenade`      | `icon-rifle`       |
| `icon-handgun`      | `icon-slashing`    |
| `icon-healing`      | `icon-sonic`       |
| `icon-holy`         | `icon-spirit`      |
| `icon-lightning`    | `icon-unholy`      |
| `icon-magic`        | `icon-vitality`    |
|                     | `icon-void`        |

**Using Tabler or GameIcons icons**

`icon` is not limited to the dicefont glyphs above. When the value is **not** a
Realm dicefont class, Realm VTT falls back to its general icon set, so a damage
type may also use a Tabler or GameIcons icon:

| Source         | Format                                   | Examples                            |
| -------------- | ---------------------------------------- | ----------------------------------- |
| Realm dicefont | `icon-<name>` — lowercase, hyphenated    | `icon-fire`, `icon-slashing`        |
| Tabler         | `Icon<Name>` — PascalCase, `Icon` prefix | `IconFlame`, `IconLeaf`, `IconBolt` |
| GameIcons      | `Gi<Name>` — PascalCase, `Gi` prefix     | `GiFire`, `GiPoisonBottle`          |

The name must match the icon's export name **exactly**, including capitalization
— there is no normalization:

- ✅ `IconLeaf` — resolves to the Tabler leaf icon
- ❌ `icon-leaf` — the `icon-` prefix makes Realm VTT treat it as a (non-existent) dicefont class, so nothing renders
- ❌ `leaf` / `iconleaf` — not a recognized export name, so nothing renders

Browse names at <https://tabler.io/icons> (prefix the icon name with `Icon`) and
<https://react-icons.github.io/react-icons/icons/gi/> (names already include the
`Gi` prefix). The `color` you set tints the icon regardless of its source.

If you leave `damageTypes` as `{}` the damage UI still works — damage types just won't show a colored icon.

#### Secondary health stat

`settings.damage` supports a **secondary stat** — a second resource track shown alongside HP (e.g. Strain, Stress, Trauma). When enabled, the UI shows a separate damage/healing button for this stat and routes its damage through a dedicated script.

| Field                  | Type    | Description                                                                                           |
| ---------------------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `enableSecondaryStat`  | boolean | Set `true` to enable the secondary stat track                                                         |
| `secondaryStatLabel`   | string  | Display name for the stat (e.g. `"Strain"`, `"Stress"`, `"Trauma"`)                                   |
| `secondaryStatScript`  | file    | Script that applies damage/healing to the secondary stat — same `{ "file": "..." }` pattern as `damageScript` |
| `secondaryStatIcon`    | string  | Tabler icon name for the stat (e.g. `"IconBrain"`, `"IconFlame"`)                                     |
| `secondaryStatColor`   | string  | Named Mantine color for the stat's UI elements (same options as damage type colors above)              |

```json
"enableSecondaryStat": true,
"secondaryStatLabel": "Strain",
"secondaryStatScript": { "file": "scripts/strain-apply.js" },
"secondaryStatIcon": "IconBrain",
"secondaryStatColor": "violet"
```

The `secondaryStatScript` receives the same arguments as `damageScript` / `healingScript` and is responsible for reading and writing whatever fields you use to track this secondary resource (e.g. `data.strain`, `data.strainThreshold`).

### Combat tracker — initiative modes

`settings.combatTracker.initiativeMode` selects how the combat tracker decides whose turn it is. The value is one of:

- **`"standard"`** (default) — numeric initiative. `initiative` names the field on each token holding the value; `order` controls the sort (`"desc"` = highest acts first, `"asc"` = lowest first). Use this for d20-style systems where every combatant rolls their own init.
- **`"slot"`** — initiative slots. Same numeric model as `standard`, but the GM can assign a token to each slot row in the tracker (useful for systems where initiative is held by the slot, not the token). Set `clearSlotsPerRound` if slots reset every round.
- **`"manual"`** — GM-driven. No fixed numeric order; the GM clicks the active token. Sides come from each token's `faction` (`"friend"` / `"enemy"` / `"neutral"`). Configured via `manualOptions`:
  - `groupBySide` (default `true`) — render the tracker as friend/enemy/neutral sections, with the side acting first this round on top.
  - `sideOrder` — `"manual"` (default) means whoever the GM (or `defaultStartSide`) starts goes first; `"rolled"` means the side whose token rolls best on the `initiative` field wins (high or low decided by `order`). `"rolled"` keeps the per-token init column visible and the per-token Roll Initiative buttons enabled, so the existing `onRollInitiative` hook still drives the dice.
  - `defaultStartSide` — `"friend"` / `"enemy"` / `"neutral"` (or omitted). In `manual` order, this side auto-starts each round; in `rolled` order, it's the tiebreaker when faction max-init values are equal.

- **`"alternating"`** — sides take turns. The side that is up picks any of its creatures that still has a turn, then the other side picks. When one side runs out, the other takes the rest of its turns in a row. Configured via `alternatingOptions` (see [Alternating initiative](#combat-tracker-alternating-initiative)).

`initiativeWidth` (number, default `50`) sets the pixel width of the initiative input on each tracker row. Widen it when initiative values carry decimals or large numbers (e.g. `12.2` for a tie-breaker die) so they don't overflow. Decimal values are preserved when the GM edits the field.

Back-compat: the legacy `slotBased: true` boolean is still read — if `initiativeMode` is missing it's treated as `"slot"`. New rulesets should set `initiativeMode` explicitly.

### Combat tracker: alternating initiative

```json
"combatTracker": {
  "initiativeMode": "alternating",
  "alternatingOptions": {
    "turnsField": "turnsPerRound",
    "defaultStartSide": "friend",
    "squads": { "field": "organization", "value": "minion", "maxSize": 8 }
  }
}
```

- **Sides** come from each token's `faction`: `"friend"` on one, everyone else on the other. The same side starts every round. `api.setStartingSide` sets it, `defaultStartSide` is used until then, and with neither the GM picks in the tracker.
- **Who picks:** players start and end their own character's turn when their side is up. The GM can start anyone's turn at any time. An out-of-order turn doesn't cost the other side its pick.
- `turnsField` names a number in the token's data: how many turns it takes each round (default 1). Its turns are never back to back while anyone else can act.
- `squads` groups same-named tokens into squads that share one turn, when the data `field` equals `value`. `maxSize` is the most in a squad. Tokens added to the tracker together form a new squad. Each member keeps its own health, and the squad's health bar in the tracker and the carousel adds up its members, without the captain.
- **Units** act on one turn: a `"squad"`, with an optional captain, or a `"shared"` turn (a rider and mount, a hero and companion). **Groups** are picked together, but each member takes its own turn.

The tracker document carries `turnsTaken` (turns used this round, by token id), `units`, `groups`, `activeTokenId`, `activeUnitId`, `activeGroupId`, `activeSide` and `roundStartSide`. Read them with `api.getCombatTracker`.

Hooks run as in the other modes, once for each turn. For a unit, `data.token` is its leader, `data.unitTokens` lists every member, and `data.unit` and `data.group` describe them. `onEncounterStart` runs before anyone acts, so `onTurnStart` first runs when a turn is started, not when the encounter is.

| Script call | Does |
| --- | --- |
| `api.setStartingSide("friend" \| "enemy")` | Which side goes first each round. GM only. |
| `api.startTurn(token)`, `api.endTurn()` | Start or end a turn. A player's call asks the GM's client. |
| `api.setCombatUnit({ id?, name?, kind, tokens, leader?, captain?, color? })` | Make or change a squad or shared turn. `tokens: []` with an `id` removes it. GM only. |
| `api.setCombatGroup({ id?, name?, tokens, color? })` | Make or change a group. GM only. |
| `api.addToCombat(tokens)`, `api.removeFromCombat(tokens)` | Add or take out combatants. GM only. |

### Forced movement from scripts

`api.forceMove(token, options)` pushes, pulls or slides a token with one smooth slide that every player sees. It reports what happened and leaves the damage to the ruleset.

```js
const r = await api.forceMove(target, { type: "push", distance: 4, from: attacker });
// { success, moved, remaining, stoppedBy, hitTokenIds, fell, path, cancelled?, error? }
if (r.stoppedBy === "token") { /* both take r.remaining damage */ }
```

| Option | Description |
| --- | --- |
| `type` | `"push"` (each square farther from `from`), `"pull"` (each square closer) or `"slide"` (any route). |
| `distance` | Squares. |
| `from` | The token or square a push or pull is measured from. |
| `rise` | Squares up (or down, if negative) for a vertical move. It counts against `distance`. |
| `fall` | `false` leaves a lifted creature in the air. Default `true`. |
| `to` | A square `{ x, y }`, instead of asking. |
| `pick` | `false` takes the farthest square, instead of asking. By default the user clicks an end square, and squares that end in a collision are red. |
| `label` | The text shown while picking. |
| `ignore` | Tokens that don't get in the way. |

`stoppedBy` is `null`, `"wall"`, `"door"`, `"object"`, `"token"`, `"edge"` or `"ground"`. `fell` is how many squares it fell at the end.

Also: `api.pickSquare({ token, range, label })` resolves a square or `null`; `api.teleportToken(token, { x, y })`; `api.swapTokens(a, b)`; `api.selectTokens(tokens)`.

### Combat tracker: campaign setting overrides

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
- `overrides` may set `initiative`, `initiativeWidth`, `initiativeMode`, `slotBased`, `clearSlotsPerRound`, `order`, `manualOptions`, and `alternatingOptions`. Other keys (scripts, `additionalFields`) are ignored. `manualOptions` and `alternatingOptions` merge into the base ones; every other key replaces the base value.
- Matching entries apply in order, so a later entry wins on the same key.

The combat tracker, the token context menu, the 2D and 3D renderers, and MCP combat all read the resolved settings. Ruleset scripts that branch on the setting (an `onRollInitiative` that rolls per side or per combatant, for example) still read it with `api.getSetting`.

### Combat tracker — additional fields

`settings.combatTracker.additionalFields` are the extra columns rendered on each tracker row (HP, AC, and so on). Each entry is:

| Field          | Type    | Description                                                                                          |
| -------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `field`        | string  | Data path on the record. Dot notation (`hitpoints`) or array lookup (`skills[name=Athletics].data.rank`) |
| `label`        | string  | Column header                                                                                        |
| `type`         | string  | `"string"` or `"number"`                                                                             |
| `width`        | number  | Column width in pixels                                                                               |
| `editable`     | boolean | Whether the GM can type into it                                                                      |
| `expandedOnly` | boolean | When `true`, the column is hidden until the GM ticks **Show More Fields** in the tracker's Menu (GM only, off by default) |
| `onChange`     | script  | JS run after the value is patched                                                                    |

The field must exist on both NPCs and characters in the ruleset.

### Campaign settings

`settings.campaignSettings` defines a list of **per-campaign options** that the GM can toggle from the campaign's settings panel. Use these for house rules and optional systems that some tables want and others don't — the ruleset ships one default, and each campaign overrides it independently. Other campaigns running the same ruleset are unaffected.

It's an array of option definitions:

| Field         | Type   | Description                                                                                          |
| ------------- | ------ | ---------------------------------------------------------------------------------------------------- |
| `name`        | string | Display label shown to the GM in the campaign settings panel                                         |
| `key`         | string | Stable identifier you read at runtime with `api.getSetting(key)` — keep it short and code-friendly    |
| `description` | string | Help text shown under the option, explaining what it does                                            |
| `values`      | array  | The available choices. Each is `{ "label": "...", "value": "..." }` — `label` is shown, `value` is returned by `api.getSetting`. The **first entry is the default** until the GM changes it. |

```json
"campaignSettings": [
  {
    "name": "Roll for NPC HP",
    "key": "rollHp",
    "description": "When adding NPCs to the Combat Tracker, roll to determine their HP",
    "values": [
      { "label": "No",  "value": "no"  },
      { "label": "Yes", "value": "yes" }
    ]
  },
  {
    "name": "Track Coin Weight",
    "key": "coinWeight",
    "description": "When calculating inventory weight, include coinage (50 coins / pound).",
    "values": [
      { "label": "No",  "value": "no"  },
      { "label": "Yes", "value": "yes" }
    ]
  }
]
```

**Reading a setting in scripts** — anywhere you have the `api` (rollhandlers, combat-tracker hooks, scripts), call `api.getSetting(key)`. It returns the `value` string of the option the GM currently has selected for this campaign:

```js
// scripts/on-token-add.js — only roll NPC HP if the GM opted in
if (api.getSetting("rollHp") === "yes") {
  // roll hit dice and set the token's HP
}
```

```js
// rollhandlers/encumbrance.js — fold coinage into carried weight when enabled
const includeCoinage = api.getSetting("coinWeight") === "yes";
```

The values are plain strings, so a two-choice option is effectively a boolean (`"yes"` / `"no"`), but `values` can hold as many choices as you like (e.g. difficulty tiers, variant rule sets) — `api.getSetting` simply returns whichever `value` is selected.

### Campaign variables

Where campaign *settings* are GM-selected configuration, campaign **variables** are **runtime state** the ruleset itself reads and writes during play: dice pools, tension tracks, doom counters, a bag of tokens. They are persisted on the campaign, synced live to every client, and writable from scripts on any client (players included).

Values must be JSON — strings, numbers, booleans, `null`, arrays, or plain objects. The backend enforces limits (100 variables per campaign, 8 KB per value, 64 KB total, nesting up to 4 levels, names of letters/digits/spaces/`_ . : -` up to 64 chars).

**Script API** — available anywhere you have `api`:

```js
// Read
const all = api.getCampaignVariables();        // whole map, e.g. { omenDice: 13, bag: [...] }
const omen = api.getCampaignVariable("omenDice"); // one value, undefined if unset

// Write (returns a promise resolving with the updated map; callback form also supported)
await api.setCampaignVariable("omenDice", 14);
await api.clearCampaignVariable("omenDice");

// Atomic read-modify-write — use for counters/pools so rapid updates can't
// lose increments (the updater receives the current value):
await api.updateCampaignVariable("omenDice", (current) => (current || 0) + 1);
```

Writes from one client are serialized, so several `setCampaignVariable` calls in a row all land. Writes from different clients are last-write-wins — prefer `updateCampaignVariable` for anything incremented.

**Visibility warning:** campaign variables are synced to *every* client in the campaign. Hiding a value in the UI (e.g. a GM-only panel) is presentation, not secrecy — do not store information players must never see.

The GM can inspect and hand-edit all variables in **View → Campaign Values** (the raw editor tab), which also lets them repair state if a script misbehaves.

### onCampaignLoad

`settings.otherSettings.onCampaignLoad` is a script fired **once per campaign entry, on GM clients only** (owner or Co-GM), after the campaign and ruleset finish loading. Use it to seed default campaign variables:

```json
"otherSettings": {
  "onCampaignLoad": { "file": "scripts/onCampaignLoad.js" }
}
```

```js
// scripts/onCampaignLoad.js — MUST be idempotent: it runs on every GM entry,
// not once per campaign, so only set what isn't already set.
if (api.getCampaignVariable("omenDice") === undefined) {
  api.setCampaignVariable("omenDice", 13);
  api.setCampaignVariable("bag", ["safe","safe","safe","safe","safe","safe","safe","safe","omen"]);
}
```

### onEffectsChanged

`settings.otherSettings.onEffectsChanged` is a script fired **once per effect change** on a character or token: an effect added, stacked, deducted, removed, or expired. It runs wherever the change comes from (Effects tab, token Effects overlay, combat tracker or carousel turn expiry, calendar expiry, `api.addEffect` / `api.removeEffect` from a script, the MCP), on the client that made the change. Nothing else runs it, so it never runs twice for one change.

Return the `data.*` fields to write. They are saved **in the same update as the effect change**, so no other write can land between the two. Any other keys are ignored.

```json
"otherSettings": {
  "onEffectsChanged": { "file": "scripts/onEffectsChanged.js" }
}
```

| Variable | Description |
| -------- | ----------- |
| `record` | The actor as it will be after the change: new `effectIds`, `effects` (hydrated, one entry per effect), and `data` with the change's own rule writes applied. |
| `recordType` | `"characters"` or `"tokens"`. |
| `data.before` | The actor as it was before the change. |
| `data.changes` | One entry per effect whose stack count moved: `{ effectId, name, oldCount, newCount, effect }`. `newCount` is 0 when it was removed. |

```js
// scripts/onEffectsChanged.js — a one-time HP loss when a condition lands or
// stacks, which removing the condition does not give back.
const change = data.changes.find((c) => c.name === "Drained");
if (!change || change.newCount <= change.oldCount) return;
const loss = Math.max(record.data.level || 0, 1) * (change.newCount - change.oldCount);
return { "data.curhp": Math.max(0, (record.data.curhp || 0) - loss) };
```

Rules:

- **Return values; don't write.** Don't call `api.setValues` or the effect API (`api.addEffect`, `api.removeEffect`) on the same actor from this hook. Effect changes on one actor run one at a time, so awaiting one from here waits on the change that is running the hook. A hook that hasn't finished after 5 seconds is skipped and the effect change is saved without it.
- **A failing hook never blocks the effect change.** Errors are logged and the change is saved as if there were no hook.
- **Effect rules still run first.** Data and Override rules on the effect apply (and restore on removal) as usual; `record.data` already includes them. Use the hook for what those can't do, like a one-way change or a value recomputed from every active effect.

### Campaign panel (Campaign Values window)

`settings.otherSettings.campaignPanel` gives the campaign a ruleset-defined window — shown under **View → Campaign Values** (or your custom name) — rendering a layout with the **same HTML syntax as record tabs**, bound to the campaign variables instead of a record. Field `name` attributes map to variable names (`name="omenDice"` reads/writes `api.getCampaignVariable("omenDice")`), and `<script>` blocks plus `onclick`/`onchange` handlers work exactly as in tabs.

| Field    | Type    | Description                                                                       |
| -------- | ------- | --------------------------------------------------------------------------------- |
| `name`   | string  | Window title and View-menu label. Defaults to "Campaign Values".                  |
| `icon`   | string  | Tabler icon name for the View-menu entry (e.g. `"IconSparkle"`). Defaults to `IconClipboardList`. |
| `file` / `layout` | string | The layout HTML — use `"file"` (tab-style, compiled to `layout`) or inline `layout`. |
| `gmOnly` | boolean | If true, only the GM and Co-GMs see the menu entry and panel. Default false (players see it too). |
| `width` / `height` | number | Default window size in pixels (users' resizes persist per campaign).    |

```json
"otherSettings": {
  "campaignPanel": {
    "name": "Omen Dice",
    "icon": "IconSparkle",
    "file": "layouts/campaignPanel.html",
    "width": 420,
    "height": 360
  }
}
```

The menu entry only appears when the panel is defined (or, for GMs, when any variables exist — that opens the raw editor). The window toggles with the `\` key. Inside the layout, branch GM-only *sections* on `isGM` in scripts — but remember the visibility warning above: this hides, it does not protect.

### Skins

A ruleset can ship UI skins that restyle Realm for its campaigns: windows,
chat cards, the hotbar and drawer, scene tools, character sheets, tag colors,
chat macro buttons, and the loading and pause screens. Each skin is a folder
under `skins/`:

```
my-ruleset/
  skins/
    pathfinder/            # folder name = skin id (lowercase letters, digits, dashes)
      skin.json            # the manifest
      frames/paper.png     # textures and art the manifest points at
      fonts/Body.woff2     # fonts
```

On every push the compiler uploads each skin after the ruleset (with a login
or a deploy token). Only images and fonts are uploaded (png, jpg, webp, avif,
woff2, woff, ttf, otf); anything else in the folder, such as a font license,
is skipped. The build fails if `skin.json` is missing or invalid JSON, or
points at a file that is not in the folder. Uploading a skin again replaces
it. `--skip-skins` pushes only the ruleset.

Set the ruleset's default skin in `settings.skin` (the folder name):

```json
{ "settings": { "skin": "pathfinder" } }
```

Once the ruleset is published, anyone can use its skins in any campaign. Each
player can pick their own skin per ruleset in Settings > Appearance; otherwise
they see the ruleset's default. You can also upload, preview and delete skins in the
ruleset editor's **Skins** tab.

#### `skin.json`

A skin is data only: Realm validates every value and builds the CSS itself,
so a manifest can't run scripts or load files from outside its folder. File
paths are relative to the skin folder. Colors are hex (`#5e0000`), `rgb()`,
`rgba()` or `transparent`.

| Field         | Description |
| ------------- | ----------- |
| `name`        | Display name (required) |
| `colorScheme` | `"light"` or `"dark"` (required) |
| `palette`     | `colors` (10-shade ramps for `primary`, `secondary`, `red`, `gray`, ...), `primaryShade`, and `other` (window and chat card colors) |
| `tokens`      | Sheet design tokens: `accent`, `bg`, `surface`, `text`, `text-dim`, `border`, `divider`, `danger`, `success`, ... |
| `fonts`       | `[{ "family", "src", "weight", "style" }]`, up to 12 |
| `fontRoles`   | Font family per role: `body`, `heading`, `windowTitle`, `modalTitle` (dialog titles, defaults to `windowTitle`), `chat`, `whisper` |
| `radius`      | Default corner radius for inputs and buttons, in px |
| `frames`      | How each UI slot is drawn (below) |
| `recordTypes` | Per record type overrides, e.g. `{ "characters": { "frames": { "windowHeader": {...} } } }` (slots: `window`, `windowHeader`, `tabList`, `tab`, `tabActive`, `recordBody`) |
| `tags`        | Chat and sheet tag colors by content (below) |
| `macroButtons`| Chat macro button looks (below) |
| `sheetButtons`| Looks for sheet buttons tagged `skin="..."` (below) |
| `scrollbar`   | `{ "thumb", "thumbHover" }` |

**Frames.** `frames` maps a slot to how it is drawn. Slots: `window`,
`windowHeader`, `recordWindowHeader`, `windowTitle`, `windowContent`,
`recordWindowContent`, `recordBody`, `tabList`, `tab`, `tabActive`,
`chatCard`, `chatCardWhisper`, `chatCardPrivate`, `chatInput`, `tooltip`,
`drawer`, `drawerTab`, `drawerTabActive`, `toolbar`, `sceneButton`,
`sceneButtonActive`, `sceneTab`, `sceneTabActive`, `hotbar`, `hotbarTabs`,
`hotbarTab`, `hotbarTabActive`, `hotbarRow`, `hotbarDivider`, `hotbarSlot`,
`hotbarSlotFilled`, `ctRow`, `ctRowActive`, `modal`, `panel`, `appBar`,
`button`, `iconButton`, `sheetSection`, `attributeCard`, `sheetCorner`,
`loadingCard`, `loadingLogo`, `pauseCard`, `pauseIcon`, `sceneDecal`.

A frame can set:

| Field | Description |
| ----- | ----------- |
| `background` | Solid color |
| `texture` | `{ "src", "scale" }`: a repeating tile; `scale` 2 draws it at half its pixel size |
| `art` | `{ "src" }`: replaces the element's content with this image, centered and scaled to fit (logos, icons) |
| `border`, `borderWidth`, `radius`, `shadow` | Border color and width, corner radius, drop shadow color |
| `size`, `iconSize`, `gap`, `padding` | Control or art box size, icon size, child gap, `[top, right, bottom, left]` inset (px) |
| `textColor`, `fontWeight`, `uppercase` | Text color, weight, forced case |
| `hidden` | Hide the element (e.g. `"sheetCorner": { "hidden": true }`) |
| `hover` | A frame layered on while the pointer is over it |
| `scheme`, `tokens`, `darkShades`, `grayShades` | Recolor everything inside: a light parchment area in a dark skin sets `"scheme": "light"` plus tokens and shade ramps |

**Tags.** Every tag gets `base` plus the `default` variant. `match` assigns
variants by tag text (lowercase; `*` at either end matches a prefix or
suffix). A variant the ruleset sends on the tag wins over matching, and an
inline color wins over everything.

```json
"tags": {
  "base": { "radius": 2, "textColor": "#ffffff", "uppercase": true },
  "variants": { "trait": { "background": "#786452" }, "rare": { "background": "#002664" } },
  "default": "trait",
  "match": { "rare": ["rare"] }
}
```

**Macro buttons.** `style` is the base look and `layout: "stacked"` puts the
icon above a small label. `row: true` lays a message's buttons out as one row.
`kinds.effect` styles macros that apply an effect. `variants` plus `match`
style buttons by macro name (lowercase, underscores, `*` at either end; later
entries win), and `buttons` gives one macro an icon and a shorter label.
Icons are Realm icon names: Tabler (`IconHeartBroken`), game-icons
(`GiShield`), dice (`d20`) or damage types (`fire`).

```json
"macroButtons": {
  "layout": "stacked",
  "row": true,
  "variants": { "attack": { "background": "#3a2e26", "textColor": "#f4ecd8", "icon": "d20" } },
  "match": { "attack": ["roll_attack*"] },
  "buttons": { "Roll_Fire_Damage": { "icon": "fire" }, "Apply_Half_Damage": { "icon": "IconHeartMinus", "label": "Half" } }
}
```

`sheetButtons` styles buttons on your sheets. Tag a `<button>` or
`<iconbutton>` with `skin="<name>"` (lowercase letters, digits, dashes);
`base` applies to every tagged button and `variants` holds one frame per name.
Untagged buttons, and skins without that name, keep the normal look.

```html
<button label="Damage" skin="damage" onclick="rollDamage(false)"></button>
```

```json
"sheetButtons": {
  "base": { "textColor": "#ffffff", "radius": 3 },
  "variants": { "damage": { "background": "#5e0000", "hover": { "background": "#7a1010" } } }
}
```

### Variants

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

### What the compiler does

1. Reads `ruleset.config.json`.
2. Walks the config and replaces every `{ "file": "..." }` with the referenced file's contents.
3. For **tab** entries, the `file` becomes the tab's `layout`.
4. For **rollTypes** entries, the `file` becomes that roll type's `handleResult`.
5. Fills in sensible defaults for any record fields you omitted.
6. Sends the final payload to `POST /rulesets` (new) or `PATCH /rulesets/:id` (update).
7. Uploads each skin in `skins/` (see Skins).

With `--variant <id>`, step 1 also applies `variants/<id>/variant.json`, every file read goes through its overrides and patches, `__RULESET_VARIANT__` is filled in, and step 7 uploads `variants/<id>/skins` instead (see Variants).

---

## Advanced Ruleset Creation — Understanding Record Data

Once you've got a ruleset uploaded and working, the next step is usually seeding it with **records** — abilities, items, spells, NPCs, etc. Rulesets define the _schema and behavior_, but the actual records live in the Realm VTT database and are created in-app (or via the API / importers).

It's worth knowing how a record is structured, because your HTML tabs and rollhandlers read and write these exact fields. Every field you bind to in HTML (`field="data.level"`, `field="data.cost"`, etc.) maps directly to a property on the record document.

### Anatomy of a record

Here's a real **Fighter class** record from the 5e 2024 SRD. It's a good teaching example because it shows almost everything you'll run into: top-level system fields, module/sharing metadata, level-scaled data fields, and a nested list of embedded sub-records (the class features), some of which contain their own embedded modifiers.

```json
{
  "_id": { "$oid": "68b9bd7e228b6eaed795566a" },
  "name": "Fighter",
  "recordType": "class",
  "identified": true,
  "category": "5e 2024 SRD - Player Options",
  "portrait": "",
  "unidentifiedName": "Fighter",
  "campaignId": "68b9bc877445e7697b4587fe",
  "moduleId": "67265bb594d54a09a613feea",
  "sourceId": "6807962ffb2d40bfc9ea9094",
  "shared": true,
  "locked": true,
  "createdAt": 1757003134406,
  "data": {
    "primaryAbility": "Strength or Dexterity",
    "hitDie": "d10",
    "saveProficiencies": ["strength", "constitution"],
    "skillProficiencies": "Choose 2: Acrobatics, Animal Handling, Athletics, History, Insight, Intimidation, Persuasion, Perception, or Survival",
    "toolProficiencies": "",
    "weaponProficiencies": "Simple and Martial weapons",
    "armorTraining": "Light, Medium, and Heavy armor and Shields",
    "startingEquipment": "Choose A, B, or C: (A) Chain Mail, Greatsword, Flail, 8 Javelins, Dungeoneer's Pack, and 4 GP; (B) Studded Leather Armor, Scimitar, Shortsword, Longbow, 20 Arrows, Quiver, Dungeoneer's Pack, and 11 GP; or (C) 155 GP",
    "asMulticlass": null,
    "Description": "<p>As a Fighter, you gain the following class features when you reach the specified Fighter levels…</p>",
    "weaponProficienciesMulti": "Martial weapons",
    "armorTrainingMulti": "Light and Medium armor and Shields",
    "multiclassSpellcaster": "Third of Levels (round down) if Subclass",
    "multiclassSpellcasterSubclass": "Eldritch Knight",
    "casterType": "Spellcasting",
    "requiredSubclass": "Eldritch Knight",
    "spellcastingAbility": "intelligence",

    "level3spells": 3,
    "level4spells": 4,
    "level5spells": 4,
    "// …": "one entry per level up to level20spells",

    "level3spell1": 2,
    "level7spell2": 2,
    "level13spell3": 2,
    "level19spell4": 1,
    "// …": "slots-per-spell-level per class-level",

    "feature_list": [
      {
        "_id": "07cc36f5-b67c-474d-aa54-e02de54a7a1a",
        "name": "Fighting Style",
        "unidentifiedName": "Feature",
        "recordType": "records",
        "identified": true,
        "data": {
          "level": 1,
          "description": "<p>You have honed your martial prowess and gain a Fighting Style feat of your choice…</p>"
        }
      },
      {
        "_id": "0f904295-b5a5-4ffb-ba0c-4df907d44b17",
        "name": "Second Wind",
        "recordType": "records",
        "identified": true,
        "data": {
          "level": 1,
          "description": "<p>You have a limited well of physical and mental stamina…</p>",
          "ability": "{\"_id\":\"68b9bd7d228b6eaed7955645\",\"name\":\"Second Wind\"}",
          "abilityGroupName": "Second Wind",
          "maxDailyUses": 2,
          "restoreOn": "shortrestonce",
          "value": "1d10"
        }
      },
      {
        "_id": "3224bc2d-0eda-408a-852f-7224b1407559",
        "name": "Indomitable",
        "recordType": "records",
        "identified": true,
        "data": {
          "level": 9,
          "description": "<p>If you fail a saving throw, you can reroll it with a bonus equal to your Fighter level…</p>",
          "ability": "{\"_id\":\"68b9bd7d228b6eaed795561d\",\"name\":\"Indomitable\"}",
          "abilityGroupName": "Indomitable",
          "maxDailyUses": 1,
          "restoreOn": "longrest",
          "modifiers": [
            {
              "_id": "c5488de6-e83c-445d-bca8-2485aa6500d7",
              "name": "New Modifier",
              "recordType": "records",
              "identified": true,
              "data": {
                "type": "saveBonus",
                "valueType": "string",
                "value": "Fighter Level"
              }
            }
          ]
        }
      },
      {
        "_id": "d94126d9-5910-47a6-8ed6-8aa45e3b3076",
        "name": "Tactical Master",
        "recordType": "records",
        "identified": true,
        "data": {
          "level": 9,
          "description": "<p>When you attack with a weapon whose mastery property you can use…</p>",
          "modifiers": [
            {
              "_id": "d07f2dd1-…",
              "data": {
                "type": "weaponMastery",
                "valueType": "string",
                "value": "Push"
              }
            },
            {
              "_id": "cbb1636f-…",
              "data": {
                "type": "weaponMastery",
                "valueType": "string",
                "value": "Sap"
              }
            },
            {
              "_id": "484b4745-…",
              "data": {
                "type": "weaponMastery",
                "valueType": "string",
                "value": "Slow"
              }
            }
          ]
        }
      }
    ]
  }
}
```

> The real record contains **~20 features** in `feature_list` and spell tables for every class level — the snippet above is trimmed for readability. `// …` comments mark where entries were omitted (they are not valid JSON — just annotations for this doc).

### Top-level fields

These are system fields that every record has, regardless of `recordType`:

| Field              | Description                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `_id`              | MongoDB ObjectId — unique per record                                                                                     |
| `name`             | The display name                                                                                                         |
| `recordType`       | Which record type this is (matches a `type` in `ruleset.config.json` — e.g. `class`, `abilities`, `items`, `characters`) |
| `campaignId`       | The campaign (or compendium) this record belongs to                                                                      |
| `identified`       | If `false`, players see `unidentifiedName` instead of `name`                                                             |
| `unidentifiedName` | Alternate name shown when not identified                                                                                 |
| `category`         | Optional grouping label (e.g. the source book — "5e 2024 SRD - Player Options")                                          |
| `portrait`         | Image path shown on the record sheet and token                                                                           |
| `locked`           | When `true`, the record is read-only in the UI                                                                           |
| `shared`           | When `true`, the record is shared out of a module/compendium                                                             |
| `moduleId`         | The module this record belongs to (when shared from a module)                                                            |
| `sourceId`         | The original record this one was copied from (when imported/cloned)                                                      |
| `createdAt`        | Unix millisecond timestamp                                                                                               |
| `fields`           | Optional per-field UI overrides — see below                                                                              |
| `data`             | **Everything else** — the ruleset-defined schema                                                                         |

### `fields` — UI overrides (optional)

The Fighter record above doesn't use a `fields` object, because every field in the class sheet applies. But many records do, and it's worth knowing what it's for. `fields` lets you control UI state per field without touching the underlying value — most commonly hiding fields that don't apply to a particular record:

```json
"fields": {
  "archetype": { "hidden": true },
  "tradition": { "hidden": true }
}
```

The keys match the `field="..."` attributes on components in your HTML tabs. You can also drive `hidden` dynamically from within a rollhandler or onchange handler via `api.setValues({ "fields.archetype.hidden": false })`.

### `data` — the ruleset-defined schema

Everything inside `data` is **defined by your ruleset's HTML tabs**. If your class tab has `<numberfield field="data.level3spells">`, then the record will have a `data.level3spells` field. There is no separate schema file — the tabs _are_ the schema.

Looking at the Fighter example, the fields inside `data` fall into a few broad categories:

- **Simple strings and dropdowns** — `primaryAbility`, `hitDie`, `casterType`, `spellcastingAbility`, `requiredSubclass`. Bound to `<stringfield>` / `<dropdown>`.
- **Arrays of strings** — `saveProficiencies: ["strength", "constitution"]`. Bound to a multiselect dropdown.
- **Rich-text HTML** — `Description`. Bound to `<richtextfield>`. Capitalized here purely because that's what the ruleset author named the field.
- **Level-scaled fields** — `level3spells`, `level4spells`, …, `level20spells`, plus a per-spell-level matrix (`level3spell1`, `level7spell2`, `level13spell3`, `level19spell4`). This is a common ruleset-author pattern: rather than store a single "progression table", each cell of the class table is its own field. The HTML tab binds each cell to a numberfield, and the rollhandler looks up `data[\`level${n}spells\`]` at runtime.
- **Embedded list fields** — `feature_list` is a list of sub-records. This is how in-record lists (driven by list records like the `ability_list` / `feature_list` in your `ruleset.config.json`) serialize to the database.

None of these fields are magic — they exist because the ruleset's HTML and rollhandlers reference them. If you add a new field to your HTML it will appear on new records. If you rename one, existing records will still have the old key in `data` until they're migrated.

### Embedded records inside list fields

When a record contains a list — like the Fighter's `feature_list` — each entry is itself a miniature record with the usual envelope: `_id`, `name`, `recordType`, `identified`, and its own `data` object. The `data` inside each feature is schema-driven by the corresponding list tab's HTML.

These nested records can themselves contain list fields. In the snippet above, the **Indomitable** and **Tactical Master** features each carry a `modifiers` array — another embedded list, where each entry has its own `_id` and `data.type` / `data.value` — so rollhandlers can walk through features, pull out modifiers, and apply them (e.g. adding `"Fighter Level"` as a `saveBonus`).

The nesting depth is essentially unlimited — a feature can contain modifiers, a modifier can contain choice sets, etc. The rule is always the same: every embedded record has the same top-level envelope shape, and its `data` is defined by whatever HTML tab renders it.

### Dropdowns with queries — JSON-stringified record references

When a dropdown is configured to pull its options from a **record query** (e.g. "pick an ability", "pick an effect to apply on save-fail"), Realm VTT stores the selected value(s) as **JSON strings** containing just the `_id` and `name` of the referenced record — not as plain objects.

**Single-select** — the field is a string holding one stringified object:

```json
"ability": "{\"_id\":\"68b9bd7d228b6eaed7955645\",\"name\":\"Second Wind\"}"
```

**Multi-select** — the field is an array of strings, each one a stringified object:

```json
"effects": [
  "{\"_id\":\"698d3eae4e9a13342d1497ac\",\"name\":\"Prone\"}",
  "{\"_id\":\"698d3eae4e9a13342d1497ad\",\"name\":\"Restrained\"}"
]
```

The stored payload intentionally only carries `_id` and `name` — it's a pointer, not a cached copy. To get the full record, look it up by `_id`:

```js
const raw = api.getValue("data.ability"); // '{"_id":"…","name":"Second Wind"}'
const { _id, name } = JSON.parse(raw);
api.getRecord("abilities", _id, (rec) => {
  // rec is the full, fresh record
});
```

To write one of these fields programmatically, you **must** stringify the object yourself — the UI and rollhandlers expect a string, not an object:

```js
api.setValues({
  "data.ability": JSON.stringify({ _id: record._id, name: record.name }),
});
```

The same applies to the multi-select case (`data.effects`, etc.) — each entry in the array has to be pre-stringified. This trips up almost everyone the first time: if you store the raw object, the dropdown will render blank because it's looking for a JSON string to parse.

### Paths and nested data

When reading or writing via the API (`api.getValue`, `api.setValues`, `api.addValue`, etc.), paths use **dot notation** all the way down — including into arrays and nested records:

```js
api.getValue("data.hitDie"); // "d10"
api.getValue("data.saveProficiencies.0"); // "strength"
api.getValue("data.feature_list.0.data.level"); // 1
api.getValue("data.feature_list.2.data.modifiers.0.data.value"); // "Fighter Level"
api.setValues({ "data.level3spells": 3 });
```

> **Note**: bracket notation (`data.saveProficiencies[0]`) is **not** supported. Always use dot notation for array indices — this applies equally to `api.setValues`, `api.setValuesOnRecord`, and all path-based APIs.

### Key takeaways

- The ruleset defines **structure and behavior**; records are **data**.
- Top-level fields (`_id`, `name`, `recordType`, `campaignId`, `identified`, `portrait`, `locked`, `shared`, `moduleId`, `sourceId`, `data`) are the same on every record.
- Everything record-specific lives under `data` and is shaped by your HTML tabs.
- List fields (like `feature_list`) store arrays of **nested records**, each with their own envelope and `data`. Nesting can go many levels deep.
- `fields` is optional and is for UI overrides only — it does not change the underlying values.
- Use dot notation (including for array indices) when addressing any path.

Understanding this structure is what lets you write rollhandlers, build importers, and work with the Realm VTT API directly.

---

## Advanced — Using the Record API Directly

Once you understand the record shape, you can go a step further and read, create, or update records via the Realm VTT HTTP API directly. This is how bulk importers, external tooling, and integrations work — anything from scraping a source book into records to syncing an external database into a campaign.

> **Full reference**: the Realm VTT API is documented as a Swagger/OpenAPI spec at **[utilities.realmvtt.com/api-docs](https://utilities.realmvtt.com/api-docs)**. Every endpoint, query parameter, and response shape lives there. The examples below show the common patterns.

### Auth — get a bearer token

All endpoints require a JWT bearer token. You get one by posting to `/authentication`:

```js
const res = await fetch("https://utilities.realmvtt.com/authentication", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    strategy: "local",
    email: "you@example.com",
    password: "your-password",
  }),
});
const { accessToken } = await res.json();
```

Every subsequent request sends `Authorization: Bearer <accessToken>` alongside `Content-Type: application/json`.

```js
const headers = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${accessToken}`,
};
```

### Resolve a `campaignId`

Almost every record is scoped to a campaign, so you'll need a `campaignId`. If you have the campaign's **invite code** (the short code shared with players), you can resolve it:

```js
const url = `https://utilities.realmvtt.com/campaigns?inviteCode=${encodeURIComponent(inviteCode)}`;
const res = await fetch(url, { headers });
const { data } = await res.json();
const campaignId = data[0]?._id;
```

You can also fetch the list of campaigns you own/belong to by calling `/campaigns` without a query and picking the right one.

### The three record endpoints

Most record types live under a single generic endpoint:

| Record type                                             | Endpoint   |
| ------------------------------------------------------- | ---------- |
| Anything generic (abilities, items, spells, classes, …) | `/records` |
| NPCs                                                    | `/npcs`    |
| Tables                                                  | `/tables`  |

For the generic endpoint, you pass `recordType` as a query param (for reads) or in the body (for writes). `/npcs` and `/tables` take the payload directly — they don't want `recordType` in the body.

### Find a record by name

```js
const params = new URLSearchParams({
  recordType: "abilities",
  campaignId,
  name: "Trampling Charge",
});
const res = await fetch(`https://utilities.realmvtt.com/records?${params}`, {
  headers,
});
const { data } = await res.json();
const record = data[0] ?? null;
```

For NPCs, drop `recordType` and hit `/npcs` instead:

```js
const params = new URLSearchParams({ campaignId, name: "Orc Warlord" });
const res = await fetch(`https://utilities.realmvtt.com/npcs?${params}`, {
  headers,
});
```

Free-text search across a record type uses `$search`:

```js
const params = new URLSearchParams({
  recordType: "items",
  campaignId,
  $search: "longsword",
});
const res = await fetch(`https://utilities.realmvtt.com/records?${params}`, {
  headers,
});
```

### Fetch a record by ID

```js
const res = await fetch(`https://utilities.realmvtt.com/records/${recordId}`, {
  headers,
});
const record = await res.json();
```

### Create a record

`POST /records` with the full record envelope in the body. At minimum you need `name`, `recordType`, `campaignId`, and a `data` object shaped to your ruleset's schema:

```js
const payload = {
  name: "Trampling Charge",
  recordType: "abilities",
  campaignId,
  identified: true,
  category: "Level Up - Adventurer's Guide",
  portrait: "/icons/fantasy/environment/people/charge.webp",
  data: {
    level: 1,
    type: "Culture Ability",
    actionType: "Other",
    isSave: true,
    savingThrows: ["dexterity"],
    damageTypes: ["bludgeoning"],
    cost: 1,
    description: "<p>Caravanners have learned to bowl down obstacles…</p>",
  },
};

const res = await fetch("https://utilities.realmvtt.com/records", {
  method: "POST",
  headers,
  body: JSON.stringify(payload),
});
const created = await res.json();
```

For NPCs and tables, hit the dedicated endpoint and omit `recordType` from the body:

```js
await fetch("https://utilities.realmvtt.com/npcs", {
  method: "POST",
  headers,
  body: JSON.stringify({
    name: "Orc Warlord",
    campaignId,
    data: {
      /* … */
    },
  }),
});
```

### Update a record

`PATCH /records/:id` with a partial body — only the fields you want to change:

```js
await fetch(`https://utilities.realmvtt.com/records/${recordId}`, {
  method: "PATCH",
  headers,
  body: JSON.stringify({
    "data.cost": 2,
    "data.damageTypes": ["bludgeoning", "force"],
  }),
});
```

Dot-notation paths work in PATCH bodies the same way they do in the in-app API — you can target deeply nested fields (including array indices) without sending the whole record back.

### Typical import pattern — upsert by name

Most importers follow this shape: for each source entry, **look up by name**, then either PATCH the existing record or POST a new one.

```js
async function upsertRecord(recordType, payload) {
  const params = new URLSearchParams({
    recordType,
    campaignId: payload.campaignId,
    name: payload.name,
  });
  const found = await fetch(
    `https://utilities.realmvtt.com/records?${params}`,
    { headers },
  ).then((r) => r.json());

  if (found.data?.length) {
    const id = found.data[0]._id;
    return fetch(`https://utilities.realmvtt.com/records/${id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify(payload),
    }).then((r) => r.json());
  }

  return fetch("https://utilities.realmvtt.com/records", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  }).then((r) => r.json());
}
```

This is idempotent — re-running the importer updates existing records in place rather than duplicating them.

### Other endpoints worth knowing

These all live under the same base URL and use the same bearer auth. See the Swagger docs for full shapes.

| Endpoint                               | Purpose                                                                                |
| -------------------------------------- | -------------------------------------------------------------------------------------- |
| `GET/POST/PATCH /effects`              | Status effects (e.g. Prone, Stunned) referenced from records                           |
| `GET/POST/PATCH /journals`             | Journal books                                                                          |
| `GET/POST/PATCH/DELETE /journal-pages` | Individual journal pages (`?journalId=…&$sort[pageNumber]=1&$limit=500`)               |
| `POST /upload`                         | `multipart/form-data` upload — returns a relative path usable as `portrait` or in HTML |
| `GET/POST /images`                     | Image library (`?campaignId=…&$search=…` or `&$urlSearch=…`)                           |
| `GET /realmvtt-icons`                  | Built-in icon list                                                                     |

### Query operators

Realm VTT's API supports a rich query string syntax (inherited from Feathers/MongoDB):

- `$search=foo` — free-text search
- `$sort[field]=1` / `$sort[field]=-1` — sort ascending/descending
- `$limit=100` / `$skip=200` — pagination
- `$in`, `$nin`, `$gt`, `$gte`, `$lt`, `$lte`, `$ne` — comparison operators (e.g. `data.level[$gte]=5`)

Combine these with `recordType` and `campaignId` to slice up records however you like. The full grammar is in the Swagger docs.

### Rate limits and etiquette

- Run imports **serially** or with low concurrency — these endpoints back onto a real database, and hammering them in parallel will get throttled.
- Cache `campaignId` resolution and the bearer token between requests.
- When doing bulk upserts, batch read queries by fetching many records in one call (using `$in` on `_id` or `name`) rather than one request per entry.

That's the whole toolkit: ruleset-compiler to define the schema, the record API to populate it. Between the two you can build complete campaigns, importers, and external tooling on top of Realm VTT.
