import { z } from 'zod';

export const SourceTypeSchema = z.enum(['suiteql', 'savedSearch', 'dataset', 'report', 'workbook']);
export type SourceType = z.infer<typeof SourceTypeSchema>;

export const IncrementalSchema = z
  .object({
    column: z.string().min(1),
    lookbackDays: z.number().int().nonnegative().optional(),
  })
  .nullable()
  .optional();

export const LastRunSchema = z
  .object({
    at: z.string(),
    status: z.enum(['success', 'error', 'running']),
    rowCount: z.number().int().optional(),
    durationMs: z.number().int().optional(),
    message: z.string().optional(),
  })
  .nullable()
  .optional();

function validateSource(
  source: {
    type: SourceType;
    query?: string;
    netsuiteId?: string;
    extraQuery?: string;
    extraTargetTable?: string;
  },
  ctx: z.RefinementCtx,
): void {
  const field = source.type === 'suiteql' ? 'query' : 'netsuiteId';
  if (!source[field]?.trim()) {
    ctx.addIssue({ code: 'custom', path: [field], message: `${field} is required for ${source.type}` });
  }
  if (source.type === 'suiteql' && source.extraQuery?.trim() && !source.extraTargetTable?.trim()) {
    ctx.addIssue({
      code: 'custom',
      path: ['extraTargetTable'],
      message: 'Second SuiteQL query needs a target table.',
    });
  }
}

const SourceFields = {
  name: z.string().min(1),
  type: SourceTypeSchema.default('suiteql'),
  query: z.string().optional(),
  extraQuery: z.string().optional(),
  extraTargetTable: z.string().optional(),
  extraPrimaryKeys: z.array(z.string().min(1)).optional(),
  period: z.string().optional(),
  netsuiteId: z.string().optional(),
  scriptId: z.string().nullable().optional(),
  deployId: z.string().nullable().optional(),
  targetTable: z.string().min(1),
  primaryKeys: z.array(z.string().min(1)).default([]),
  enabled: z.boolean().default(true),
  schedule: z.string().nullable().optional(),
  incremental: IncrementalSchema,
  notes: z.string().optional(),
  stripSubtotal: z.boolean().default(false),
  skipNullKeys: z.boolean().default(false),
  roleId: z.string().nullable().optional(),
};

export const SourceSchema = z
  .object({
    id: z.string().min(1),
    ...SourceFields,
    createdAt: z.string(),
    updatedAt: z.string(),
    lastRun: LastRunSchema,
  })
  .superRefine(validateSource);
export type Source = z.infer<typeof SourceSchema>;

export const RegistrySchema = z.object({
  sources: z.array(SourceSchema).default([]),
});
export type Registry = z.infer<typeof RegistrySchema>;

export const SourceInputSchema = z.object(SourceFields).superRefine(validateSource);
export type SourceInput = z.infer<typeof SourceInputSchema>;
export const SourceUpdateSchema = z.object(SourceFields).partial();
export type SourceUpdate = z.infer<typeof SourceUpdateSchema>;