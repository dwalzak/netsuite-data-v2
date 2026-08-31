import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PATHS, ensureDirs } from './config';
import {
  Registry,
  RegistrySchema,
  Source,
  SourceSchema,
  SourceInput,
  SourceInputSchema,
} from './types';

function nowIso(): string {
  return new Date().toISOString();
}

function genId(): string {
  return 'src_' + randomUUID().replace(/-/g, '').slice(0, 10);
}

/** Read + validate the registry, creating an empty one on first use. */
export function loadRegistry(): Registry {
  ensureDirs();
  if (!fs.existsSync(PATHS.registry)) {
    const empty: Registry = { sources: [] };
    saveRegistry(empty);
    return empty;
  }
  const raw = JSON.parse(fs.readFileSync(PATHS.registry, 'utf8'));
  return RegistrySchema.parse(raw);
}

function saveRegistry(reg: Registry): void {
  ensureDirs();
  const tmp = PATHS.registry + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2));
  fs.renameSync(tmp, PATHS.registry);
}

export function listSources(): Source[] {
  return loadRegistry().sources;
}

export function getSource(id: string): Source | undefined {
  return loadRegistry().sources.find((s) => s.id === id);
}

export function addSource(input: SourceInput): Source {
  const data = SourceInputSchema.parse(input);
  const reg = loadRegistry();
  const now = nowIso();
  const source: Source = {
    id: genId(),
    name: data.name,
    type: data.type,
    query: data.query,
    extraQuery: data.extraQuery,
    extraTargetTable: data.extraTargetTable,
    extraPrimaryKeys: data.extraPrimaryKeys,
    period: data.period,
    netsuiteId: data.netsuiteId,
    scriptId: data.scriptId ?? null,
    deployId: data.deployId ?? null,
    targetTable: data.targetTable,
    primaryKeys: data.primaryKeys ?? [],
    enabled: data.enabled ?? true,
    schedule: data.schedule ?? null,
    incremental: data.incremental ?? null,
    notes: data.notes,
    stripSubtotal: data.stripSubtotal ?? false,
    skipNullKeys: data.skipNullKeys ?? false,
    roleId: data.roleId ?? null,
    createdAt: now,
    updatedAt: now,
    lastRun: null,
  };
  reg.sources.push(source);
  saveRegistry(reg);
  return source;
}

export function updateSource(id: string, input: Partial<SourceInput>): Source {
  const reg = loadRegistry();
  const idx = reg.sources.findIndex((s) => s.id === id);
  if (idx === -1) throw new Error(`Source ${id} not found`);
  const merged = { ...reg.sources[idx], ...input, updatedAt: nowIso() };
  const validated = SourceSchema.parse(merged);
  reg.sources[idx] = validated;
  saveRegistry(reg);
  return validated;
}

export function removeSource(id: string): void {
  const reg = loadRegistry();
  const before = reg.sources.length;
  reg.sources = reg.sources.filter((s) => s.id !== id);
  if (reg.sources.length === before) throw new Error(`Source ${id} not found`);
  saveRegistry(reg);
}

export function setLastRun(id: string, lastRun: Source['lastRun']): void {
  const reg = loadRegistry();
  const idx = reg.sources.findIndex((s) => s.id === id);
  if (idx === -1) return;
  reg.sources[idx].lastRun = lastRun;
  reg.sources[idx].updatedAt = nowIso();
  saveRegistry(reg);
}

/** Clear leftover "running" rows left behind when the app was killed mid-import. */
export function markInterruptedRuns(): number {
  const reg = loadRegistry();
  let n = 0;
  const at = nowIso();
  for (const s of reg.sources) {
    if (s.lastRun?.status === 'running') {
      s.lastRun = {
        at,
        status: 'error',
        message: 'Run was interrupted (app closed or previous import never finished).',
      };
      s.updatedAt = at;
      n++;
    }
  }
  if (n) saveRegistry(reg);
  return n;
}
