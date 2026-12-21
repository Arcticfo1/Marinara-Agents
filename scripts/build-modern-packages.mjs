// Build the Arcticfo1 "Modern" packages into this fork's catalog.
//
// Each package's payloads are committed, hand-written files listed in its manifest. This script re-derives
// their hashes and sizes, writes the English locale, makes a reproducible zip under artifacts/, and puts the
// entry into every catalog lane. Downloads point at this fork; official packages keep their upstream URLs.
//
// Run it again after every sync with upstream: a sync replaces the catalog files and drops these entries.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readCatalogFamily, writeCatalogFamily } from "./catalog-lanes.mjs";
import { resolveContainedPortablePath } from "./catalog-path-safety.mjs";
import { writeEnglishPackageLocale } from "./package-locales.mjs";
import { createDeterministicZip } from "./deterministic-zip.mjs";

export const FORK_RAW_ROOT = "https://raw.githubusercontent.com/Arcticfo1/Marinara-Agents/main";
export const MODERN_PACKAGE_IDS = Object.freeze(["modern-calendar", "modern-character-tracker", "modern-intimacy-tracker", "modern-persona-tracker", "modern-writing-coach"]);

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const artifactsDir = join(repoRoot, "artifacts");
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

async function buildPackage(id) {
  const packageRoot = join(repoRoot, "packages", id);
  const manifest = JSON.parse(await readFile(join(packageRoot, "manifest.json"), "utf8"));
  if (manifest.id !== id) throw new Error(`packages/${id}/manifest.json names ${manifest.id}`);
  // The Engine silently drops a catalog entry that breaks this rule, so the update never shows up.
  if (manifest.permissions.includes("character-write") && !(manifest.capabilityApi.minor >= 819)) {
    throw new Error(`${id} asks for character-write, which needs capabilityApi 1.819 or newer`);
  }

  const agentDefinitions = JSON.parse(await readFile(join(packageRoot, "agents.json"), "utf8"));
  if (agentDefinitions[0]?.id !== id) throw new Error(`packages/${id}/agents.json must define the ${id} agent first`);
  const agentsBuffer = Buffer.from(`${JSON.stringify(agentDefinitions, null, 2)}\n`);
  await writeFile(join(packageRoot, "agents.json"), agentsBuffer);
  const category = ["writer", "tracker", "misc"].includes(agentDefinitions[0]?.category)
    ? agentDefinitions[0].category
    : "misc";

  const payloads = [];
  for (const declared of manifest.files) {
    const path = await resolveContainedPortablePath(packageRoot, declared.path, `Payload for ${id}`);
    const buffer = declared.path === "agents.json" ? agentsBuffer : await readFile(path);
    payloads.push({ name: declared.path, buffer });
  }
  manifest.files = payloads.map(({ name, buffer }) => ({ path: name, sha256: sha256(buffer), bytes: buffer.byteLength }));

  const manifestBuffer = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(join(packageRoot, "manifest.json"), manifestBuffer);
  await writeEnglishPackageLocale(packageRoot, manifest, agentDefinitions);

  const archive = createDeterministicZip([
    { name: "manifest.json", data: manifestBuffer },
    ...payloads.map(({ name, buffer }) => ({ name, data: buffer })),
  ]);
  await mkdir(artifactsDir, { recursive: true });
  const artifactPath = join(artifactsDir, `${id}-${manifest.version}.zip`);
  await writeFile(artifactPath, archive);

  return {
    manifest,
    category,
    artifact: {
      url: `${FORK_RAW_ROOT}/artifacts/${basename(artifactPath)}`,
      sha256: sha256(archive),
      bytes: archive.byteLength,
    },
    documentationUrl: `https://github.com/Arcticfo1/Marinara-Agents/blob/main/packages/${id}/README.md`,
  };
}

const requested = process.argv.slice(2);
const ids = requested.length > 0 ? requested : [...MODERN_PACKAGE_IDS];
for (const id of ids) if (!MODERN_PACKAGE_IDS.includes(id)) throw new Error(`Not a Modern package: ${id}`);

const built = [];
for (const id of ids) built.push(await buildPackage(id));

// Store data lives beside each package so an upstream sync can take store/store.json as is.
const storePath = join(repoRoot, "store/store.json");
const store = JSON.parse(await readFile(storePath, "utf8"));
for (const id of MODERN_PACKAGE_IDS) {
  store.packages[id] = JSON.parse(await readFile(join(repoRoot, "packages", id, "store.json"), "utf8"));
}
store.packages = Object.fromEntries(Object.entries(store.packages).sort(([left], [right]) => left.localeCompare(right)));
await writeFile(storePath, `${JSON.stringify(store, null, 2)}\n`);

const { catalog } = await readCatalogFamily(repoRoot);
const builtIds = new Set(built.map((entry) => entry.manifest.id));
catalog.packages = [...catalog.packages.filter((entry) => !builtIds.has(entry.manifest.id)), ...built].sort(
  (left, right) => left.manifest.name.localeCompare(right.manifest.name),
);
await writeCatalogFamily(repoRoot, catalog);

for (const entry of built) {
  console.log(`built ${entry.manifest.id} ${entry.manifest.version}: ${entry.artifact.bytes} bytes, ${entry.artifact.sha256}`);
}
