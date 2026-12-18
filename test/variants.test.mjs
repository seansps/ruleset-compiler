import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";

import { compile } from "../src/compiler.js";
import { collectSkins } from "../src/skins.js";
import { applyVariant, mergeSettings, normalizeSourcePath, validateVariant } from "../src/variants.js";

const baseConfig = {
  name: "Base Game",
  description: "Base",
  variantId: "base",
  records: [
    {
      name: "Characters",
      type: "characters",
      tabs: [
        { name: "Main", file: "characters-main.html" },
        { name: "Notes", file: "characters-notes.html" },
      ],
    },
  ],
  settings: {
    skin: "classic",
    rollTypes: [{ name: "attack", file: "rollhandlers/attack.js" }],
    otherSettings: { commonScript: { file: "rollhandlers/common.js" }, defaultDice: "d20" },
    campaignSettings: [
      { name: "Mythic", key: "mythic", values: [{ label: "Off", value: "off" }] },
      { name: "Coin Weight", key: "coinWeight", values: [{ label: "On", value: "on" }] },
    ],
  },
};

const baseFiles = {
  "characters-main.html": "<label>Ethnicity</label><label>Nationality</label>",
  "characters-notes.html": "<notes></notes>",
  "rollhandlers/attack.js": "roll();",
  "rollhandlers/common.js": 'const RULESET_VARIANT = "__RULESET_VARIANT__";',
};

async function makeDir({ config = baseConfig, files = baseFiles, variants = {} } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "ruleset-variant-test-"));
  const write = async (path, content) => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content, "utf-8");
  };
  await write("ruleset.config.json", JSON.stringify(config));
  for (const [path, content] of Object.entries(files)) await write(path, content);
  for (const [id, def] of Object.entries(variants)) {
    await write(`variants/${id}/variant.json`, typeof def === "string" ? def : JSON.stringify(def));
  }
  return { dir, write };
}

const withDir = async (opts, fn) => {
  const ctx = await makeDir(opts);
  try {
    await fn(ctx);
  } finally {
    await rm(ctx.dir, { recursive: true, force: true });
  }
};

test("base build fills __RULESET_VARIANT__ from config.variantId and never sends variantId", async () => {
  await withDir({}, async ({ dir }) => {
    const payload = await compile(dir);
    assert.equal(payload.settings.otherSettings.commonScript, 'const RULESET_VARIANT = "base";');
    assert.equal(payload.variantId, undefined);
    assert.equal(payload.name, "Base Game");
  });
});

test("base build without variantId fills the token with an empty string", async () => {
  const { variantId: _drop, ...config } = baseConfig;
  await withDir({ config }, async ({ dir }) => {
    const payload = await compile(dir);
    assert.equal(payload.settings.otherSettings.commonScript, 'const RULESET_VARIANT = "";');
  });
});

test("base build output is unaffected by the presence of a variants folder", async () => {
  await withDir({}, async ({ dir }) => {
    const before = await compile(dir);
    await withDir({ variants: { space: { name: "Space Game" } } }, async ({ dir: dir2 }) => {
      assert.deepEqual(await compile(dir2), before);
    });
  });
});

test("variant replaces name, merges settings, omits and adds campaign settings", async () => {
  const variant = {
    name: "Space Game",
    description: "Space",
    compatibility: [{ rulesetId: "67d4f9fbb98576ed3ca8f314", name: "Base Game", typeMap: {} }],
    settings: { skin: "starfield", otherSettings: { defaultDice: "d6" } },
    omitCampaignSettings: ["mythic"],
    addCampaignSettings: [
      { name: "Coin Weight (credits)", key: "coinWeight", values: [{ label: "Off", value: "off" }] },
      { name: "Grades", key: "grades", values: [{ label: "On", value: "on" }] },
    ],
  };
  await withDir({ variants: { space: variant } }, async ({ dir }) => {
    const payload = await compile(dir, { variant: "space" });
    assert.equal(payload.name, "Space Game");
    assert.equal(payload.description, "Space");
    assert.deepEqual(payload.compatibility, variant.compatibility);
    assert.equal(payload.settings.skin, "starfield");
    assert.equal(payload.settings.otherSettings.defaultDice, "d6");
    // Merged, not replaced: the base commonScript is still there.
    assert.equal(payload.settings.otherSettings.commonScript, 'const RULESET_VARIANT = "space";');
    assert.deepEqual(
      payload.settings.campaignSettings.map((s) => [s.key, s.name]),
      [
        ["coinWeight", "Coin Weight (credits)"],
        ["grades", "Grades"],
      ]
    );
    assert.equal(payload.settings.rollTypes[0].handleResult, "roll();");
  });
});

test("variant file overrides and patches apply where the base reads the file", async () => {
  const variant = {
    files: { "./characters-notes.html": "variants/space/characters-notes.html" },
    patches: [
      { file: "characters-main.html", find: "Ethnicity", replace: "Home World" },
      { file: "characters-main.html", find: "Nationality", replace: "Port of Call" },
    ],
  };
  await withDir({ variants: { space: variant } }, async ({ dir, write }) => {
    await write("variants/space/characters-notes.html", "<space-notes>__RULESET_VARIANT__</space-notes>");
    const payload = await compile(dir, { variant: "space" });
    const [main, notes] = payload.records[0].tabs;
    assert.equal(main.layout, "<label>Home World</label><label>Port of Call</label>");
    assert.equal(notes.layout, "<space-notes>space</space-notes>");
  });
});

test("variant patches apply to ruleset.config.json before it is parsed", async () => {
  const variant = {
    patches: [
      {
        file: "ruleset.config.json",
        find: '{"name":"Coin Weight","key":"coinWeight"',
        replace: '{"name":"Grades","key":"grades","values":[{"label":"On","value":"on"}]},{"name":"Coin Weight","key":"coinWeight"',
      },
    ],
  };
  await withDir({ variants: { space: variant } }, async ({ dir }) => {
    const payload = await compile(dir, { variant: "space" });
    assert.deepEqual(payload.settings.campaignSettings.map((s) => s.key), ["mythic", "grades", "coinWeight"]);
    // The base build never sees the variant's config patch.
    const base = await compile(dir);
    assert.deepEqual(base.settings.campaignSettings.map((s) => s.key), ["mythic", "coinWeight"]);
  });
  const stale = { patches: [{ file: "ruleset.config.json", find: "nope", replace: "x" }] };
  await withDir({ variants: { space: stale } }, async ({ dir }) => {
    await assert.rejects(compile(dir, { variant: "space" }), /found 0/);
  });
});

test("a patch that matches the wrong number of times fails the build", async () => {
  const variant = { patches: [{ file: "characters-main.html", find: "label", replace: "span" }] };
  await withDir({ variants: { space: variant } }, async ({ dir }) => {
    await assert.rejects(compile(dir, { variant: "space" }), /expected 1 match for "label", found 4/);
  });
  const counted = { patches: [{ file: "characters-main.html", find: "label", replace: "span", count: 4 }] };
  await withDir({ variants: { space: counted } }, async ({ dir }) => {
    const payload = await compile(dir, { variant: "space" });
    assert.equal(payload.records[0].tabs[0].layout, "<span>Ethnicity</span><span>Nationality</span>");
  });
});

test("an override or patch for a file the build never reads fails the build", async () => {
  const variant = {
    files: { "gone.html": "variants/space/gone.html" },
    patches: [{ file: "also-gone.html", find: "a", replace: "b" }],
  };
  await withDir({ variants: { space: variant } }, async ({ dir }) => {
    await assert.rejects(
      compile(dir, { variant: "space" }),
      (err) => /never reads gone\.html/.test(err.message) && /never reads also-gone\.html/.test(err.message)
    );
  });
});

test("omitting a campaign setting the base does not have fails the build", async () => {
  await withDir({ variants: { space: { omitCampaignSettings: ["nope"] } } }, async ({ dir }) => {
    await assert.rejects(compile(dir, { variant: "space" }), /does not have: nope/);
  });
});

test("missing, malformed or misspelled variants fail with a clear message", async () => {
  await withDir({ variants: { broken: "{not json", typo: { nmae: "x" } } }, async ({ dir }) => {
    await assert.rejects(compile(dir, { variant: "absent" }), /No variant "absent"/);
    await assert.rejects(compile(dir, { variant: "broken" }), /not valid JSON/);
    await assert.rejects(compile(dir, { variant: "typo" }), /unknown key "nmae"/);
    await assert.rejects(compile(dir, { variant: "../x" }), /must be 1-40 lowercase/);
  });
});

test("validateVariant rejects settings.campaignSettings and bad patches", () => {
  assert.throws(() => validateVariant("v", { settings: { campaignSettings: [] } }), /omitCampaignSettings/);
  assert.throws(() => validateVariant("v", { patches: [{ file: "a", find: "", replace: "b" }] }), /find must be/);
  assert.throws(() => validateVariant("v", { patches: [{ file: "a", find: "x", replace: "b", count: 0 }] }), /count/);
});

test("mergeSettings: objects merge, arrays and file refs replace", () => {
  assert.deepEqual(mergeSettings({ a: { b: 1, c: 2 }, l: [1, 2] }, { a: { c: 3 }, l: [9] }), {
    a: { b: 1, c: 3 },
    l: [9],
  });
  assert.deepEqual(mergeSettings({ s: { file: "a.js" } }, { s: { layout: "x" } }), { s: { layout: "x" } });
  assert.deepEqual(mergeSettings({ s: { layout: "x" } }, { s: { file: "b.js" } }), { s: { file: "b.js" } });
});

test("applyVariant does not mutate the base config", () => {
  const config = structuredClone(baseConfig);
  applyVariant(config, { id: "space", name: "Space", settings: { skin: "x" }, omitCampaignSettings: ["mythic"] });
  assert.deepEqual(config, baseConfig);
});

test("normalizeSourcePath treats equivalent paths as one", () => {
  assert.equal(normalizeSourcePath("./a/../b.js"), "b.js");
  assert.equal(normalizeSourcePath("rollhandlers\\x.js"), "rollhandlers/x.js");
});

test("collectSkins reads variants/<id>/skins for a variant, not the base skins", async () => {
  await withDir({}, async ({ dir, write }) => {
    const skin = (name) => JSON.stringify({ name, colorScheme: "dark" });
    await write("skins/classic/skin.json", skin("Classic"));
    await write("variants/space/skins/starfield/skin.json", skin("Starfield"));
    assert.deepEqual((await collectSkins(dir)).map((s) => s.slug), ["classic"]);
    assert.deepEqual((await collectSkins(dir, { variant: "space" })).map((s) => s.slug), ["starfield"]);
  });
});

test("compile never sends published: false (the backend rejects unpublishing)", async () => {
  const { compile } = await import("../src/compiler.js");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pub-"));
  const write = (published) =>
    fs.writeFileSync(path.join(dir, "ruleset.config.json"), JSON.stringify({ name: "T", published, records: [] }));
  write(false);
  assert.equal("published" in (await compile(dir)), false);
  write(true);
  assert.equal((await compile(dir)).published, true);
});
