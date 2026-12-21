# Changelog

All notable changes of the Intershop PWA Migration Toolkit.
The toolkit follows [Semantic Versioning](https://semver.org); its versions are independent of the Intershop PWA versions.

## [1.0.0](https://github.com/intershop/intershop-pwa-migration-toolkit/releases/tag/1.0.0) (YYYY-MM-DD)

First production-ready release, replacing the experimental, unversioned toolkit.

### Features

- Migrates a customized project to a newer Intershop PWA release by cherry-picking the release commits, release by release, as recommended by the Intershop PWA [migration how-to](https://github.com/intershop/intershop-pwa/blob/develop/docs/guides/migrations-how-to.md).
- Detects the release the project is really based on, including releases integrated by cherry-picking single commits, and leaves out commits already in the project.
- Resolves conflicts in `package-lock.json` and translation files without overlapping keys automatically.
- Runs the migration schematics of each release from the newest Intershop PWA release.
- Checks the result for unintended deviations, lost customizations, changed originals of theme overrides, and variables custom themes miss compared to the theme they were copied from.
- Regression tests the storefront before and after the migration.
- Guides Claude Code and GitHub Copilot through the migration and the regression testing with agent skills.
- Runs on Windows, Linux, and macOS with Node.js 24.

### Breaking Changes

- Version-specific migration knowledge (pattern database, version guides, regex migrations) has been removed; the Intershop PWA [migration notes](https://github.com/intershop/intershop-pwa/blob/develop/docs/guides/migrations.md) and migration schematics provide it.
- The agent skills moved to `.claude/skills`; `CLAUDE.md` imports `AGENTS.md`.
- Node.js 24 or newer is required.
