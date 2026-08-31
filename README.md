# netsuite-data-v2

Headless extractor for **Oracle NetSuite** that exports **SuiteQL queries, Saved
Searches, Datasets, Reports, and Workbooks** and loads the results into **SQL
Server** — ready for Excel, Power BI, or direct SQL. A local web page manages all
source types in one place.

This is a sibling to the original `netsuite-data` app, which remains untouched
as a fallback.

## Why this approach

Simple Connect / Basic-Auth REST calls to NetSuite's SuiteQL REST endpoint
return `401` for this role/integration. The SuiteQL Query Tool and NetSuite's
Saved Search, Dataset, Report, and Workbook exports require a real browser
session. This tool drives those authenticated web surfaces, captures their CSV
exports, and loads the results into your database. You log in once; everything
after that runs headless.

## How it works

```
NetSuite (SuiteQL / Searches / Analytics / Reports) ──Playwright──▶ CSV ──loader──▶ SQL Server
        ▲                                                                  ▲
        └── one-time login (session saved to auth/state.json)             └── system of record
```

- **Extractors** — reuse your saved session and dispatch by source type: SuiteQL
  Query Tool, Saved Search results, Dataset, Report, or Workbook export.
- **Role switching** — each source can specify a `roleId` (e.g. `1581`); the app
  switches to that role before running it, so you can pull from either subsidiary role.
- **Loader** — stages each CSV and `MERGE`s into the target table by your chosen keys
  (idempotent); with no keys it full-replaces. New columns are added automatically.
- **Manager** — local web page (`npm run serve`) to manage queries + run on demand.
- **Scheduler** — per-source cron while the server runs, plus a Task Scheduler wrapper.

## Prerequisites

- Node.js (installed) and your existing SQL Server.
- A NetSuite role that can access the SuiteQL Query Tool Suitelet (script `3850`,
  deploy `1` by default — confirm/override under Settings if yours differ).

## Setup

```sh
npm install
npx playwright install chromium      # one-time browser download (already done)
cp .env.example .env                 # then edit .env (see below)
```

Fill in `.env`:

- `NETSUITE_ACCOUNT_ID` — Setup > Company > Company Information (e.g. `1234567` or `1234567_SB1`).
- `NETSUITE_EMAIL` — your login email (pre-fills the form).
- `NETSUITE_PASSWORD` — *optional*; set it only for unattended scheduled runs.
- `SUITEQL_SCRIPT_ID` / `SUITEQL_DEPLOY_ID` — the SuiteQL Query Tool Suitelet's script/deploy
  ids (default `3850`/`1`); can also be set/overridden per-source in the UI.
- `SQL_SERVER` / `SQL_INSTANCE` / `SQL_DATABASE` — your SQL Server.
- `SQL_AUTH` — `sql` (SQL login + `SQL_USER`/`SQL_PASSWORD`), `ntlm` (Windows domain creds), or
  `trusted` (current Windows user — needs `npm i msnodesqlv8`).

## Bringing it live (first run)

1. **Sign in once:** `npm run login` — a browser opens; enter your credentials, complete 2FA,
   and **tick "Trust this device"**. Return to the terminal and press Enter to save the session.
2. **Start the manager:** `npm run serve`, then open <http://localhost:4747>.
3. **Add a source** (+ Add source):
   - Choose SuiteQL, Saved Search, Dataset, Report, or Workbook.
   - For SuiteQL, paste the query. For other types, enter the internal ID or paste the full NetSuite URL.
   - `Role id` (optional) — switch to a specific role before running (e.g. `1581`).
   - `Target SQL table` = e.g. `dbo.transaction_lines` (created automatically if missing).
   - `Primary key column(s)` = the column(s) that uniquely identify a row so re-runs upsert
     instead of duplicating. Leave blank to full-replace the table each run.
4. **Run it** (Run button). Watch the row's status go running → success, and confirm rows land in SQL.
5. **Re-run** to confirm it's idempotent (updates, not duplicates).

## How loading works

- Each run writes a raw CSV to `data/raw/` (audit copy), bulk-loads it to a `*__stg` staging table,
  then `MERGE`s into the target on your primary keys (insert new + update matched). No keys → `TRUNCATE` + insert.
- All columns are created as `NVARCHAR` (keys `NVARCHAR(450)`, others `NVARCHAR(MAX)`). A `_loaded_at`
  timestamp is stamped on every row. If a later export has **new** columns, they're added automatically.
- Column names are sanitised to safe SQL identifiers (spaces/punctuation → `_`).

## IVS Monthly Margins (Income Statement tie-out)

Finance matches location tabs to NetSuite **Income Statement by Location**
(report `cr=754`). Each location tab needs a **No Project** month-only row for
revenue/COGS that never hit a job or SO, and **502900 WIP Labor Absorption**
stays in COGS.

Queries and apply steps: [`queries/README.md`](queries/README.md).

```
npm run apply-margin-query -- --period "Aug 2026"
```

## Connecting Excel / Power BI

Point them at the SQL tables (SQL is the hub):

- **Power BI Desktop:** Get Data → SQL Server → server `SQL_SERVER\SQL_INSTANCE`, your database → pick tables.
- **Excel:** Data → Get Data → From Database → From SQL Server Database.

## Scheduling

- **While the manager runs:** set a **cron expression** on a source (e.g. `0 6 * * *` = daily 6am).
  `npm run serve` honours it in-process.
- **Unattended (survives logoff/reboot):** point **Windows Task Scheduler** at `scripts/run-all.ps1`
  (requires `NETSUITE_PASSWORD` in `.env` so it can re-login). Quick create:

  ```powershell
  schtasks /Create /TN "NetSuite Data v2 - daily" /SC DAILY /ST 06:00 ^
    /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"C:\Users\DanielWalzak\netsuite-data-v2\scripts\run-all.ps1\""
  ```

  Output is logged to `data/scheduled-run.log`.

## Calibrating the SuiteQL extractor

The SuiteQL Query Tool's "Export Results" control and CSV-choice submenu vary by tenant
customization, so `src/netsuite/extractSuiteQL.ts` ships with best-guess selectors. To
calibrate: add a source, run it, and if it fails to find the Export button, run
`npm run inspect -- <sourceId>` to dump candidate export-related DOM elements + a screenshot
to `data/`, then adjust the selector lists in `extractSuiteQL.ts` to match.

## Commands

| Command | What it does |
| --- | --- |
| `npm run login` | Sign in once in a browser and save the session |
| `npm run serve` | Start the local management web UI (+ in-app scheduler) |
| `npm run list` | List configured sources (terminal) |
| `npm run run -- <id>` | Extract + load one source |
| `npm run run-all` | Extract + load all enabled sources |
| `npm run inspect -- <id>` | Dump DOM/screenshot for calibrating selectors |
| `npm run typecheck` | TypeScript check |

## Security notes

- `.env` and `auth/` are gitignored — they hold your credentials and live session.
- `NETSUITE_PASSWORD` is optional; set it only for fully-unattended runs.
- Prefer a dedicated, least-privilege NetSuite role for automation.
- The session/trusted-device cookie eventually expires; when it does, re-run `npm run login`.

## Status

- [x] Project scaffold, config, and multi-source registry
- [x] One-time interactive login (session capture) — shared with v1's session infra
- [x] Session reuse + headless re-login
- [x] Role switching per source (e.g. role `1581`)
- [x] SuiteQL, Saved Search, Dataset, Report, and Workbook extractors
- [x] SQL Server loader (staging + MERGE, additive columns)
- [x] Extract→load pipeline + CLI
- [x] Management web UI for all source types
- [x] Scheduling (in-app cron + Task Scheduler)
- [ ] End-to-end validation against your NetSuite account + SQL Server

## Troubleshooting

- **"NetSuite session is expired or missing"** → run `npm run login` again.
- **Login selectors not found** → NetSuite's login DOM varies; adjust the selector lists in
  `src/netsuite/session.ts`.
- **SQL connection fails** → check `SQL_AUTH`/instance/encrypt settings; the manager's SQL dot shows the error.
- **Export button not found / CSV empty** → confirm your role can access the Suitelet
  (script/deploy ids under Settings or per-source Advanced), then use `npm run inspect` to
  calibrate `extractSuiteQL.ts`.
