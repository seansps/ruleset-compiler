import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { applyVariant, createSourceReader, loadVariant } from "./variants.js";

/**
 * Checks if a value is a file reference object: { "file": "path/to/file" }
 */
function isFileRef(value) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof value.file === "string" &&
    Object.keys(value).length === 1
  );
}

/**
 * Recursively walk an object and resolve all { file: "..." } references
 * to file contents. Returns a new object with resolved values.
 */
async function resolveFileRefs(obj, read, verbose = false) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== "object") return obj;

  if (Array.isArray(obj)) {
    return Promise.all(obj.map((item) => resolveFileRefs(item, read, verbose)));
  }

  if (isFileRef(obj)) {
    if (verbose) console.log(`  Reading file: ${obj.file}`);
    return read(obj.file);
  }

  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    result[key] = await resolveFileRefs(value, read, verbose);
  }
  return result;
}

/**
 * Default fields for list-type records.
 */
const LIST_DEFAULTS = {
  showAddButton: false,
  showDeleteButton: false,
  addButtonText: "",
  allowedListTypes: [],
  newItemName: "",
  newItemUnidentifiedName: "",
  stackDuplicates: false,
  disableDrop: false,
  countFieldName: "",
  emptyListText: "",
  singleRow: false,
  maxLength: 0,
  filterCriteria: [],
  orderCriteria: [],
  minX: 500,
  minY: 60,
  hideFromCompendium: true,
  icon: "",
  filters: {},
};

/**
 * Default fields for reusable embedded panel records.
 */
const PANEL_DEFAULTS = {
  minX: 500,
  minY: 60,
  hideFromCompendium: true,
  icon: "",
  filters: {},
};

/**
 * Default fields for non-list records.
 */
const RECORD_DEFAULTS = {
  minX: 500,
  minY: 400,
  hideFromCompendium: false,
  icon: "",
  filters: {},
};

/**
 * Fill in default fields for a record definition.
 */
function fillRecordDefaults(record) {
  const defaults = record.isList
    ? LIST_DEFAULTS
    : record.isPanel
      ? PANEL_DEFAULTS
      : RECORD_DEFAULTS;
  for (const [key, value] of Object.entries(defaults)) {
    if (record[key] === undefined) {
      record[key] = value;
    }
  }
}

/**
 * Compile a ruleset directory into the API payload.
 *
 * With `variant`, compiles variants/<variant>/variant.json on top of the base
 * config (see src/variants.js): same source files, different name, settings,
 * file overrides and text patches.
 */
export async function compile(directory, { verbose = false, variant } = {}) {
  const dir = resolve(directory);
  const configPath = join(dir, "ruleset.config.json");

  if (verbose) console.log(`Reading config: ${configPath}`);
  let configRaw = await readFile(configPath, "utf-8");

  // Value of __RULESET_VARIANT__ in every file read: the variant's id, else
  // the base config's own variantId, else "".
  let variantDef = null;
  let source = null;
  if (variant) {
    if (verbose) console.log(`Applying variant: ${variant}`);
    variantDef = await loadVariant(dir, variant);
    source = createSourceReader(dir, { variant: variantDef, variantValue: variantDef.id });
    configRaw = source.patchConfig(configRaw);
  }
  let config = JSON.parse(configRaw);
  if (variantDef) {
    config = applyVariant(config, variantDef);
  } else {
    source = createSourceReader(dir, { variantValue: config.variantId ?? "" });
  }
  const read = source.read;

  // Build records array
  if (verbose) console.log(`Compiling ${config.records.length} record types...`);
  const records = [];
  for (const rec of config.records) {
    const compiled = { ...rec };

    // Resolve tab HTML files
    compiled.tabs = await Promise.all(
      rec.tabs.map(async (tab) => {
        const layout = tab.file
          ? await (async () => {
              if (verbose) console.log(`  Reading tab: ${tab.file}`);
              return read(tab.file);
            })()
          : tab.layout || "";
        const result = { name: tab.name, layout };
        // Preserve any other tab properties except 'file'
        for (const [key, value] of Object.entries(tab)) {
          if (key !== "name" && key !== "file" && key !== "layout") {
            result[key] = value;
          }
        }
        return result;
      })
    );

    // Resolve jsonImport file references (script/postScript can use { file: "..." })
    if (compiled.jsonImport) {
      compiled.jsonImport = await resolveFileRefs(compiled.jsonImport, read, verbose);
    }

    // Resolve pdfExport file references (script can use { file: "..." })
    if (compiled.pdfExport) {
      compiled.pdfExport = await resolveFileRefs(compiled.pdfExport, read, verbose);
    }

    // Resolve wizard step HTML files (file → layout, mirroring tabs).
    // Accepts `"file": "x.html"` on the step or `"layout": { "file": "x.html" }`.
    if (compiled.wizard && Array.isArray(compiled.wizard.steps)) {
      compiled.wizard = {
        ...compiled.wizard,
        steps: await Promise.all(
          compiled.wizard.steps.map(async (step) => {
            const stepFile =
              step.file ||
              (step.layout && typeof step.layout === "object" && typeof step.layout.file === "string"
                ? step.layout.file
                : null);
            let layout;
            if (stepFile) {
              if (verbose) console.log(`  Reading wizard step: ${stepFile}`);
              layout = await read(stepFile);
            } else {
              layout = typeof step.layout === "string" ? step.layout : "";
            }
            const result = { name: step.name, layout };
            for (const [key, value] of Object.entries(step)) {
              if (key !== "name" && key !== "file" && key !== "layout") {
                result[key] = value;
              }
            }
            return result;
          })
        ),
      };
    }

    fillRecordDefaults(compiled);
    records.push(compiled);
  }

  // Build settings — resolve all file references
  if (verbose) console.log("Resolving settings file references...");
  let settings = config.settings ? await resolveFileRefs(config.settings, read, verbose) : {};

  // For rollTypes, transform file → handleResult
  if (settings.rollTypes && Array.isArray(settings.rollTypes)) {
    settings.rollTypes = await Promise.all(
      settings.rollTypes.map(async (rt) => {
        const handleResult = rt.file
          ? await (async () => {
              if (verbose) console.log(`  Reading rollType: ${rt.file}`);
              return read(rt.file);
            })()
          : rt.handleResult || "";
        return { name: rt.name, handleResult };
      })
    );
  }

  // For otherSettings.campaignPanel, transform file → layout (mirroring tabs).
  // A bare { file } inside it was already inlined by resolveFileRefs when the
  // ref was the whole `layout` value; this handles the tab-style shorthand
  // where `file` sits next to name/gmOnly/width/height.
  if (settings.otherSettings?.campaignPanel?.file) {
    const { file, ...rest } = settings.otherSettings.campaignPanel;
    if (verbose) console.log(`  Reading campaign panel: ${file}`);
    settings.otherSettings.campaignPanel = {
      ...rest,
      layout: await read(file),
    };
  }

  // A file override or patch the build never read is stale (renamed or
  // removed base file): fail rather than ship the variant without it.
  source.assertAllUsed();

  // Build final payload
  const payload = {
    name: config.name,
    description: config.description || "",
    records,
    settings,
  };

  if (config.version !== undefined) payload.version = config.version;
  // Only ever publish from a config: the backend rejects setting a published
  // ruleset back to unpublished, and an unpublished one stays so without it
  if (config.published === true) payload.published = true;

  // Cross-ruleset import compatibility. Referenced by rulesetId (stable across
  // dev/prod for official rulesets), so this passes through verbatim with no
  // API lookup — keeping compile() pure. See the backend rulesetCompatibilitySchema.
  if (config.compatibility !== undefined) payload.compatibility = config.compatibility;

  if (verbose) {
    console.log(`Compiled: ${payload.name}`);
    console.log(`  Records: ${records.length}`);
    console.log(`  Roll types: ${settings.rollTypes?.length || 0}`);
    const importerCount = records.filter((r) => r.jsonImport).length;
    if (importerCount > 0) console.log(`  Records with jsonImport: ${importerCount}`);
  }

  return payload;
}
