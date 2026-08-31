# MonthlyMargins.xlsm — accept the No Project row

The margin tables now hold one `No Project` row per location per period
(ids `-10 -20 -50 -60 -70`). Month columns are filled; all-time, status,
customer, and sales rep are NULL. `CopyFromRecordset` already writes NULL as
an empty cell, so the fill loop needs no null handling.

Edits to the `ProjectMargins` module (replace three subs, add three helpers —
full code in the agent chat / below):

1. **FillSheet** — ORDER BY pins `No Project` last; bold the row after fill.
2. **SaveNote** — add `AND location_name = ...` to the UPDATE. Without it, a
   note typed on one sheet's No Project row overwrites the No Project note at
   every other location (`project_number` is no longer unique per period).
3. **SortByActiveColumn** — after the sort, move the No Project row back to
   the bottom, re-run `FormatProjects` on column A (the value shuffle loses
   the per-cell text formats on 25.x jobs), and re-bold.
4. New helpers: `IsNoProject`, `PinNoProjectLast`, `StyleNoProjectRow`.

Nothing else changes: the row-2 month total (SUBTOTAL over the data rows) now
includes the plug row, which is what ties the tab to the Income Statement.
Summary/MarginData pick the rows up automatically because they are in the
same SQL tables.

## FillSheet ORDER BY

```vb
        " ORDER BY CASE WHEN project_number = 'No Project' THEN 1 ELSE 0 END," & _
        " project_number"
```

and after `ApplyLocationFont ws` add `StyleNoProjectRow ws, last`.

## SaveNote WHERE

```vb
    cn.Execute "UPDATE " & MarginTable(LocationForSheet(ws.Name)) & " SET notes = " & SqlText(note) & _
        " WHERE project_number = " & SqlText(project) & _
        " AND period_name = " & SqlText(period) & _
        " AND location_name = " & SqlText(LocationForSheet(ws.Name))
```

## SortByActiveColumn (after the .Sort call)

```vb
    PinNoProjectLast ws, last
    FormatProjects ws.Range("A" & FIRST_DATA_ROW & ":A" & last)
    StyleNoProjectRow ws, last
```

## Helpers

```vb
Private Function IsNoProject(ByVal v As Variant) As Boolean
    If IsEmpty(v) Or IsNull(v) Then Exit Function
    IsNoProject = (StrComp(Trim$(CStr(v)), "No Project", vbTextCompare) = 0)
End Function

' No Project is a period plug, not a job. Keep it as the last data row.
Private Sub PinNoProjectLast(ByVal ws As Worksheet, ByVal last As Long)
    Dim r As Long
    Dim npRow As Long
    If last <= FIRST_DATA_ROW Then Exit Sub
    npRow = 0
    For r = FIRST_DATA_ROW To last
        If IsNoProject(ws.Cells(r, COL_PROJECT).Value) Then
            npRow = r
            Exit For
        End If
    Next r
    If npRow = 0 Or npRow = last Then Exit Sub
    Dim vals As Variant
    Dim below As Variant
    vals = ws.Range(ws.Cells(npRow, 1), ws.Cells(npRow, LAST_COL)).Value
    below = ws.Range(ws.Cells(npRow + 1, 1), ws.Cells(last, LAST_COL)).Value
    ws.Range(ws.Cells(npRow, 1), ws.Cells(last - 1, LAST_COL)).Value = below
    ws.Range(ws.Cells(last, 1), ws.Cells(last, LAST_COL)).Value = vals
End Sub

' Bold only. Fills stay alone so the GP% conditional colors still apply.
Private Sub StyleNoProjectRow(ByVal ws As Worksheet, ByVal last As Long)
    Dim r As Long
    If last < FIRST_DATA_ROW Then Exit Sub
    ws.Range(ws.Cells(FIRST_DATA_ROW, 1), ws.Cells(last, LAST_COL)).Font.Bold = False
    For r = FIRST_DATA_ROW To last
        If IsNoProject(ws.Cells(r, COL_PROJECT).Value) Then
            ws.Range(ws.Cells(r, 1), ws.Cells(r, LAST_COL)).Font.Bold = True
        End If
    Next r
End Sub
```
