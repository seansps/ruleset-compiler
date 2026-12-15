// `modules push <dist>`: upload a module build (templates, folders, manifest)
// to an existing module through the bulk upload endpoints:
//
//   PUT  /vtt-modules/:id/bulk/manifest
//   PUT  /vtt-modules/:id/bulk/folders?buildId=
//   POST /vtt-modules/:id/bulk/records?type=&buildId=   (NDJSON, batched)
//   POST /vtt-modules/:id/bulk/finalize?buildId=
//
// Records upsert by `_id`; unchanged ones are not rewritten. Finalize deletes
// the module's templates and folders this build didn't send, so it only runs
// when every record was accepted (or with --allow-errors).

import { readdir, readFile, writeFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { createAuthenticatedClient } from "./auth.js";

/** Server limits: 5000 records and 64 MB per request. Stay under both. */
export const MAX_BATCH_RECORDS = 5000;
export const MAX_BATCH_BYTES = 32 * 1024 * 1024;

/** Files named after these collections hold that collection; other files hold ruleset records. */
const COLLECTION_TYPES = new Set(["npcs", "effects", "journals", "tables"]);

const HEX_ID = /^[0-9a-f]{24}$/;

const exists = async (path) => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * Read a module build directory:
 *   manifest.json (optional), folders.json (optional),
 *   *.ndjson and records/*.ndjson (one record per line).
 * Returns the manifest, folders and NDJSON lines grouped by upload type.
 */
export async function collectBuild(dir) {
  const manifestPath = join(dir, "manifest.json");
  const foldersPath = join(dir, "folders.json");
  const manifest = (await exists(manifestPath)) ? JSON.parse(await readFile(manifestPath, "utf-8")) : null;
  const folders = (await exists(foldersPath)) ? JSON.parse(await readFile(foldersPath, "utf-8")) : null;

  const files = [];
  for (const sub of [dir, join(dir, "records")]) {
    if (!(await exists(sub))) continue;
    for (const name of (await readdir(sub)).sort()) {
      if (name.endsWith(".ndjson")) files.push(join(sub, name));
    }
  }
  if (!files.length) throw new Error(`No .ndjson files in ${dir} or ${join(dir, "records")}`);

  const byType = new Map();
  const problems = [];
  for (const file of files) {
    const fileType = basename(file, ".ndjson");
    const lines = (await readFile(file, "utf-8")).split(/\r?\n/);
    lines.forEach((line, index) => {
      if (!line.trim()) return;
      const where = `${basename(file)}:${index + 1}`;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        problems.push(`${where}: not valid JSON`);
        return;
      }
      if (typeof record._id !== "string" || !HEX_ID.test(record._id)) {
        problems.push(`${where}: _id must be a 24-character lowercase hex id`);
      }
      // A ruleset-record file may mix types; each line uploads under its own recordType.
      const type = COLLECTION_TYPES.has(fileType) ? fileType : record.recordType || fileType;
      if (!byType.has(type)) byType.set(type, []);
      byType.get(type).push(line);
    });
  }
  return { manifest, folders, byType, problems };
}

/** Split NDJSON lines into batches under the record and byte limits. */
export function batchLines(lines, maxRecords = MAX_BATCH_RECORDS, maxBytes = MAX_BATCH_BYTES) {
  const batches = [];
  let current = [];
  let bytes = 0;
  for (const line of lines) {
    const size = Buffer.byteLength(line) + 1;
    if (current.length && (current.length >= maxRecords || bytes + size > maxBytes)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(line);
    bytes += size;
  }
  if (current.length) batches.push(current);
  return batches;
}

const defaultBuildId = () => `cli-${new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14)}`;

export async function runModulesPush(dir, opts) {
  if (!opts.module) throw new Error("Provide the module to upload to with --module <id>.");
  const buildId = opts.buildId || defaultBuildId();
  const { manifest, folders, byType, problems } = await collectBuild(dir);

  const counts = [...byType.entries()].map(([type, lines]) => `${type}: ${lines.length}`).join(", ");
  console.error(`Build ${buildId}: ${counts}`);
  if (folders) console.error(`Folders: ${Array.isArray(folders) ? folders.length : (folders.folders || []).length}`);
  if (manifest) console.error(`Manifest: selectiveImport=${manifest.selectiveImport ?? true}`);
  if (problems.length) {
    console.error(`\n${problems.length} problem(s) found before upload:`);
    for (const problem of problems.slice(0, 20)) console.error(`  ${problem}`);
    if (problems.length > 20) console.error(`  ...and ${problems.length - 20} more`);
    if (!opts.allowErrors) throw new Error("Fix these first (or pass --allow-errors to upload the rest without finalizing).");
  }

  if (opts.dryRun) {
    for (const [type, lines] of byType) {
      console.error(`[dry-run] ${type}: ${lines.length} records in ${batchLines(lines).length} request(s)`);
    }
    console.error("[dry-run] Nothing uploaded.");
    return;
  }

  const client = await createAuthenticatedClient(opts);
  const moduleId = opts.module;

  if (manifest) {
    const result = await client.putModuleManifest(moduleId, manifest);
    console.error(`Manifest saved (${result.sources} sources).`);
  }
  if (folders) {
    const result = await client.putModuleFolders(moduleId, buildId, folders);
    console.error(`Folders: ${result.written} written, ${result.errors.length} error(s).`);
    for (const error of result.errors.slice(0, 20)) console.error(`  folder ${error._id ?? `#${error.index}`}: ${error.error}`);
    if (result.errors.length) problems.push(...result.errors.map((e) => `folder ${e._id ?? e.index}: ${e.error}`));
  }

  const allErrors = [];
  for (const [type, lines] of byType) {
    const totals = { inserted: 0, updated: 0, unchanged: 0, errors: 0 };
    for (const batch of batchLines(lines)) {
      const result = await client.postModuleRecords(moduleId, type, buildId, batch.join("\n"));
      totals.inserted += result.inserted;
      totals.updated += result.updated;
      totals.unchanged += result.unchanged;
      totals.errors += result.errors.length;
      allErrors.push(...result.errors.map((error) => ({ type, ...error })));
    }
    console.error(
      `${type}: ${totals.inserted} new, ${totals.updated} updated, ${totals.unchanged} unchanged, ${totals.errors} error(s)`
    );
  }

  if (allErrors.length) {
    for (const error of allErrors.slice(0, 20)) {
      console.error(`  ${error.type} ${error._id ?? `line ${error.line}`}: ${error.error}`);
    }
    if (opts.errors) {
      await writeFile(opts.errors, JSON.stringify(allErrors, null, 2), "utf-8");
      console.error(`All ${allErrors.length} errors written to ${opts.errors}`);
    }
  }

  // Finalize deletes whatever this build didn't send; a rejected record would
  // be deleted with it. Only finalize a clean build unless told otherwise.
  if ((allErrors.length || problems.length) && !opts.allowErrors) {
    console.error(`\nNot finalized: fix the errors and push again (build ${buildId} is safe to resend).`);
    process.exitCode = 1;
    return;
  }
  if (opts.finalize === false) {
    console.error(`Not finalized (--no-finalize). Finalize later with build id ${buildId}.`);
    return;
  }
  const done = await client.finalizeModuleBuild(moduleId, buildId);
  const removed = Object.entries(done.removed || {})
    .map(([collection, n]) => `${n} ${collection}`)
    .join(", ");
  console.error(
    `Finalized: version ${done.version}${done.changed ? "" : " (no changes)"}` +
      `${removed ? `, removed ${removed}` : ""}${done.removedFolders ? `, ${done.removedFolders} folder(s)` : ""}.`
  );
}
