# IVS Monthly Margins ↔ Income Statement

Finance ties **Monthly Margins** to NetSuite **Income Statement by Location**
(`reportrunner.nl?cr=754`). Two rules from that meeting:

1. **No Project row** on each location tab — month revenue and COGS that posted
   to the location but not to a job (shops) or sales order (Distribution /
   Recond). All-time columns on that row stay empty.
2. **502900 WIP Labor Absorption** stays in COGS. It is on the income statement
   (Aug 2026 shops: about ($65,728) Bastrop, ($66,942) Cleveland, ($277,618)
   Mobile). Do not exclude it.

Job / SO rows stay on the existing **IVS - Project Margins** SuiteQL. These
queries only add the leftover month line (and a location-total check).

| File | Loads into | Rows |
| --- | --- | --- |
| `ivs-no-project-shops.sql` | `dbo.IVSProjectMargins` | `No Project` for 10 / 20 / 50 |
| `ivs-no-project-distribution.sql` | `dbo.IVSDistributionMargins` | `No Project` for 60 / 70 |
| `ivs-location-is-totals.sql` | `dbo.IVSLocationISTotals` (optional) | Location income / COGS / GP / 502900 |

Keys for the No Project sources: `id, period_name` (`NP-10`, `NP-20`, …).

## On the machine that runs Source Manager

```
npm run apply-margin-query
```

That upserts the two No Project sources into `config/sources.json` (or
`$NSDATA_HOME/config/sources.json`). Then **Run** them. Or paste each `.sql`
into a new SuiteQL source by hand.

Change `'Aug 2026'` in each file when the month rolls — or pass it in:

```
npm run apply-margin-query -- --period "Sep 2026"
```

## 502900 on the existing Project Margins query

If that SuiteQL has `acctnumber <> '502900'` (or a NOT IN list), delete that
filter so any job-coded 502900 is not dropped. Location-level 502900 with no
job lands on **No Project** either way.

## Tie-out

After both the job extract and the No Project extract:

`SUM(month_revenue)` and `SUM(month_cost)` by `location_name` on the margin
tables should match Income / Cost of Sales / Gross Profit on report 754 for
that location. `- No Location -` and `99 - Home Office` stay off the location
tabs; they are on the income statement only.
