# IVS Monthly Margins ↔ Income Statement

SuiteQL will not run the job/SO query `UNION ALL` the No Project row
(`Invalid or unsupported search`). Use **four** sources. Same keys:
`id, period_name`. `{{period}}` is unchanged.

| File | Source | Table |
| --- | --- | --- |
| `ivs-project-margins.sql` | IVS - Project Margins (replace) | `dbo.IVSProjectMargins` |
| `ivs-no-project-shops.sql` | IVS - No Project shops (new) | `dbo.IVSProjectMargins` |
| `ivs-distribution-margins.sql` | Distribution (replace) | `dbo.IVSDistributionMargins` |
| `ivs-no-project-distribution.sql` | IVS - No Project distribution (new) | `dbo.IVSDistributionMargins` |

Job/SO queries are the live ones with every `acctnumber <> '502900'` removed.
No Project rows use ids `-10` `-20` `-50` `-60` `-70`, month amounts only,
all-time NULL. 502900 on a line with no job lands on No Project.
