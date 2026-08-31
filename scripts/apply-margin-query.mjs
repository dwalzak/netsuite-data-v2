#!/usr/bin/env node
// Replace the live IVS margin SuiteQL sources with the queries/ files.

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

const replacements = [
  {
    file: 'ivs-project-margins.sql',
    match: (s) =>
      /IVSProjectMargins/i.test(s.targetTable || '') || /project margins/i.test(s.name || ''),
    label: 'project margins',
  },
  {
    file: 'ivs-distribution-margins.sql',
    match: (s) =>
      /IVSDistributionMargins/i.test(s.targetTable || '') || /distribution/i.test(s.name || ''),
    label: 'distribution margins',
  },
];

if (!fs.existsSync(registryPath)) {
  console.error(`No registry at ${registryPath}`);
  process.exit(1);
}

const reg = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
if (!Array.isArray(reg.sources)) {
  console.error('sources.json has no sources array');
  process.exit(1);
}

for (const spec of replacements) {
  const hits = reg.sources.filter(spec.match);
  if (hits.length === 0) {
    console.log(`skip ${spec.label}: no matching source`);
    continue;
  }
  const sql = loadSql(spec.file);
  for (const s of hits) {
    s.query = sql;
    s.updatedAt = nowIso();
    console.log(`updated ${s.name} -> ${s.targetTable} from ${spec.file}`);
  }
}

const leftover = (reg.sources || []).filter((s) => /no project/i.test(s.name || ''));
if (leftover.length) {
  console.log(
    `Note: ${leftover.map((s) => s.name).join(', ')} still exist. The No Project row is now inside the main queries; you can turn those extra sources off.`,
  );
}

fs.writeFileSync(registryPath, JSON.stringify(reg, null, 2));
console.log(`Wrote ${registryPath}`);
