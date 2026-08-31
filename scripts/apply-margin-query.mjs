#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.env.NSDATA_HOME ? path.resolve(process.env.NSDATA_HOME) : process.cwd();
const registryPath = path.join(root, 'config', 'sources.json');
const queriesDir = path.join(process.cwd(), 'queries');

function loadSql(file) {
  return fs.readFileSync(path.join(queriesDir, file), 'utf8');
}

function nowIso() {
  return new Date().toISOString();
}

function upsert(sources, spec) {
  const idx = sources.findIndex((s) => spec.match(s));
  const now = nowIso();
  if (idx === -1) {
    sources.push({ ...spec.source, createdAt: now, updatedAt: now, lastRun: null });
    return 'inserted';
  }
  sources[idx] = {
    ...sources[idx],
    query: spec.source.query,
    targetTable: spec.source.targetTable,
    primaryKeys: spec.source.primaryKeys,
    updatedAt: now,
  };
  return 'updated';
}

if (!fs.existsSync(registryPath)) {
  console.error(`No registry at ${registryPath}`);
  process.exit(1);
}

const reg = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
if (!Array.isArray(reg.sources)) reg.sources = [];

const specs = [
  {
    match: (s) => /IVSProjectMargins/i.test(s.targetTable || '') && !/no project/i.test(s.name || ''),
    source: {
      id: 'src_ivs_project_margins',
      name: 'IVS - Project Margins',
      type: 'suiteql',
      query: loadSql('ivs-project-margins.sql'),
      targetTable: 'dbo.IVSProjectMargins',
      primaryKeys: ['id', 'period_name'],
      enabled: true,
    },
  },
  {
    match: (s) => /no project shops/i.test(s.name || ''),
    source: {
      id: 'src_ivs_np_shops',
      name: 'IVS - No Project shops',
      type: 'suiteql',
      query: loadSql('ivs-no-project-shops.sql'),
      targetTable: 'dbo.IVSProjectMargins',
      primaryKeys: ['id', 'period_name'],
      enabled: true,
    },
  },
  {
    match: (s) => /IVSDistributionMargins/i.test(s.targetTable || '') && !/no project/i.test(s.name || ''),
    source: {
      id: 'src_ivs_dist_margins',
      name: 'IVS - Distribution Margins',
      type: 'suiteql',
      query: loadSql('ivs-distribution-margins.sql'),
      targetTable: 'dbo.IVSDistributionMargins',
      primaryKeys: ['id', 'period_name'],
      enabled: true,
    },
  },
  {
    match: (s) => /no project distribution/i.test(s.name || ''),
    source: {
      id: 'src_ivs_np_dist',
      name: 'IVS - No Project distribution',
      type: 'suiteql',
      query: loadSql('ivs-no-project-distribution.sql'),
      targetTable: 'dbo.IVSDistributionMargins',
      primaryKeys: ['id', 'period_name'],
      enabled: true,
    },
  },
];

for (const spec of specs) {
  console.log(`${upsert(reg.sources, spec)}: ${spec.source.name}`);
}

fs.writeFileSync(registryPath, JSON.stringify(reg, null, 2));
console.log(`Wrote ${registryPath}`);
