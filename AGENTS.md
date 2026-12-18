# Intershop PWA Migration Toolkit

Migrates a customized Intershop PWA project (customer or partner project) to a newer PWA release.
The toolkit follows the [migration how-to of the PWA](https://github.com/intershop/intershop-pwa/blob/develop/docs/guides/migrations-how-to.md): it cherry-picks the commits of each release, runs the migration schematics of the PWA, and checks the result.
What changed in a release and which manual steps it needs is documented in the PWA itself ([migration notes](https://github.com/intershop/intershop-pwa/blob/develop/docs/guides/migrations.md)), never in the toolkit.

## Project and Toolkit

- The **project** is the customized PWA; the toolkit runs from its own directory next to it.
- Every script finds the project through `--project-dir`, then the `PWA_PROJECT_DIR` variable (set by the workspace that `node setup.js <project>` generates), then the current directory.
- `node scripts/<script>.js --help` lists the options of a script; `package.json` maps them to `npm run` names.
- Run Git and npm commands of the project in the project directory.

## Skills

- Migrating a project, resolving migration conflicts, or reviewing a migration result: [pwa-migration](.github/skills/pwa-migration/SKILL.md).
- Regression testing before and after a migration: [pwa-regression-testing](.github/skills/pwa-regression-testing/SKILL.md).

## Rules

- Write only portable commands: `node scripts/<script>.js`, `git`, `npm` and `npx` work the same in PowerShell, CMD and POSIX shells on Windows, Linux and macOS; reach for a toolkit script instead of `grep`, `sed` or `find`.
- Reference the project with relative paths such as `../custom-pwa` in files you write.
- Every change happens in the migration branch; the source branch keeps its state, and pushing is left to the user.
