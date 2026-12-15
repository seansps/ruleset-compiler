import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { batchLines, collectBuild, runModulesPush } from "../src/modules.js";

const hex = (n) => n.toString(16).padStart(24, "0");

async function makeBuild({ badLine = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "module-build-"));
  await mkdir(join(dir, "records"));
  const spells = [
    { _id: hex(1), name: "Shield", recordType: "spell", category: "Core" },
    { _id: hex(2), name: "Fireball", recordType: "spell", category: "Core" },
  ];
  const lines = spells.map((r) => JSON.stringify(r));
  // A file may mix ruleset types: each line goes up under its own recordType.
  lines.push(JSON.stringify({ _id: hex(3), name: "Power Attack", recordType: "feat", category: "Core" }));
  if (badLine) lines.push("{not json");
  await writeFile(join(dir, "records", "spells.ndjson"), lines.join("\n") + "\n");
  await writeFile(
    join(dir, "effects.ndjson"),
    JSON.stringify({ _id: hex(4), name: "Spell Effect: Shield", description: "", stackable: false }) + "\n"
  );
  await writeFile(join(dir, "folders.json"), JSON.stringify([{ _id: hex(9), name: "Spells", recordType: "spell" }]));
  await writeFile(join(dir, "manifest.json"), JSON.stringify({ selectiveImport: true, alwaysImport: [] }));
  return dir;
}

/** Local stand-in for the bulk endpoints; records every request. */
async function startStub(recordResult = () => ({ inserted: 1, updated: 0, unchanged: 0, errors: [] })) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const url = new URL(req.url, "http://x");
      requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, auth: req.headers.authorization, type: req.headers["content-type"] });
      res.setHeader("Content-Type", "application/json");
      const step = url.pathname.split("/").pop();
      const reply =
        step === "manifest" ? { selectiveImport: true, sources: 1 }
        : step === "folders" ? { received: 1, written: 1, errors: [] }
        : step === "records" ? recordResult(url.searchParams.get("type"), body)
        : { buildId: url.searchParams.get("buildId"), removed: {}, removedFolders: 0, counts: {}, changed: true, version: 2 };
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise((resolve) => server.listen(0, resolve));
  return { requests, url: `http://localhost:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

test("collectBuild groups lines by recordType, and collection files by name", async () => {
  const { byType, manifest, folders, problems } = await collectBuild(await makeBuild());
  assert.deepEqual([...byType.keys()].sort(), ["effects", "feat", "spell"]);
  assert.equal(byType.get("spell").length, 2);
  assert.equal(manifest.selectiveImport, true);
  assert.equal(folders.length, 1);
  assert.deepEqual(problems, []);
});

test("collectBuild reports bad lines and non-hex ids", async () => {
  const dir = await makeBuild({ badLine: true });
  await writeFile(join(dir, "tables.ndjson"), JSON.stringify({ _id: "WgCWQxR53UdVSGPB", name: "T" }) + "\n");
  const { problems } = await collectBuild(dir);
  assert.equal(problems.length, 2);
  // Root files are read before records/.
  assert.match(problems[0], /tables\.ndjson:1: _id must be a 24-character/);
  assert.match(problems[1], /spells\.ndjson:4: not valid JSON/);
});

test("batchLines respects both the record and byte limits", () => {
  const lines = Array.from({ length: 12 }, (_, i) => "x".repeat(10) + i);
  assert.deepEqual(batchLines(lines, 5, 1e9).map((b) => b.length), [5, 5, 2]);
  assert.deepEqual(batchLines(lines, 100, 30).map((b) => b.length), [2, 2, 2, 2, 2, 2]);
});

test("push sends manifest, folders, records by type, then finalizes the same build", async () => {
  const stub = await startStub();
  try {
    await runModulesPush(await makeBuild(), { module: hex(77), url: stub.url, token: "jwt", buildId: "b1" });
    const steps = stub.requests.map((r) => `${r.method} ${r.path.split("/bulk/")[1]} ${r.query.type ?? ""}`.trim());
    assert.deepEqual(steps, ["PUT manifest", "PUT folders", "POST records effects", "POST records spell", "POST records feat", "POST finalize"]);
    for (const request of stub.requests) {
      assert.equal(request.auth, "Bearer jwt");
      assert.equal(request.path.startsWith(`/vtt-modules/${hex(77)}/bulk/`), true);
      if (request.path.endsWith("records")) {
        assert.equal(request.query.buildId, "b1");
        assert.equal(request.type, "application/x-ndjson");
      }
    }
    const spellBody = stub.requests.find((r) => r.query.type === "spell").body.split("\n");
    assert.equal(spellBody.length, 2);
  } finally {
    await stub.close();
  }
});

test("push does not finalize when the server rejects a record", async () => {
  const stub = await startStub((type) => ({
    inserted: 0, updated: 0, unchanged: 0,
    errors: type === "spell" ? [{ line: 1, _id: hex(1), error: "bad" }] : [],
  }));
  const before = process.exitCode;
  try {
    await runModulesPush(await makeBuild(), { module: hex(77), url: stub.url, token: "jwt", buildId: "b2" });
    assert.ok(!stub.requests.some((r) => r.path.endsWith("finalize")));
    assert.equal(process.exitCode, 1);
  } finally {
    process.exitCode = before;
    await stub.close();
  }
});

test("dry run checks the build without any request", async () => {
  const stub = await startStub();
  try {
    await runModulesPush(await makeBuild(), { module: hex(77), url: stub.url, dryRun: true });
    assert.equal(stub.requests.length, 0);
  } finally {
    await stub.close();
  }
});
