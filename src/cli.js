#!/usr/bin/env node

import { Command } from "commander";
import { writeFile } from "node:fs/promises";
import { compile } from "./compiler.js";
import { createAuthenticatedClient } from "./auth.js";
import { promptSelect, promptConfirm } from "./prompts.js";
import { runRecords } from "./records.js";
import { runEffects } from "./effects.js";
import { runModulesPush } from "./modules.js";
import { DEPLOY_TOKEN_ENV, runTokenDeploy } from "./deploy.js";
import { checkDefaultSkin, collectSkins, uploadSkins, uploadSkinWithToken } from "./skins.js";

const program = new Command();

program
  .name("ruleset-compiler")
  .description("Realm VTT CLI — manage rulesets and records")
  .option("-e, --email <email>", "Realm VTT email")
  .option("-p, --password <password>", "Realm VTT password")
  .option("-t, --token <token>", "JWT token (bypasses login)")
  .option("--url <url>", "API base URL", "https://utilities.realmvtt.com")
  .option("-v, --verbose", "Verbose logging");

// --- rulesets subcommand ---
program
  .command("rulesets")
  .description("Compile a ruleset directory and push to Realm VTT API")
  .argument("<directory>", "Path to ruleset directory")
  .option("-i, --id <rulesetId>", "Ruleset ID to update")
  .option("--new", "Create a new ruleset")
  .option("--dry-run", "Build JSON and write to stdout (no upload)")
  .option("--output <file>", "Build JSON and write to file (no upload)")
  .option("--skip-skins", "Don't upload the skins in <directory>/skins")
  .option(
    "--variant <id>",
    "Build variants/<id>/variant.json on top of the base config (its own ruleset; uploads variants/<id>/skins)"
  )
  .option(
    "--ref <ref>",
    `Deploy ref sent with a ${DEPLOY_TOKEN_ENV} deploy (default: CI commit SHA or git HEAD)`
  )
  .action(async (directory, cmdOpts, cmd) => {
    const opts = { ...program.opts(), ...cmdOpts };
    try {
      await runRulesets(directory, opts);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      if (opts.verbose && err.stack) console.error(err.stack);
      process.exit(1);
    }
  });

// --- records subcommand ---
program
  .command("records")
  .description(
    "Import records from a CSV file (upserts by name: updates a record if one already exists in the campaign, otherwise creates it)"
  )
  .argument("<csvfile>", "Path to CSV file")
  .option("-c, --campaign <id>", "Campaign ID (or use --invite)")
  .option("-i, --invite <code>", "Campaign invite code — looked up to resolve the campaign ID")
  .option("--dry-run", "Print payloads to stdout (no upload)")
  .option("--delay <ms>", "Delay between API calls in ms", "250")
  .action(async (csvFile, cmdOpts, cmd) => {
    const opts = { ...program.opts(), ...cmdOpts };
    try {
      await runRecords(csvFile, opts);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      if (opts.verbose && err.stack) console.error(err.stack);
      process.exit(1);
    }
  })
  .addHelpText(
    "after",
    `
Examples:
  # Import by campaign ID
  $ ruleset-compiler records records.csv --campaign 65f0a1b2c3d4e5f6a7b8c9d0

  # Import by invite code (resolved to the campaign ID automatically)
  $ ruleset-compiler records records.csv --invite ABC123 --email me@example.com

  # Preview payloads without uploading
  $ ruleset-compiler records records.csv --campaign <id> --dry-run

CSV format: column 1 is recordType, column 2 is name, remaining columns
become string keys on the record's data object.`
  );

// --- effects subcommand ---
program
  .command("effects")
  .description(
    "Import effects from a CSV file (upserts by name: updates an effect if one already exists in the campaign, otherwise creates it)"
  )
  .argument("<csvfile>", "Path to CSV file")
  .option("-c, --campaign <id>", "Campaign ID (or use --invite)")
  .option("-i, --invite <code>", "Campaign invite code — looked up to resolve the campaign ID")
  .option("--dry-run", "Print payloads to stdout (no upload)")
  .option("--delay <ms>", "Delay between API calls in ms", "250")
  .action(async (csvFile, cmdOpts, cmd) => {
    const opts = { ...program.opts(), ...cmdOpts };
    try {
      await runEffects(csvFile, opts);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      if (opts.verbose && err.stack) console.error(err.stack);
      process.exit(1);
    }
  })
  .addHelpText(
    "after",
    `
Examples:
  # Import by campaign ID
  $ ruleset-compiler effects effects.csv --campaign 65f0a1b2c3d4e5f6a7b8c9d0

  # Import by invite code (resolved to the campaign ID automatically)
  $ ruleset-compiler effects effects.csv --invite ABC123 --email me@example.com

  # Preview payloads without uploading
  $ ruleset-compiler effects effects.csv --campaign <id> --dry-run

CSV format: every header is a dot-separated path into the effect object
itself — there is no recordType column and no data wrapper. One header must
be "name" (the upsert key). The "rules" array is authored as a JSON cell.
"description" and "stackable" default to "" / false when omitted on create.`
  );

// --- modules push subcommand ---
const modules = program.command("modules").description("Manage modules built outside Realm VTT");

modules
  .command("push")
  .description(
    "Upload a module build (records, folders, manifest) to an existing module. Records upsert by _id; finalize removes what the build no longer has."
  )
  .argument("<directory>", "Build directory: manifest.json, folders.json, *.ndjson and records/*.ndjson")
  .requiredOption("-m, --module <id>", "Module ID to upload to (you must own it)")
  .option("--build-id <id>", "Build id (default: cli-<timestamp>). Resend the same id to retry a failed push")
  .option("--dry-run", "Read and check the build, print what would be sent (no login, no upload)")
  .option("--no-finalize", "Upload but don't finalize (nothing is removed and the version isn't bumped)")
  .option("--allow-errors", "Finalize even if some records were rejected (rejected records are removed from the module)")
  .option("--errors <file>", "Write every rejected record to this JSON file")
  .action(async (directory, cmdOpts) => {
    const opts = { ...program.opts(), ...cmdOpts };
    try {
      await runModulesPush(directory, opts);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      if (opts.verbose && err.stack) console.error(err.stack);
      process.exit(1);
    }
  })
  .addHelpText(
    "after",
    `
Examples:
  # Check a build without uploading
  $ ruleset-compiler modules push ./dist --module 65f0a1b2c3d4e5f6a7b8c9d0 --dry-run

  # Upload and finalize (prompts for email and password)
  $ ruleset-compiler modules push ./dist --module 65f0a1b2c3d4e5f6a7b8c9d0

Build layout: records/<type>.ndjson and <collection>.ndjson (npcs, effects,
journals, tables), one record per line with a 24-character hex _id.
folders.json and manifest.json are optional. See README "Modules".`
  );

async function runRulesets(directory, opts) {
  // 1. Compile
  if (opts.verbose) console.error("Compiling...\n");
  const payload = await compile(directory, { verbose: opts.verbose, variant: opts.variant });
  const skins = opts.skipSkins
    ? []
    : await collectSkins(directory, { verbose: opts.verbose, variant: opts.variant });
  if (!opts.skipSkins) checkDefaultSkin(payload, skins, console.error, opts.variant);
  if (opts.verbose) console.error("");

  // 2. Output to file (no auth needed)
  if (opts.output) {
    await writeFile(opts.output, JSON.stringify(payload, null, 2), "utf-8");
    console.error(`Written to ${opts.output}`);
    if (skins.length) console.error(`Not included: ${skins.length} skin(s); they upload separately.`);
    return;
  }

  // 3. Deploy token (CI): no login, no prompts, PUT /rulesets/:id/deploy only.
  //    Without REALM_DEPLOY_TOKEN everything below runs exactly as before.
  if (process.env[DEPLOY_TOKEN_ENV]) {
    await runTokenDeploy(payload, { ...opts, directory });
    if (!opts.dryRun && skins.length) {
      const token = process.env[DEPLOY_TOKEN_ENV];
      await uploadSkins(skins, (skin) =>
        uploadSkinWithToken({ baseUrl: opts.url, token, rulesetId: opts.id, skin })
      );
    } else if (skins.length) {
      console.error(`[dry-run] Would upload skins: ${skins.map((s) => s.slug).join(", ")}`);
    }
    if (opts.dryRun) {
      process.stdout.write(JSON.stringify(payload, null, 2));
      process.stdout.write("\n");
    }
    return;
  }

  // 4. Authenticate (needed for both dry-run and real upload)
  const needsAuth = !opts.dryRun || opts.email || opts.password || opts.token || opts.id || opts.new;

  let client;
  if (needsAuth) {
    client = await createAuthenticatedClient(opts);
  }

  // 5. Select target
  let rulesetId = opts.id;
  let isNew = opts.new;
  let existingName; // name of the ruleset being overwritten (if known)

  if (client && !rulesetId && !isNew) {
    if (opts.verbose) console.error("Fetching owned rulesets...");
    const rulesets = await client.listOwnedRulesets();
    const items = Array.isArray(rulesets) ? rulesets : rulesets.data || [];

    if (items.length === 0) {
      console.error("No existing rulesets found. Creating new.");
      isNew = true;
    } else {
      const selected = await promptSelect(
        items,
        (r) => `${r.name} (${r._id})`
      );
      if (selected) {
        rulesetId = selected._id;
        existingName = selected.name;
      } else {
        isNew = true;
      }
    }
  }

  // 6. Dry run
  if (opts.dryRun) {
    if (isNew) {
      console.error(`[dry-run] Would CREATE ruleset "${payload.name}"`);
    } else if (rulesetId) {
      console.error(`[dry-run] Would UPDATE ruleset ${rulesetId}`);
    } else {
      console.error(`[dry-run] No target selected`);
    }
    if (skins.length) {
      console.error(`[dry-run] Would upload skins: ${skins.map((s) => s.slug).join(", ")}`);
    }
    process.stdout.write(JSON.stringify(payload, null, 2));
    process.stdout.write("\n");
    return;
  }

  // 7. Upload
  if (isNew) {
    console.error(`Creating ruleset "${payload.name}"...`);
    // The create schema doesn't accept `published` (new rulesets always start
    // unpublished); updates and deploys do.
    const { published: _published, ...createPayload } = payload;
    const result = await client.createRuleset(createPayload);
    console.error(`Created! ID: ${result._id}`);
    console.error(`Name: ${result.name}`);
    await uploadSkins(skins, (skin) => client.uploadSkin(result._id, skin));
  } else {
    // Determine the name of the ruleset we're about to overwrite. If the
    // target came from --id we don't have it yet, so fetch it.
    if (existingName === undefined) {
      const existing = await client.getRuleset(rulesetId);
      existingName = existing ? existing.name : null;
    }

    // Sanity check: if the on-disk name doesn't match the ruleset being
    // overwritten, make the user confirm before clobbering it.
    if (existingName != null && existingName !== payload.name) {
      console.error(
        `\nWARNING: name mismatch — this will overwrite "${existingName}" with "${payload.name}".`
      );
      const ok = await promptConfirm("Continue?");
      if (!ok) {
        console.error("Aborted.");
        return;
      }
    }

    console.error(`Updating ruleset ${rulesetId}...`);
    const result = await client.updateRuleset(rulesetId, payload);
    console.error(`Updated! ID: ${result._id}`);
    if (existingName == null) {
      // Couldn't resolve the prior name — say so rather than implying a match.
      console.error(`Name: ${result.name} (could not verify previous name)`);
    } else if (existingName !== result.name) {
      console.error(`Name: ${result.name} (overwrote "${existingName}")`);
    } else {
      console.error(`Name: ${result.name} (matched existing)`);
    }
    await uploadSkins(skins, (skin) => client.uploadSkin(rulesetId, skin));
  }
}

program.parse();
