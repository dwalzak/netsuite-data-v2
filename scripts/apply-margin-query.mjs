#!/usr/bin/env node
// Upsert the IVS margin sources into config/sources.json:
// one "IVS - Monthly Margins" source runs all four queries in one click,
// plus the IS-by-location check source. Point NSDATA_HOME at an installed
// app's data folder to hit a live registry; default is the repo checkout.
//
//   npm run apply-margin-query -- --period "Aug 2026"

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const root = process.env.NSDATA_HOME ? path.resolve(process.env.NSDATA_HOME) : process.cwd();
const registryPath = path.join(root, 'config', 'sources.json');
const queriesDir = path.join(process.cwd(), 'queries');

const periodArg = process.argv.find((a, i) => process.argv[i - 1] === '--period');
const period = periodArg || process.env.MARGIN_PERIOD || 'Aug 2026';

function loadSql(file) {
  return fs.readFileSync(path.join(queriesDir, file), 'utf8').trim();
}

function nowIso() {
  return new Date().toISOString();
}

function genId() {
  return 'src_' + randomUUID().replace(/-/g, '').slice(0, 10);
}

// A job/SO can have one row per location per period, so location_name is part of the key.
const marginKeys = ['id', 'period_name', 'location_name'];

const specs = [
  {
    match: (s) =>
      /monthly margins/i.test(s.name || '') ||
      (/IVSProjectMargins/i.test(s.targetTable || '') && !/no project|check|totals/i.test(s.name || '')),
    source: {
      name: 'IVS - Monthly Margins',
      type: 'suiteql',
      query: loadSql('ivs-project-margins.sql'),
      netsuiteId: '',
      scriptId: null,
      deployId: null,
      targetTable: 'dbo.IVSProjectMargins',
      primaryKeys: marginKeys,
      enabled: true,
      schedule: null,
      incremental: null,
      notes:
        'One run: jobs, No Project, WIP Absorption, sales orders. Month project cost excludes 502900; that account is its own WIP Absorption row so the tab still ties to IS (cr=754).',
      stripSubtotal: false,
      skipNullKeys: false,
      roleId: '1004',
      period,
      extraQueries: [
        {
          query: loadSql('ivs-no-project-shops.sql'),
          targetTable: 'dbo.IVSProjectMargins',
          primaryKeys: marginKeys,
        },
        {
          query: loadSql('ivs-wip-absorption-shops.sql'),
          targetTable: 'dbo.IVSProjectMargins',
          primaryKeys: marginKeys,
        },
        {
          query: loadSql('ivs-distribution-margins.sql'),
          targetTable: 'dbo.IVSDistributionMargins',
          primaryKeys: marginKeys,
        },
        {
          query: loadSql('ivs-no-project-distribution.sql'),
          targetTable: 'dbo.IVSDistributionMargins',
          primaryKeys: marginKeys,
        },
        {
          query: loadSql('ivs-wip-absorption-distribution.sql'),
          targetTable: 'dbo.IVSDistributionMargins',
          primaryKeys: marginKeys,
        },
      ],
    },
  },
  {
    match: (s) => /IVSLocationISTotals/i.test(s.targetTable || ''),
    source: {
      name: 'IVS - IS by Location check',
      type: 'suiteql',
      query: loadSql('ivs-location-is-totals.sql'),
      netsuiteId: '',
      scriptId: null,
      deployId: null,
      targetTable: 'dbo.IVSLocationISTotals',
      primaryKeys: ['location_name', 'period_name'],
      enabled: true,
      schedule: null,
      incremental: null,
      notes:
        'Income/COGS/GP per location, same accounts as report 754. Compare to SUM(month_*) on the margin tables.',
      stripSubtotal: false,
      skipNullKeys: false,
      roleId: '1004',
      period,
      extraQueries: [],
    },
  },
];

if (!fs.existsSync(registryPath)) {
  fs.mkdirSync(path.dirname(registryPath), { recursive: true });
  fs.writeFileSync(registryPath, JSON.stringify({ sources: [] }, null, 2));
}

const reg = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
if (!Array.isArray(reg.sources)) reg.sources = [];

for (const spec of specs) {
  const now = nowIso();
  const idx = reg.sources.findIndex(spec.match);
  if (idx === -1) {
    reg.sources.push({ id: genId(), ...spec.source, createdAt: now, updatedAt: now, lastRun: null });
    console.log(`inserted: ${spec.source.name} (${period})`);
  } else {
    reg.sources[idx] = {
      ...reg.sources[idx],
      ...spec.source,
      id: reg.sources[idx].id,
      createdAt: reg.sources[idx].createdAt || now,
      updatedAt: now,
    };
    console.log(`updated: ${reg.sources[idx].name} (${period})`);
  }
}

// The SO/No Project queries now live inside Monthly Margins; a standalone
// distribution source would double-run them.
const redundant = reg.sources.filter(
  (s) =>
    /IVSDistributionMargins/i.test(s.targetTable || '') &&
    !/monthly margins|check|totals/i.test(s.name || ''),
);
for (const s of redundant) {
  console.log(`note: "${s.name}" is now redundant (its queries run inside IVS - Monthly Margins). Disable or delete it.`);
}

fs.writeFileSync(registryPath, JSON.stringify(reg, null, 2));
console.log(`Wrote ${registryPath}`);
