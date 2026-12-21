# Intershop PWA Migration Toolkit

Migrates a customized Intershop PWA project (customer or partner project) to a newer PWA release, on Windows, Linux and macOS.

The toolkit automates the approach of the PWA [migration how-to](https://github.com/intershop/intershop-pwa/blob/develop/docs/guides/migrations-how-to.md):

1. **Find the baseline**: the PWA release the project is really based on. Releases integrated by cherry-picking count; partially integrated releases are reported.
2. **Cherry-pick the release commits**, release by release, into a migration branch created from the project branch.
   Commits already in the project are left out; conflicts in `package-lock.json` and translation files without overlapping keys are resolved automatically.
3. **Run the migration schematics** of each release, taken from the newest PWA release, so fixes and schematics added later apply to old releases as well.
4. **Check the result**: unintended deviations from the release, lost customizations and feature toggles, theme overrides whose original file changed, and custom themes missing variables.
5. **Regression test** the storefront before and after the migration and triage every difference.

What changed in a release and which manual steps it needs is documented in the PWA [migration notes](https://github.com/intershop/intershop-pwa/blob/develop/docs/guides/migrations.md).

## Requirements

- Node.js 24 or newer
- Git 2.45 or newer
- The project is a Git repository whose history contains an Intershop PWA release, ideally with a remote to `https://github.com/intershop/intershop-pwa.git`.

## Setup

Clone the latest [release](https://github.com/intershop/intershop-pwa-migration-toolkit/releases) next to the project and install it:

```
git clone --branch <release> https://github.com/intershop/intershop-pwa-migration-toolkit.git
cd intershop-pwa-migration-toolkit
npm install
node setup.js ../custom-pwa
```

`setup.js` creates `pwa-migration.code-workspace` with the project and the toolkit as workspace folders.
Its terminals point the scripts to the project via `PWA_PROJECT_DIR`; elsewhere, pass `--project-dir ../custom-pwa` or run the scripts in the project directory.

For regression testing, install the browser once: `npx playwright install chromium`.

To update the toolkit, check out a newer release and install it again: `git fetch --tags`, `git checkout <release>`, `npm install`.
The [CHANGELOG](CHANGELOG.md) lists the changes of each release.

## Migrating with an Agent

After `node setup.js <project>`, start the agent in the toolkit directory and ask it to migrate the project, e.g. "Migrate the project to PWA 13.0.0":

- **Claude Code:** run `claude` in the toolkit directory. Setup writes `.claude/settings.local.json`, which gives the session access to the project and sets `PWA_PROJECT_DIR`.
- **VS Code (GitHub Copilot):** open `pwa-migration.code-workspace`.
- **GitHub Copilot CLI:** run `copilot --add-dir <project>` in the toolkit directory.

[AGENTS.md](AGENTS.md) (imported by [CLAUDE.md](CLAUDE.md)) and the skills in [.claude/skills](.claude/skills) guide the agents through planning, conflict resolution, review and regression testing.
Claude Code and GitHub Copilot both read skills from `.claude/skills`; GitHub Copilot code review reads AGENTS.md for pull requests to the toolkit.

## Migrating by Hand

Run the commands in the toolkit directory:

```
node scripts/migrate-custom-branch.js --target-tag 13.0.0 --dry-run
node scripts/migrate-custom-branch.js --target-tag 13.0.0
```

The dry run shows the baseline and the releases to integrate; `--source-base <release>` overrides a wrong baseline.
The migration creates the branch `migration/<release>` and stops on conflicts with exit code 2:

1. Resolve the listed files in the project, keeping the Intershop change and the customization.
2. Mark them as resolved with `git add <file>`, or skip a commit the project does not need with `git cherry-pick --skip`.
3. Continue with `node scripts/migrate-custom-branch.js --continue`.

Then work through the checks in the output, apply the manual steps of the migration notes, and verify the project with `npm run check`.

## Scripts

| npm script         | Purpose                                                                         |
| ------------------ | ------------------------------------------------------------------------------- |
| `migrate`          | Migrate the project branch to a release                                         |
| `analyze`          | List customized files and the ones a migration likely conflicts with            |
| `pwa-migrations`   | Run the migration schematics of a release range without cherry-picking          |
| `merge:i18n`       | Merge conflicted translation files by key                                       |
| `validate:theme`   | List variables custom themes miss compared to their standard theme              |
| `sync:theme`       | Add the missing variables to custom themes                                      |
| `report`           | Write a migration report                                                        |
| `regression:*`     | Regression testing, see the [guide](docs/guides/regression-testing-guide.md)    |

`npm run <script> -- --help` lists the options.

## Development

`npm test` runs the tests against a generated repository that mimics the PWA release structure.
CI runs them on Linux, Windows and macOS.

## Releasing

Releases follow [Semantic Versioning](https://semver.org), independent of the Intershop PWA versions, and are tagged without a `v` prefix, like the Intershop PWA.

1. Set the version without creating a tag: `npm version <version> --no-git-tag-version`.
2. Add a `## [<version>](https://github.com/intershop/intershop-pwa-migration-toolkit/releases/tag/<version>) (<YYYY-MM-DD>)` section with the release date to the [CHANGELOG](CHANGELOG.md), summarizing the changes since the last release (`git log <last-release>..HEAD --oneline`).
3. Commit both on `main` and push the tag: `git tag <version>`, `git push origin <version>`.

The [release workflow](.github/workflows/release.yml) runs the tests, checks that the tag matches the `package.json` version, and creates the GitHub release with the CHANGELOG section as release notes.
