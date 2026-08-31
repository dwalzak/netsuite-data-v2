# IVS Monthly Margins ↔ Income Statement

These **replace** the two SuiteQL sources already in Source Manager.
`{{period}}` stays — the app fills it (e.g. `Aug 2026`).

| File | Source | Table |
| --- | --- | --- |
| `ivs-project-margins.sql` | IVS - Project Margins | `dbo.IVSProjectMargins` |
| `ivs-distribution-margins.sql` | Distribution / Recond | `dbo.IVSDistributionMargins` |

What changed vs the live queries:

1. **502900** is no longer excluded. Shop WIP Labor Absorption is on the IS and in month COGS.
2. **No Project** row per location (`NP-10` … `NP-70`): leftover 4xxxx / 5xxxx / GRNI at that location that is not on a job (shops) or not linked to a sales order (Dist/Recond). Month columns only; all-time is NULL.
3. ItemRcpt is still out of COGS. GRNI `239000` fallback is unchanged.
4. No `ORDER BY` — SuiteQL rejects `ORDER BY project_number` after `UNION ALL`.

Optional `ivs-location-is-totals.sql` is a location P&L check against report `cr=754`.
