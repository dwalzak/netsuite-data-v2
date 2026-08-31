#!/usr/bin/env node
// Upsert the IVS margin sources (with their No Project extra queries) into
// config/sources.json. Point NSDATA_HOME at the app's data folder to hit a
// live install; default is the repo checkout.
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

const specs = [
  {
    match: (s) =>
      /IVSProjectMargins/i.test(s.targetTable || '') && !/check|totals/i.test(s.name || ''),
    source: {
      name: 'IVS - Project Margins',
      type: 'suiteql',
      query: loadSql('ivs-project-margins.sql'),
      netsuiteId: '',
      scriptId: null,
      deployId: null,
      targetTable: 'dbo.IVSProjectMargins',
      primaryKeys: ['id', 'period_name'],
      enabled: true,
      schedule: null,
      incremental: null,
      notes: 'Jobs + No Project row. 502900 stays in COGS so tabs tie to IS by location (cr=754).',
      stripSubtotal: false,
      skipNullKeys: false,
      roleId: '1581',
      period,
      extraQueries: [
        {
          query: loadSql('ivs-no-project-shops.sql'),
          targetTable: 'dbo.IVSProjectMargins',
          primaryKeys: ['id', 'period_name'],
        },
      ],
    },
  },
  {
    match: (s) =>
      /IVSDistributionMargins/i.test(s.targetTable || '') && !/check|totals/i.test(s.name || ''),
    source: {
      name: 'IVS - Distribution Margins',
      type: 'suiteql',
      query: loadSql('ivs-distribution-margins.sql'),
      netsuiteId: '',
      scriptId: null,
      deployId: null,
      targetTable: 'dbo.IVSDistributionMargins',
      primaryKeys: ['id', 'period_name'],
      enabled: true,
      schedule: null,
      incremental: null,
      notes: 'Sales orders + No Project row for 60/70.',
      stripSubtotal: false,
      skipNullKeys: false,
      roleId: '1581',
      period,
      extraQueries: [
        {
          query: loadSql('ivs-no-project-distribution.sql'),
          targetTable: 'dbo.IVSDistributionMargins',
          primaryKeys: ['id', 'period_name'],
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
      notes: 'Income/COGS/GP per location, same accounts as report 754. Compare to SUM(month_*) on the margin tables.',
      stripSubtotal: false,
      skipNullKeys: false,
      roleId: '1581',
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

fs.writeFileSync(registryPath, JSON.stringify(reg, null, 2));
console.log(`Wrote ${registryPath}`);
