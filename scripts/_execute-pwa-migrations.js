/**
 * Executes migration schematics of a PWA checkout on the project in the current working directory.
 * Started by _pwa-migrations.js; the Angular DevKit is loaded from the PWA checkout, not from the project.
 *
 * Usage: node scripts/_execute-pwa-migrations.js <pwa-dir> <migration-name>...
 */

const path = require('path');
const { createRequire } = require('module');

async function main() {
  const [pwaDir, ...names] = process.argv.slice(2);
  const pwaRequire = createRequire(path.join(pwaDir, 'package.json'));
  const { NodeWorkflow } = pwaRequire('@angular-devkit/schematics/tools');
  const { logging } = pwaRequire('@angular-devkit/core');
  const { lastValueFrom } = pwaRequire('rxjs');

  const collection = path.join(pwaDir, 'schematics', 'dist', 'migrations', 'migrations.json');
  const projectDir = process.cwd();
  const workflow = new NodeWorkflow(projectDir, {
    force: true,
    dryRun: false,
    packageManager: 'npm',
    resolvePaths: [projectDir, pwaDir],
    schemaValidation: true,
  });

  let failed = false;
  workflow.reporter.subscribe(event => {
    const file = event.path.replace(/^\//, '');
    if (event.kind === 'error') {
      failed = true;
      console.error(`  ERROR ${file}: ${event.description === 'alreadyExist' ? 'already exists' : 'does not exist'}`);
    } else if (event.kind === 'rename') {
      console.log(`  RENAME ${file} => ${event.to.replace(/^\//, '')}`);
    } else {
      console.log(`  ${event.kind.toUpperCase()} ${file}`);
    }
  });

  const logger = new logging.Logger('pwa-migrations');
  logger.subscribe(entry => (entry.level === 'error' || entry.level === 'fatal' ? console.error : console.log)(`  ${entry.message}`));

  for (const name of names) {
    try {
      await lastValueFrom(
        workflow.execute({ collection, schematic: name, options: {}, allowPrivate: true, debug: false, logger }),
        { defaultValue: undefined }
      );
    } catch (error) {
      failed = true;
      console.error(`  Migration '${name}' failed: ${error.message}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

main();
