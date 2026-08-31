import { login } from './login';
import { inspect } from './inspect';
import { getSource, listSources } from './registry';
import { runOne, runSources, type RunOutcome } from './pipeline';
import { loadCsvToSql } from './sql/loader';
import { closePool } from './sql/connection';

const cmd = process.argv[2];

async function main(): Promise<void> {
  switch (cmd) {
    case 'login':
      await login();
      break;

    case 'list': {
      const sources = listSources();
      if (sources.length === 0) {
        console.log('No sources yet. Add one in the web UI (npm run serve).');
        break;
      }
      for (const s of sources) {
        const last = s.lastRun ? `${s.lastRun.status} @ ${s.lastRun.at}` : 'never run';
        console.log(
          `${s.enabled ? '[on] ' : '[off]'} ${s.id}  ${s.name} -> ${[s.targetTable, ...(s.extraQueries ?? []).map((q) => q.targetTable)].join(' + ')}  (${last})`,
        );
      }
      break;
    }

    case 'inspect': {
      const idOrUrl = process.argv[3];
      if (!idOrUrl) {
        console.error('Usage: npm run inspect -- <sourceId|url>');
        process.exit(1);
      }
      await inspect(idOrUrl);
      process.exit(0);
      break;
    }

    case 'load-file': {
      const a = process.argv.slice(3);
      const recreate = a.includes('--recreate');
      const positional = a.filter((x) => !x.startsWith('--'));
      const src = positional[0] ? getSource(positional[0]) : undefined;
      const file = positional[1];
      if (!src || !file) {
        console.error('Usage: npm run load-file -- <sourceId> "<csv-path>" [--recreate]');
        process.exit(1);
      }
      const result = await loadCsvToSql(file, src, { recreate });
      console.log(
        `Loaded ${result.total} rows into ${src.targetTable} (inserted ${result.inserted}, updated ${result.updated}; ${result.columns} columns).`,
      );
      await closePool();
      process.exit(0);
      break;
    }

    case 'run': {
      const args = process.argv.slice(3);
      const headed = args.includes('--headed');
      const recreate = args.includes('--recreate');
      const id = args.find((a) => !a.startsWith('--'));
      if (!id) {
        console.error('Usage: npm run run -- <sourceId> [--headed] [--recreate]');
        process.exit(1);
      }
      const outcome = await runOne(id, { headless: !headed, recreate });
      printOutcomes([outcome]);
      await closePool();
      process.exit(outcome.ok ? 0 : 1);
      break;
    }

    case 'run-all': {
      const outcomes = await runSources(undefined, { headless: true });
      if (outcomes.length === 0) console.log('No enabled sources to run.');
      printOutcomes(outcomes);
      await closePool();
      process.exit(outcomes.every((o) => o.ok) ? 0 : 1);
      break;
    }

    default:
      console.log('Usage: npm run <command>');
      console.log('  login          Sign in once in a browser and save the session');
      console.log('  list           List configured sources');
      console.log('  run -- <id>    Extract + load one source');
      console.log('  run-all        Extract + load all enabled sources');
      console.log('  serve          Start the local management web UI');
      process.exit(cmd ? 1 : 0);
  }
}

function printOutcomes(outcomes: RunOutcome[]): void {
  for (const o of outcomes) {
    if (o.ok) {
      console.log(`[OK]   ${o.source.name}: ${o.rowCount} rows (inserted ${o.inserted}, updated ${o.updated})`);
    } else {
      console.log(`[FAIL] ${o.source.name}: ${o.error}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
