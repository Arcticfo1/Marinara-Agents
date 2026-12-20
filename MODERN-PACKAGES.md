# Modern packages in this fork

This fork of `Pasta-Devs/Marinara-Agents` adds our own packages to the official catalog. Official packages keep downloading from Pasta-Devs. Only ours download from this fork.

| Package | Folder |
| --- | --- |
| Modern Calendar | `packages/modern-calendar` |
| Modern Character Tracker | `packages/modern-character-tracker` |
| Modern Intimacy Tracker | `packages/modern-intimacy-tracker` |
| Modern Persona Tracker | `packages/modern-persona-tracker` |
| Modern Writing Coach | `packages/modern-writing-coach` |

## Point Marinara at this catalog

Add this line to Marinara Engine's `.env` file, then restart Marinara:

```
MARINARA_AGENT_CATALOG_URL=https://raw.githubusercontent.com/Arcticfo1/Marinara-Agents/main/catalog/v2/catalog.json
```

The catalog shows as a custom source in **Agents**. Remove the line to go back to the official catalog. Installed packages stay installed either way.

When Marinara moves to a new major version (3.x), change `v2` to `v3` in that line.

## Build after a change

```
npm ci
node scripts/build-modern-packages.mjs
node --test tests/modern-calendar.test.mjs tests/modern-character-tracker.test.mjs tests/modern-intimacy-tracker.test.mjs tests/modern-persona-tracker.test.mjs tests/modern-writing-coach.test.mjs
```

The build updates each package's manifest hashes, its locale file, the ZIP under `artifacts/` and the catalog, notes and store files. Commit all of them together, then push to `main`. GitHub's raw file cache can take about five minutes to show the new catalog.

Each package keeps its store section and tagline in its own `store.json`; the build copies it into `store/store.json`. A new package also needs its id in `MODERN_PACKAGE_IDS` in `scripts/build-modern-packages.mjs`, and an icon and banners under `store/icons` and `store/banners`. Raise the version in the package's `manifest.json` and add a `CHANGELOG.md` entry whenever a change ships. Marinara only offers an update when the version goes up.

## Sync with upstream

1. On GitHub, press **Sync fork** on this repository, or merge `upstream/main` locally. If GitHub offers only **Discard commits**, don't press it, because that deletes our packages from the fork. Merge locally instead.
2. Run `node scripts/build-modern-packages.mjs`. A sync replaces the catalog files and drops our entries; the build puts them back.
3. Commit and push.

If the sync conflicts in `catalog/`, `store/store.json` or the `notes.json` files, take upstream's version of those files, then run the build.
