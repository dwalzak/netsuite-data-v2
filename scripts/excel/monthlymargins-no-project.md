# MonthlyMargins.xlsm — accept the No Project row

The margin tables now contain one `No Project` row per location per period
(ids `-10 -20 -50 -60 -70`). Month columns are filled; **all-time columns are
NULL**, and status / date closed / customer / sales rep are NULL.

Three changes in `ProjectMargins.bas` (FillSheet):

## 1. Pin the row to the bottom

Wherever FillSheet builds its SELECT, replace the final
`ORDER BY project_number` with:

```sql
ORDER BY CASE WHEN project_number = 'No Project' THEN 1 ELSE 0 END, project_number
```

## 2. Blank cells for NULL, not 0

The all-time block (columns F:I) and the text columns will come back NULL for
this row. If the write loop assigns recordset values straight into cells, NULL
becomes 0 / error. Guard it:

```vb
Private Function NzBlank(v As Variant) As Variant
    If IsNull(v) Then NzBlank = vbNullString Else NzBlank = v
End Function
```

and write all-time / status / closed / customer / salesrep as
`NzBlank(rs.Fields("revenue").Value)` etc. Month columns are never NULL on
this row, so B:E need no change.

## 3. (Optional) make it look like a total-ish line

After writing a row:

```vb
If rs.Fields("project_number").Value = "No Project" Then
    With ws.Range(ws.Cells(r, 1), ws.Cells(r, LAST_COL))
        .Font.Bold = True
        .Interior.Color = RGB(242, 242, 242)
    End With
End If
```

## What does not change

- Row 2 month totals: they sum the data rows, the No Project row is a data
  row, so location totals now tie to the Income Statement by Location.
- Notes write-back: `SaveNote` keys on `project_number` + `period_name` +
  table. `No Project` is unique per location sheet + period, so notes work.
- Sort button: the row sorts with the rest. If Finance wants it pinned during
  sorts, exclude the last row from the sort range when its A-cell says
  `No Project`.

The `.bas` modules are not in this repo. Paste the current `FillSheet` into
the agent chat and it will return the exact edited version.
