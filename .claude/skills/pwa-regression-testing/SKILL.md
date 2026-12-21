---
name: pwa-regression-testing
description: Regression tests a customized Intershop PWA project around a migration. Use for capturing the baseline before a migration, testing and comparing after it, and triaging the differences.
---

# PWA Regression Testing

Every custom feature and every overridden page of a customized project must work after the migration as before.
The proof: test the project **before** the migration (the **baseline**), test it **after** the migration under identical conditions, and explain every difference.
The [regression testing guide](../../../docs/guides/regression-testing-guide.md) describes the test sequence, the screenshots and the comparison in detail.

## Rules

1. **Baseline first.** The baseline is captured on the unchanged project, before the migration branch exists.
2. **Identical conditions:** same ICM, test data, channel, locale, build mode, viewports, products and selection in every run.
3. **The configuration is locked after the baseline.** A changed selection needs a new baseline (`--force-new-baseline`), which invalidates all after runs.
4. **Every after run is compared with the baseline**, per viewport.
5. **Orders are submitted only after the user's explicit "yes" right before the submission.** Production systems are read-only: no order, no new user, even if asked during a run.
6. **Credentials are typed by the user into the browser**, never into the chat, a file or a log.

Ask one question at a time and wait for the answer.
Show the before, after and diff image for every difference you report.
Run commands that ask questions (order question, manual login, `--triage`) in a terminal the user can see, or ask in the chat and pass the answers as options.

## 1. Check the state

Read `migration-qa/regression.config.json` in the project, if present.
If it names a baseline run (`baseline.run`), continue with step 5 or the triage without asking the selection again.
If the migration already started without a baseline, the old state is no longer testable locally: offer to capture the baseline from the shop still running the old version (production read-only, or UAT), or from a checkout of the source branch.

## 2. Select the tests

Prerequisite in the toolkit: `npm install` and `npx playwright install chromium`.

Ask, one after another:

1. Environment: test / UAT system (recommended) or production system (read-only).
2. URL of the PWA for the baseline.
3. Viewports, at least one: mobile (390×844), tablet (820×1180), desktop (1920×1080).
4. Order types, none allowed: order as guest, order as registered user.
5. Test My Account? yes / no.
6. Only for a registered user order or My Account, the user account: create a new user (not on production), or the user logs in during the tests (visible browser, nothing stored).
7. Dynamic areas to mask (sliders, dates, random recommendations).

```
node scripts/regression-init.js --base-url <url> --environment <test|production> --viewports mobile,desktop --orders guest,user --my-account yes --account new
```

Add the masks as `"mask": [".swiper", ...]` to `migration-qa/regression.config.json`.
Done when the configuration file holds every answer.

## 3. Plan the tests

```
node scripts/regression-inventory.js
```

It compares the project with its baseline release (custom files, customized standard files, theme overrides), maps them to routes and marks pages covered by the happy path.
Present `migration-qa/test-plan.md` grouped by new pages, overridden pages, pages using changed components, components without a known page and non-visual changes. Let the user:

- enter URLs for routes with parameters,
- disable irrelevant entries (`"enabled": false` in `test-plan.json`),
- add pages the analysis cannot find, e.g. CMS pages, as manual entries: `{ "id": "M-001", "manual": true, "enabled": true, "title": "...", "url": "/...", "requiresLogin": false }`.

Rerunning the inventory keeps manual entries and edits.
Done when the user accepts the test plan.

## 4. Capture the baseline

```
node scripts/regression-capture.js --label before
```

It runs all Jest tests, discovers the category path and two simple orderable products, registers the test user if selected, runs the test sequence per viewport, and locks the configuration.
Report per viewport the steps ok / failed / skipped with their notes, and the Jest totals.
Failures in the baseline are not migration bugs: ask whether the selection needs an adjustment before the baseline is accepted.
Done when the user accepts the baseline and commits `regression.config.json` and the test plan. Only then the migration starts.

## 5. Test after the migration

1. Ask for the URL of the migrated PWA, running against the same ICM (e.g. `http://localhost:4200`).
2. `node scripts/regression-capture.js --label after --base-url <url>`: a new round (`after`, `after-2`, ...); it aborts if the configuration differs from the baseline.
3. `node scripts/regression-compare.js`: visual, functional, console and request, and Jest differences, with an HTML report in `migration-qa/reports/`.
4. `node scripts/regression-findings.js`: takes the differences over into `migration-qa/findings.md`.

Summarize: identical steps, differences per type, new Jest failures.

## 6. Triage

For each difference, one at a time: show the images, propose a classification and a cause, and ask whether it is **intended** or **unintended**.
Causes to check first: changed global styles, theme override files that missed an Intershop change, changed markup or CSS classes that custom styles rely on, lost feature toggles.

- Intended: needs a justification, ideally the migration note or changelog entry.
- Unintended: fix, or won't fix with the reason and who decided.

```
node scripts/regression-findings.js --set F-004 --classification unintended --decision fix --cause "<cause>"
node scripts/regression-findings.js --set F-005 --classification intended --reference "<justification>"
node scripts/regression-findings.js --set F-006 --classification unintended --decision "won't fix" --reference "<reason, who decided>"
```

## 7. Fix and compare again

1. Fix every unintended difference decided as "fix" in the migration branch, then mark it: `--set F-004 --status fixed --reference "commit <hash>"`.
2. Repeat step 5 with a new round. The findings update themselves: fixed and gone → verified, still present → open again, new → triage.
3. Report only what remains.

Done when `node scripts/regression-findings.js --check` exits with `0`. It checks the **exit criteria**:

- no unintended finding that is open or fixed but not yet verified,
- a justification for every intended and won't-fix finding,
- no new Jest failures, console errors or failed requests compared to the baseline, unless documented as findings.
