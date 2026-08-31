"""Pull IVSProjectMargins and write into the open MonthlyMargins.xlsm."""
import pyodbc
import win32com.client

CONN = (
    "Driver={ODBC Driver 18 for SQL Server};"
    "Server=tcp:isgdatawarehouse.database.windows.net,1433;"
    "Database=IVS_NSData;Uid=dwalzak;Pwd=Dnny@0313;"
    "Encrypt=yes;TrustServerCertificate=yes;"
)
SQL = """
SELECT project_number, month_cogs, month_revenue, month_cost, month_margin, month_gp_pct,
       revenue, cost, margin, gp_pct, status, closed_date, customer_name, salesrep, notes
FROM dbo.IVSProjectMargins
WHERE period_name = ? AND location_name = ?
ORDER BY project_number
"""
SHEETS = [
    ("10-Bastrop Service", "10 - Bastrop Service"),
    ("20-Cleveland Service", "20 - Cleveland Service"),
    ("50-Mobile Service", "50 - Mobile Service"),
]


def rows_for(cur, period, loc):
    cur.execute(SQL, period, loc)
    out = []
    for r in cur.fetchall():
        proj, m_cogs, m_rev, m_cost, m_margin, m_gp, rev, cost, margin, gp, status, closed, cust, rep, notes = r
        out.append((
            "" if proj is None else str(proj),
            float(m_cogs or 0),
            float(m_rev or 0),
            float(m_rev or 0),
            float(m_cost or 0),
            float(m_margin or 0),
            float(m_gp or 0),
            float(rev or 0),
            float(cost or 0),
            float(margin or 0),
            float(gp or 0),
            "" if status is None else str(status),
            "" if closed is None else str(closed),
            "" if cust is None else str(cust),
            "" if rep is None else str(rep),
            "" if notes is None else str(notes),
        ))
    return out


def main():
    cn = pyodbc.connect(CONN)
    cur = cn.cursor()
    cur.execute(
        "SELECT location_name, COUNT(*) FROM dbo.IVSProjectMargins "
        "WHERE period_name='Aug 2026' GROUP BY location_name"
    )
    print("sql counts", cur.fetchall())
    cur.execute(
        "SELECT TOP 2 project_number, customer_name, salesrep, revenue "
        "FROM dbo.IVSProjectMargins WHERE period_name='Aug 2026' "
        "AND location_name='50 - Mobile Service' ORDER BY project_number"
    )
    print("sql sample", cur.fetchall())

    xl = win32com.client.GetActiveObject("Excel.Application")
    wb = None
    for i in range(1, xl.Workbooks.Count + 1):
        if xl.Workbooks(i).Name == "MonthlyMargins.xlsm":
            wb = xl.Workbooks(i)
            break
    if wb is None:
        raise SystemExit("MonthlyMargins.xlsm is not open")

    period = "Aug 2026"
    xl.EnableEvents = False
    xl.ScreenUpdating = False
    try:
        for sheet_name, loc in SHEETS:
            ws = wb.Worksheets(sheet_name)
            data = rows_for(cur, period, loc)
            print(sheet_name, "rows", len(data), "first", data[0][:6] if data else None)
            last = 2 + max(len(data), 500)
            ws.Range(f"A3:P{last}").ClearContents()
            if not data:
                ws.Range("C1").Value = "0 rows"
                continue
            dest = ws.Range(ws.Cells(3, 1), ws.Cells(2 + len(data), 16))
            dest.Value = data
            dest.Font.Color = 0
            dest.Font.Name = "Calibri"
            dest.Font.Size = 11
            ws.Range(ws.Cells(3, 1), ws.Cells(2 + len(data), 1)).NumberFormat = "@"
            ws.Range(ws.Cells(3, 2), ws.Cells(2 + len(data), 6)).NumberFormat = "$#,##0.00;($#,##0.00)"
            ws.Range(ws.Cells(3, 7), ws.Cells(2 + len(data), 7)).NumberFormat = "0.0%"
            ws.Range(ws.Cells(3, 8), ws.Cells(2 + len(data), 10)).NumberFormat = "$#,##0.00;($#,##0.00)"
            ws.Range(ws.Cells(3, 11), ws.Cells(2 + len(data), 11)).NumberFormat = "0.0%"
            ws.Range("C1").NumberFormat = "@"
            ws.Range("C1").Value = f"{len(data)} rows"
            print("  A3 now", repr(ws.Range("A3").Value), "O3", repr(ws.Range("O3").Value))
    finally:
        xl.EnableEvents = True
        xl.ScreenUpdating = True
    cn.close()


if __name__ == "__main__":
    main()
