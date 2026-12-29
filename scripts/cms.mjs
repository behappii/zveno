#!/usr/bin/env bun
const [command, ...args] = process.argv.slice(2);
const usage = [
  'Usage:',
  '  cms create-site <path> [--profile empty]',
  '  cms module link <directory> | unlink <name>',
  '  cms module build <directory>',
  '  cms extension build <directory>',
  '  cms extension compare',
  '  cms extension retention --dry-run | --apply',
  '  cms extension adopt --inspect | --check <catalog> | --apply <catalog> --confirm <digest> --backup <directory>',
  '  cms extension owner show | assign <site-id> <epoch> <admin-id> | revoke <site-id> <epoch>',
  '  cms migrate [--force-backfill <id>]',
  '  cms maintenance <module> <command> [args...]',
  '  cms theme build [<theme-dir>] [--install]',
  '  cms user <create|password|role> …',
  '  cms export --estimate',
  '  cms export <directory>',
  '  cms import <directory> (--check | --apply)',
].join('\n');

try {
  if (command === 'create-site' && args[0] && !args[0].startsWith('-')) {
    if (args.length !== 1 && !(args.length === 3 && args[1] === '--profile' && args[2] === 'empty')) {
      throw new Error(usage);
    }
    const { createSite } = await import('./create-site.ts');
    await createSite(args[0], args[2]);
  } else if (command === 'module' && (args[0] === 'link' || args[0] === 'unlink')) {
    if (args.length !== 2 || !args[1] || args[1].startsWith('-')) throw new Error(usage);
    if (process.env.NODE_ENV === 'production' || (process.env.ZVENO_RELEASE_MODE || 'source') !== 'source') {
      throw new Error('Module linking is only available in a local source checkout.');
    }
    const { linkCommand } = await import('./lib/module-link.ts');
    const site = args[0] === 'link' ? (await import('../site.config.ts')).siteConfig : { modules: [] };
    console.log(await linkCommand(args, site));
  } else if ((command === 'module' || command === 'extension') && args.length === 2 && args[0] === 'build' && args[1] && !args[1].startsWith('-')) {
    const { buildExtension } = await import('./build-extension.ts');
    await buildExtension(args[1], command === 'module');
  } else if (command === 'extension' && args[0] === 'adopt') {
    const { adoptionCommand } = await import('./adopt-site.ts');
    console.log(JSON.stringify(await adoptionCommand(args.slice(1)), null, 2));
  } else if (command === 'extension' && args.length === 2 && args[0] === 'retention' && ['--dry-run', '--apply'].includes(args[1])) {
    if (!process.env.DATABASE_URL) throw new Error('Specify DATABASE_URL for an operator connection.');
    const { createDb } = await import('@zveno/db');
    const { runDataRetention } = await import('@zveno/extension-runtime');
    const connection = createDb(process.env.DATABASE_URL);
    try {
      const results = await connection.db.transaction(tx => runDataRetention(tx, { apply: args[1] === '--apply' }),
        { isolationLevel: 'read committed', accessMode: args[1] === '--apply' ? 'read write' : 'read only' });
      console.log(JSON.stringify(results, null, 2));
    } catch {
      throw new Error('Retention failed. Check the operator connection and approved data policies.');
    } finally { await connection.close(); }
  } else if (command === 'extension' && args[0] === 'owner') {
    const { ownerCommand } = await import('./extension-owner.ts');
    console.log(JSON.stringify(await ownerCommand(args.slice(1))));
  } else if (command === 'extension' && args.length === 1 && args[0] === 'compare') {
    if (!process.env.DATABASE_URL) throw new Error('Specify DATABASE_URL to compare the accepted release.');
    const { createDb } = await import('@zveno/db');
    const { createReleaseRegistry, compareModules } = await import('@zveno/extension-runtime');
    const { siteConfig } = await import('../site.config.ts');
    const connection = createDb(process.env.DATABASE_URL);
    try {
      const release = await createReleaseRegistry(connection.db).readActiveRelease();
      console.log(JSON.stringify({ generation: release.generation, differences: compareModules(release, siteConfig.modules) }, null, 2));
    } finally {
      await connection.close();
    }
  } else if (command === 'migrate') {
    const { migrateSite } = await import('./migrate.ts');
    await migrateSite(args);
  } else if (command === 'maintenance' && args[0] && args[1]) {
    const { runMaintenanceCli } = await import('./lib/maintenance.ts');
    await runMaintenanceCli(args[0], args[1], args.slice(2));
  } else if (command === 'theme' && args[0] === 'build') {
    const { buildTheme, parseThemeBuildArgs } = await import('./build-theme.ts');
    await buildTheme(parseThemeBuildArgs(args.slice(1)), process.env.THEMES_DIR || 'themes');
  } else if (command === 'user') {
    const { runUserCommand } = await import('./user.ts');
    await runUserCommand(args);
  } else if (command === 'export' && args.length === 1 && args[0] === '--estimate') {
    const { estimateSite } = await import('./site-transfer.ts');
    const report = await estimateSite();
    console.log(JSON.stringify(report, null, 2));
    if (!report.fits) process.exitCode = 1;
  } else if (command === 'export' && args.length === 1 && args[0] && !args[0].startsWith('-')) {
    const { exportSite } = await import('./site-transfer.ts');
    await exportSite(args[0]);
  } else if (command === 'import' && args.length === 2 && args[0] && !args[0].startsWith('-')
    && (args[1] === '--check' || args[1] === '--apply')) {
    const { importSite } = await import('./site-transfer.ts');
    await importSite(args[0], args[1]);
  } else {
    throw new Error(usage);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
