# IVS Monthly Margins ↔ Income Statement

The app ships with these sources already configured in
`config/sources.json` (period **Aug 2026**, role 1581, keys
`id, period_name`):

| Source in the app | Queries | Table |
| --- | --- | --- |
| IVS - Project Margins | `ivs-project-margins.sql` + extra `ivs-no-project-shops.sql` | `dbo.IVSProjectMargins` |
| IVS - Distribution Margins | `ivs-distribution-margins.sql` + extra `ivs-no-project-distribution.sql` | `dbo.IVSDistributionMargins` |
| IVS - IS by Location check | `ivs-location-is-totals.sql` | `dbo.IVSLocationISTotals` |
| IVS - Service Closed Projects | `ivs-service-closed-projects.sql` | `dbo.IVSServiceClosedProjects` |
| IVS - Distribution Closed Projects | `ivs-distribution-closed-projects.sql` | `dbo.IVSDistributionClosedProjects` |

What changed vs the old live queries:

1. Every `acctnumber <> '502900'` filter is removed — WIP Labor Absorption
   stays in month COGS, matching Income Statement by Location (`cr=754`).
2. A **No Project** row per location (ids `-10 -20 -50 -60 -70`): leftover
   4xxxx / 5xxxx / GRNI at the location that is on no job (shops) or no SO
   link (Dist/Recond). Month columns only; all-time NULL. SuiteQL rejects
   `UNION ALL` here, so it runs as an *additional query* on the same source.
3. `{{period}}` is filled from the source's **Period** field. Roll the month
   by editing Period on each source, or:

```
npm run apply-margin-query -- --period "Sep 2026"
```

That upserts the monthly + IS sources into `config/sources.json` (set `NSDATA_HOME`
to target an installed app's data folder). Closed-project sources (no period):

```
npm run apply-margin-query -- --closed-only
```

Those two tables are all-time closed jobs / closed Dist-Recon SOs. Same
identity columns and cost split as the monthly tables; no `period_name`
and no `month_*` columns. Keys are `id, location_name`.

Cost split: Product = `501%` except `501200`. Labor = `501200`,
`502100`, `502200`, `502300`, `502400`, `502800`, `502810`, `502999`.
`502900` is the WIP Absorption row only, not on the job.

The check source ties out: per location, `income` / `cogs` / `gross_profit`
should equal report 754, and `SUM(month_revenue)` / `SUM(month_cost)` on the
margin tables should match it. Item Receipts stay in COGS. `- No Location -`
and Home Office are IS-only. `cogs_ex_item_receipts` is diagnostic only.

Workbook changes for the new row: `scripts/excel/monthlymargins-no-project.md`.
