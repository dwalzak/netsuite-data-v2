import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nsdata-v2-types-'));
process.env.NSDATA_HOME = home;
fs.mkdirSync(path.join(home, 'config'), { recursive: true });
fs.writeFileSync(path.join(home, 'config', 'settings.json'), JSON.stringify({ netsuite: { accountId: '1234567' } }));

const { SourceInputSchema, SourceSchema } = await import('../src/types');
const { sourceUrl } = await import('../src/netsuite/extract');
const now = new Date().toISOString();
const common = { name: 'Test', targetTable: 'dbo.test', primaryKeys: [], enabled: true };
const inputs = [
  { ...common, type: 'suiteql', query: 'SELECT id FROM account' },
  { ...common, type: 'savedSearch', netsuiteId: '123' },
  { ...common, type: 'dataset', netsuiteId: '456' },
  { ...common, type: 'report', netsuiteId: '789' },
  { ...common, type: 'workbook', netsuiteId: 'https://1234567.app.netsuite.com/app/common/report/report.nl?workbook=321' },
] as const;
const expected = ['scriptlet.nl', 'searchresults.nl', 'dataset.nl', 'reportrunner.nl', 'report.nl?workbook=321'];
for (const [index, input] of inputs.entries()) {
  const parsed = SourceInputSchema.parse(input);
  const source = SourceSchema.parse({ ...parsed, id: `src_${index}`, createdAt: now, updatedAt: now, lastRun: null });
  assert.match(sourceUrl(source), new RegExp(expected[index].replace(/[.?]/g, '\\$&')));
}
assert.equal(SourceInputSchema.safeParse({ ...common, type: 'suiteql' }).success, false);
assert.equal(SourceInputSchema.safeParse({ ...common, type: 'savedSearch' }).success, false);
console.log('SOURCE_TYPES_OK');
fs.rmSync(home, { recursive: true, force: true });
