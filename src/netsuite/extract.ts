import path from 'node:path';
import type { Page } from 'playwright';
import { PATHS } from '../config';
import type { Source } from '../types';
import type { ExtractResult } from './result';
import { extractSavedSearch, resultsUrl } from './extractSavedSearch';
import { extractStandardReport, reportUrl } from './extractStandardReport';
import { extractSuiteQL, suiteqlUrl } from './extractSuiteQL';
import { extractWorkbook, workbookUrl } from './extractWorkbook';

export function sourceUrl(source: Source): string {
  if (source.type === 'suiteql') return suiteqlUrl(source);
  if (source.type === 'savedSearch') return resultsUrl(source.netsuiteId!);
  if (source.type === 'report') return reportUrl(source.netsuiteId!);
  return workbookUrl(source.netsuiteId!, source.type);
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export async function extract(
  page: Page,
  source: Source,
  opts: { suffix?: string } = {},
): Promise<ExtractResult> {
  const tag = opts.suffix ? `_${opts.suffix}` : '';
  const file = path.join(PATHS.rawData, `${source.id}${tag}_${timestamp()}.csv`);
  if (source.type === 'suiteql') return extractSuiteQL(page, source, file);
  if (source.type === 'savedSearch') return extractSavedSearch(page, source, file);
  if (source.type === 'report') return extractStandardReport(page, source, file);
  return extractWorkbook(page, source, file);
}

export type { ExtractResult } from './result';
