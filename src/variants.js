// Ruleset variants: a second ruleset built from the same source files.
//
//   variants/<id>/variant.json     what differs from the base config
//   variants/<id>/skins/<slug>/    skins uploaded with the variant (the base
//                                  skins/ folder is not)
//
// `ruleset-compiler rulesets <dir> --variant <id>` compiles the base
// ruleset.config.json with the variant applied. The variant deploys to its own
// ruleset ID, so it gets its own campaigns, modules and skin picks.
//
// variant.json (every key optional; paths are relative to the ruleset root,
// like the base config's):
//   name, description, version, published, compatibility   replace the base value
//   settings              deep-merged into the base settings: objects merge,
//                         arrays and scalars replace, a { "file" } ref replaces
//   omitCampaignSettings  keys of base campaign settings to drop
//   addCampaignSettings   campaign settings to add; one with an existing key
//                         replaces it in place
//   files                 { "<base path>": "<replacement path>" }: read the
//                         replacement wherever the base config reads that file
//   patches               [{ file, find, replace, count? }]: exact text
//                         replacement in a file as it is read; it must match
//                         `count` times (default 1) or the build fails.
//                         "ruleset.config.json" itself can be patched too
//                         (before it is parsed), for lists inside arrays
//                         that a settings merge would replace whole
//
// Every file the compiler reads has __RULESET_VARIANT__ replaced with the
// variant id (base build: the config's "variantId", else ""), so shared
// scripts can branch the way a build-time constant would.
import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";

export const VARIANT_TOKEN = "__RULESET_VARIANT__";
export const CONFIG_FILE = "ruleset.config.json";
export const VARIANT_ID = /^[a-z0-9-]{1,40}$/;

const VARIANT_KEYS = new Set([
  "name",
  "description",
  "version",
  "published",
  "compatibility",
  "settings",
  "omitCampaignSettings",
  "addCampaignSettings",
  "files",
  "patches",
]);

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isFileRef = (v) =>
  isPlainObject(v) && typeof v.file === "string" && Object.keys(v).length === 1;

/** Normalize a ruleset-relative path so "./a/../b.js" and "b.js" match. */
export function normalizeSourcePath(path) {
  const normalized = posix.normalize(String(path).split("\\").join("/"));
  return normalized.replace(/^(\.\/)+/, "");
}

/** Count non-overlapping occurrences of `find` in `text`. */
function countOccurrences(text, find) {
  return text.split(find).length - 1;
}

function fail(id, problems) {
  throw new Error(`Variant "${id}" is not valid:\n  ${problems.join("\n  ")}`);
}

/** Check a parsed variant.json; throws with every problem found. */
export function validateVariant(id, def) {
  const problems = [];
  if (!isPlainObject(def)) fail(id, ["variant.json must be a JSON object"]);
  for (const key of Object.keys(def)) {
    if (!VARIANT_KEYS.has(key)) problems.push(`unknown key "${key}"`);
  }
  if (def.name !== undefined && (typeof def.name !== "string" || !def.name.trim()))
    problems.push("name must be a non-empty string");
  if (def.settings !== undefined) {
    if (!isPlainObject(def.settings)) problems.push("settings must be an object");
    else if (def.settings.campaignSettings !== undefined)
      problems.push("settings.campaignSettings is not allowed; use omitCampaignSettings / addCampaignSettings");
  }
  if (def.compatibility !== undefined && !Array.isArray(def.compatibility))
    problems.push("compatibility must be an array");
  if (
    def.omitCampaignSettings !== undefined &&
    (!Array.isArray(def.omitCampaignSettings) || def.omitCampaignSettings.some((k) => typeof k !== "string"))
  )
    problems.push("omitCampaignSettings must be an array of keys");
  if (def.addCampaignSettings !== undefined) {
    if (!Array.isArray(def.addCampaignSettings)) problems.push("addCampaignSettings must be an array");
    else
      def.addCampaignSettings.forEach((s, i) => {
        if (!isPlainObject(s) || typeof s.key !== "string" || typeof s.name !== "string")
          problems.push(`addCampaignSettings[${i}] needs a name and a key`);
      });
  }
  if (def.files !== undefined) {
    if (!isPlainObject(def.files)) problems.push("files must be an object of base path → replacement path");
    else
      for (const [from, to] of Object.entries(def.files)) {
        if (typeof to !== "string" || !to) problems.push(`files["${from}"] must be a path`);
      }
  }
  if (def.patches !== undefined) {
    if (!Array.isArray(def.patches)) problems.push("patches must be an array");
    else
      def.patches.forEach((p, i) => {
        if (!isPlainObject(p)) return problems.push(`patches[${i}] must be an object`);
        if (typeof p.file !== "string" || !p.file) problems.push(`patches[${i}].file must be a path`);
        if (typeof p.find !== "string" || !p.find) problems.push(`patches[${i}].find must be non-empty text`);
        if (typeof p.replace !== "string") problems.push(`patches[${i}].replace must be text`);
        if (p.count !== undefined && !(Number.isInteger(p.count) && p.count > 0))
          problems.push(`patches[${i}].count must be a positive integer`);
      });
  }
  if (problems.length) fail(id, problems);
}

/** Read and validate variants/<id>/variant.json. */
export async function loadVariant(rulesetDir, id) {
  if (!VARIANT_ID.test(id || "")) {
    throw new Error(`Variant id "${id}" must be 1-40 lowercase letters, digits or dashes`);
  }
  const path = join(rulesetDir, "variants", id, "variant.json");
  let def;
  try {
    def = JSON.parse(await readFile(path, "utf-8"));
  } catch (err) {
    if (err.code === "ENOENT") throw new Error(`No variant "${id}": ${path} does not exist`);
    throw new Error(`variants/${id}/variant.json is not valid JSON (${err.message})`);
  }
  validateVariant(id, def);
  return { id, ...def };
}

/** Deep merge: objects merge, arrays / scalars / file refs replace. */
export function mergeSettings(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override) || isFileRef(base) || isFileRef(override)) {
    return override;
  }
  const result = { ...base };
  for (const [key, value] of Object.entries(override)) {
    result[key] = key in base ? mergeSettings(base[key], value) : value;
  }
  return result;
}

/** The base config with a loaded variant applied. Does not touch `config`. */
export function applyVariant(config, variant) {
  const out = { ...config };
  for (const key of ["name", "description", "version", "published", "compatibility"]) {
    if (variant[key] !== undefined) out[key] = variant[key];
  }
  // A base-only key that would otherwise describe the base build.
  delete out.variantId;

  let settings = variant.settings ? mergeSettings(config.settings || {}, variant.settings) : config.settings;

  if (variant.omitCampaignSettings || variant.addCampaignSettings) {
    settings = { ...(settings || {}) };
    let list = [...(settings.campaignSettings || [])];
    const omit = variant.omitCampaignSettings || [];
    const missing = omit.filter((key) => !list.some((s) => s.key === key));
    if (missing.length) {
      fail(variant.id, [`omitCampaignSettings names keys the base does not have: ${missing.join(", ")}`]);
    }
    list = list.filter((s) => !omit.includes(s.key));
    for (const added of variant.addCampaignSettings || []) {
      const at = list.findIndex((s) => s.key === added.key);
      if (at >= 0) list[at] = added;
      else list.push(added);
    }
    settings.campaignSettings = list;
  }
  if (settings !== undefined) out.settings = settings;
  return out;
}

/**
 * The compiler's only way to read a source file. Applies the variant's file
 * overrides and patches and fills in __RULESET_VARIANT__. assertAllUsed()
 * fails the build if an override or patch never matched a file the config
 * reads (the base file was renamed or dropped).
 */
export function createSourceReader(rulesetDir, { variant = null, variantValue = "" } = {}) {
  const overrides = new Map();
  for (const [from, to] of Object.entries(variant?.files || {})) {
    overrides.set(normalizeSourcePath(from), normalizeSourcePath(to));
  }
  const patches = new Map();
  (variant?.patches || []).forEach((patch, index) => {
    const key = normalizeSourcePath(patch.file);
    if (!patches.has(key)) patches.set(key, []);
    patches.get(key).push({ ...patch, index });
  });
  const usedOverrides = new Set();
  const usedPatches = new Set();
  const cache = new Map();

  const applyPatches = (key, raw) => {
    let text = raw;
    const problems = [];
    for (const patch of patches.get(key) || []) {
      const expected = patch.count ?? 1;
      const found = countOccurrences(text, patch.find);
      if (found !== expected) {
        problems.push(
          `patches[${patch.index}] in ${patch.file}: expected ${expected} match${expected === 1 ? "" : "es"} for ${JSON.stringify(patch.find)}, found ${found}`
        );
        continue;
      }
      text = text.split(patch.find).join(patch.replace);
      usedPatches.add(patch.index);
    }
    if (problems.length) fail(variant.id, problems);
    return text;
  };
  const transform = (key, raw) => applyPatches(key, raw).split(VARIANT_TOKEN).join(variantValue);

  const read = async (path) => {
    const key = normalizeSourcePath(path);
    if (!cache.has(key)) {
      cache.set(
        key,
        (async () => {
          const actual = overrides.get(key) ?? key;
          if (overrides.has(key)) usedOverrides.add(key);
          return transform(key, await readFile(join(rulesetDir, actual), "utf-8"));
        })()
      );
    }
    return cache.get(key);
  };

  // The config text, patched, before it is parsed. No token replacement:
  // the config's own strings are not source files.
  const patchConfig = (raw) => applyPatches(CONFIG_FILE, raw);

  const assertAllUsed = () => {
    const problems = [];
    for (const key of overrides.keys()) {
      if (!usedOverrides.has(key)) problems.push(`files["${key}"]: the build never reads ${key}`);
    }
    for (const list of patches.values()) {
      for (const patch of list) {
        if (!usedPatches.has(patch.index))
          problems.push(`patches[${patch.index}]: the build never reads ${patch.file}`);
      }
    }
    if (problems.length) fail(variant.id, problems);
  };

  return { read, patchConfig, assertAllUsed };
}
