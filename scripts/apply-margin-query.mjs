#!/usr/bin/env node
// Upsert the IVS No Project SuiteQL sources into the live Source Manager registry.

import fs from 'node:fs';
import path from 'node:path';

const root = process.env.NSDATA_HOME ? path.resolve(process.env.NSDATA_HOME) : process.cwd();
const registryPath = path.join(root, 'config', 'sources.json');
const queriesDir = path.join(process.cwd(), 'queries');

const periodArg = process.argv.find((a, i) => process.argv[i - 1] === '--period');
const period = periodArg || process.env.MARGIN_PERIOD || 'Aug 2026';

function loadSql(file) {
  const raw = fs.readFileSync(path.join(queriesDir, file), 'utf8');
  return raw.replace(/ap\.periodname = '[^']+'/g, `ap.periodname = '${period.replace(/'/g, "''")}'`);
}

function nowIso() {
  return new Date().toISOString();
}

function upsert(sources, spec) {
  const idx = sources.findIndex(
    (s) => s.name === spec.name || (s.id && s.id === spec.id),
  );
  const now = nowIso();
  if (idx === -1) {
    sources.push({
      ...spec,
      createdAt: now,
      updatedAt: now,
      lastRun: null,
    });
    return 'inserted';
  }
  sources[idx] = {
    ...sources[idx],
    ...spec,
    createdAt: sources[idx].createdAt || now,
    updatedAt: now,
  };
  return 'updated';
}

if (!fs.existsSync(registryPath)) {
  fs.mkdirSync(path.dirname(registryPath), { recursive: true });
  fs.writeFileSync(registryPath, JSON.stringify({ sources: [] }, null, 2));
}

const reg = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
if (!Array.isArray(reg.sources)) reg.sources = [];

const specs = [
  {
    id: 'src_ivs_np_shops',
    name: 'IVS - No Project shops',
    type: 'suiteql',
    query: loadSql('ivs-no-project-shops.sql'),
    targetTable: 'dbo.IVSProjectMargins',
    primaryKeys: ['id', 'period_name'],
    enabled: true,
    schedule: null,
    incremental: null,
    notes:
      'Month-only leftover Income/COGS (including 502900) with no job. All-time blank. Ties to IS by location.',
    stripSubtotal: false,
    skipNullKeys: false,
    roleId: null,
    scriptId: null,
    deployId: null,
  },
  {
    id: 'src_ivs_np_dist',
    name: 'IVS - No Project distribution',
    type: 'suiteql',
    query: loadSql('ivs-no-project-distribution.sql'),
    targetTable: 'dbo.IVSDistributionMargins',
    primaryKeys: ['id', 'period_name'],
    enabled: true,
    schedule: null,
    incremental: null,
    notes:
      'Month-only leftover Income/COGS with no job and no SO. All-time blank.',
    stripSubtotal: false,
    skipNullKeys: false,
    roleId: null,
    scriptId: null,
    deployId: null,
  },
];

for (const spec of specs) {
  const act = upsert(reg.sources, spec);
  console.log(`${act}: ${spec.name} -> ${spec.targetTable} (${period})`);
}

const existing = reg.sources.filter((s) =>
  /project margins|distribution margins/i.test(s.name || ''),
);
for (const s of existing) {
  const q = s.query || '';
  if (/502900/.test(q) && /not\s+in|<>|!=|not\s+like/i.test(q)) {
    console.log(
      `Check ${s.name}: the SuiteQL still mentions 502900 with an exclusion. Remove that filter so job-coded absorption is not dropped.`,
    );
  }
}

fs.writeFileSync(registryPath, JSON.stringify(reg, null, 2));
console.log(`Wrote ${registryPath}`);
console.log('Open Source Manager and Run the two "IVS - No Project" sources.');
