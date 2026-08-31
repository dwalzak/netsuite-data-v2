import assert from 'node:assert/strict';
import {
  applySuiteQLPeriod,
  inferPhysicalKey,
  keysetSuiteQL,
  lastKeyInCsv,
  mergeCsvPages,
  shouldPageSuiteQL,
  suiteqlParts,
} from '../src/netsuite/extractSuiteQL';

assert.equal(
  inferPhysicalKey('transactionLine.uniquekey AS Unique_Key /*x*/', 'Unique_Key'),
  'transactionLine.uniquekey',
);

const src = 'SELECT transactionLine.uniquekey AS Unique_Key FROM t WHERE p = 1';
const first = keysetSuiteQL(src, 'Unique_Key', null);
assert.match(first, /ORDER BY transactionLine\.uniquekey/);
assert.match(first, /FETCH NEXT 5000 ROWS ONLY/);
assert.doesNotMatch(first, /SELECT \* FROM/);
assert.doesNotMatch(first, /OFFSET/i);

const next = keysetSuiteQL(src, 'Unique_Key', '10781074');
assert.match(next, /AND transactionLine\.uniquekey > 10781074/);
assert.doesNotMatch(next, /SELECT \* FROM/);

const simple = keysetSuiteQL('SELECT id AS Unique_Key FROM transaction', 'Unique_Key', '5');
assert.match(simple, /WHERE Unique_Key > 5/);

const merged = mergeCsvPages('h\na\n', 'h\nb\nc\n');
assert.equal(merged.trim(), 'h\na\nb\nc');
assert.equal(lastKeyInCsv('Unique_Key,x\n1,a\n9,b\n', 'Unique_Key'), '9');

const withOrder = keysetSuiteQL(`${src} ORDER BY transactionLine.uniquekey`, 'Unique_Key', null);
assert.equal((withOrder.match(/\bORDER BY\b/gi) || []).length, 1);

assert.equal(shouldPageSuiteQL(src), true);
assert.equal(
  shouldPageSuiteQL('SELECT x.id FROM (SELECT j.id FROM job j WHERE j.id = 1) x ORDER BY x.id'),
  false,
);
assert.equal(
  applySuiteQLPeriod("WHERE ap.periodname = '{{period}}'", 'Aug 2026'),
  "WHERE ap.periodname = 'Aug 2026'",
);
assert.equal(applySuiteQLPeriod('SELECT 1', 'Aug 2026'), 'SELECT 1');
assert.throws(() => applySuiteQLPeriod("p = '{{period}}'", ''), /Set the period/);
assert.throws(() => applySuiteQLPeriod("p = '{{period}}'", '8/1/2026'), /look like Aug 2026/);

const one = suiteqlParts({
  query: 'SELECT 1',
  targetTable: 'dbo.IVSProjectMargins',
  primaryKeys: ['id', 'period_name'],
});
assert.equal(one.length, 1);
assert.equal(one[0].targetTable, 'dbo.IVSProjectMargins');

const two = suiteqlParts({
  query: 'SELECT 1',
  targetTable: 'dbo.IVSProjectMargins',
  primaryKeys: ['id', 'period_name'],
  extraQuery: 'SELECT 2',
  extraTargetTable: 'dbo.IVSDistributionMargins',
  extraPrimaryKeys: undefined,
});
assert.equal(two.length, 2);
assert.equal(two[1].targetTable, 'dbo.IVSDistributionMargins');
assert.deepEqual(two[1].primaryKeys, ['id', 'period_name']);
assert.throws(
  () =>
    suiteqlParts({
      query: 'SELECT 1',
      targetTable: 'dbo.A',
      primaryKeys: ['id'],
      extraQuery: 'SELECT 2',
    }),
  /target table/,
);
console.log('ok');
