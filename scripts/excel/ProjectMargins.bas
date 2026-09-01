Attribute VB_Name = "ProjectMargins"
' Pull dbo.IVSProjectMargins into the shop sheets. Distribution uses dbo.IVSDistributionMargins.
' Importer never overwrites notes (skipped in MERGE).
'
' Setup once:
'   1. Alt+F11 -> File -> Import File -> this module
'   2. Paste the Workbook_SheetChange handler into ThisWorkbook
'   3. Run ProjectMargins.SetupWorkbook
'   4. Developer -> Insert -> Button, assign RefreshAll
'
' Summary: B5 year, D5 month. Combined period is D5&" "&B5 (Aug 2026).
' Changing either refreshes the shop tabs. Summary totals come from hidden MarginData.

Option Explicit

Private Const SUMMARY_ROW As Long = 2
Private Const HEADER_ROW As Long = 3
Private Const FIRST_DATA_ROW As Long = 4
Private Const COL_PROJECT As Long = 1
Private Const COL_M_REV As Long = 2
Private Const COL_M_COST As Long = 3
Private Const COL_M_MARGIN As Long = 4
Private Const COL_M_GP As Long = 5
Private Const COL_A_REV As Long = 6
Private Const COL_A_COST As Long = 7
Private Const COL_A_MARGIN As Long = 8
Private Const COL_A_GP As Long = 9
Private Const COL_STATUS As Long = 10
Private Const COL_CLOSED As Long = 11
Private Const COL_CUSTOMER As Long = 12
Private Const COL_SALESREP As Long = 13
Private Const COL_LOCATION As Long = 14
Private Const COL_PERIOD As Long = 15
Private Const COL_NOTES As Long = 16
Private Const COL_INTERNAL As Long = 17
Private Const COL_SO As Long = 18
Private Const COL_SPLIT As Long = 19
Private Const LAST_COL As Long = 19
Private Const PERIOD_CELL As String = "B1"
Private Const YEAR_CELL As String = "B5"
Private Const MONTH_CELL As String = "D5"
Private Const FMT_MONEY As String = "$#,##0.00;($#,##0.00)"
Private Const FMT_PCT As String = "0.0%"
Private Const FMT_DATE As String = "m/d/yyyy"
Private Const SHEET_FONT As String = "Aptos Narrow"
Private Const SQL_SERVER As String = "isgdatawarehouse.database.windows.net"
Private Const SQL_DB As String = "IVS_NSData"
Private Const SQL_USER As String = "dwalzak"
Private Const SQL_PWD As String = "Dnny@0313"
Private Const SHEET_PWD As String = "Hcetsalbllc18"
Private busy As Boolean
Private restoreWbProtect As Boolean
Private sortSheet As String
Private sortCol As Long
Private sortAsc As Boolean

Public Sub SetupWorkbook()
    Dim ws As Worksheet
    Set ws = ConfigSheet()
    If ws Is Nothing Then
        Set ws = ThisWorkbook.Worksheets.Add(Before:=ThisWorkbook.Worksheets(1))
        ws.Name = "Summary"
    End If
    ws.Range("A5").Value = "Year"
    ws.Range("C5").Value = "Month"
    Application.EnableEvents = False
    If InStr(PeriodText(ws.Range(YEAR_CELL).Value), " ") > 0 Then
        SetPeriodControls PeriodText(ws.Range(YEAR_CELL).Value)
    ElseIf Len(CurrentPeriod()) = 0 Then
        SetPeriodControls "Aug 2026"
    End If
    ws.Columns("A:D").AutoFit

    Dim sh As Variant
    Dim locWs As Worksheet
    For Each sh In LocationSheets()
        Set locWs = GetOrCreateSheet(CStr(sh(0)))
        EnsureHeaders locWs
        locWs.Range("A1").Value = "Period"
        PutPeriod locWs.Range(PERIOD_CELL), CurrentPeriod()
    Next sh
    Application.EnableEvents = True
    RefreshAll
End Sub

' Click a cell in the column, then this button. Ribbon Sort cannot move locked cells.
Public Sub SortByActiveColumn()
    Dim ws As Worksheet
    Dim last As Long
    Dim col As Long
    Dim order As Long
    Dim ev As Boolean
    Dim failMsg As String
    If busy Then Exit Sub
    Set ws = ActiveSheet
    If Len(LocationForSheet(ws.Name)) = 0 Then
        MsgBox "Click a cell in the column to sort, then click Sort.", vbInformation
        Exit Sub
    End If
    col = ActiveCell.Column
    If col < 1 Or col > LAST_COL Then Exit Sub
    last = DataLastRow(ws)
    If last < FIRST_DATA_ROW Then Exit Sub
    If StrComp(ws.Name, sortSheet, vbTextCompare) = 0 And col = sortCol Then
        sortAsc = Not sortAsc
    Else
        sortSheet = ws.Name
        sortCol = col
        sortAsc = True
    End If
    If sortAsc Then order = xlAscending Else order = xlDescending
    busy = True
    ev = Application.EnableEvents
    Application.EnableEvents = False
    Application.ScreenUpdating = False
    On Error GoTo Fail
    AllowWorkbookEdits
    If ws.ProtectContents Then ws.Unprotect SHEET_PWD
    UnlistMargin ws
    If ws.AutoFilterMode Then ws.AutoFilterMode = False
    ws.Range(ws.Cells(HEADER_ROW, 1), ws.Cells(last, LAST_COL)).Sort _
        Key1:=ws.Cells(HEADER_ROW, col), Order1:=order, Header:=xlYes
    PinPlugRowsLast ws, last
    FormatProjects ws.Range("A" & FIRST_DATA_ROW & ":A" & last)
    StylePlugRows ws, last
    RestoreFilter ws, last
    ApplyLocationProtection ws
    RestoreWorkbookProtect
    GoTo Done
Fail:
    failMsg = Err.Description
    On Error Resume Next
    If Not ws Is Nothing Then ApplyLocationProtection ws
    RestoreWorkbookProtect
    MsgBox "Sort failed: " & failMsg, vbExclamation
Done:
    Application.EnableEvents = ev
    Application.ScreenUpdating = True
    busy = False
End Sub

Public Sub RefreshAll()
    If busy Then Exit Sub
    busy = True
    Dim period As String
    period = CurrentPeriod()
    If Len(period) = 0 Then
        busy = False
        MsgBox "Set Year (B5) and Month (D5) on Summary.", vbExclamation
        Exit Sub
    End If

    Dim cn As Object
    Dim failMsg As String
    On Error GoTo Fail
    Application.ScreenUpdating = False
    Application.EnableEvents = False
    Application.DisplayAlerts = False
    AllowWorkbookEdits
    Set cn = OpenCn()
    LoadMarginData cn
    FillPeriodListFromData
    Dim sh As Variant
    Dim total As Long
    Dim n As Long
    total = 0
    For Each sh In LocationSheets()
        n = FillSheet(GetOrCreateSheet(CStr(sh(0))), CStr(sh(1)), period, cn)
        total = total + n
    Next sh
    SetPeriodControls period
    WriteConfigSummary period, total
    ProtectLocationSheets
    cn.Close
    If total = 0 Then
        MsgBox "Connected, but 0 rows for " & period & ". Check location_name in SQL.", vbExclamation
    End If
    RestoreWorkbookProtect
    Application.EnableEvents = True
    Application.DisplayAlerts = True
    Application.ScreenUpdating = True
    busy = False
    Exit Sub
Fail:
    failMsg = Trim$(CStr(Err.Number) & " " & Err.Description)
    busy = False
    Application.EnableEvents = True
    Application.DisplayAlerts = True
    Application.ScreenUpdating = True
    If Not cn Is Nothing Then If cn.State = 1 Then cn.Close
    ApplyAllProtection
    RestoreWorkbookProtect
    MsgBox "Refresh failed: " & failMsg, vbCritical
End Sub

' Summary totals from hidden MarginData, filtered by B5. Does not read shop tabs.
Public Sub WriteConfigSummary(Optional ByVal period As String = "", Optional ByVal total As Long = -1)
    Dim cfg As Worksheet
    Dim sh As Variant
    Dim r As Long
    Dim first As Long
    Dim last As Long
    Dim locName As String
    Dim f As String
    Set cfg = ConfigSheet()
    AllowVbaWrites cfg
    If Len(period) = 0 Then period = CurrentPeriod()
    If InStr(PeriodText(cfg.Range(YEAR_CELL).Value), " ") > 0 Then SetPeriodControls PeriodText(cfg.Range(YEAR_CELL).Value)
    If Len(period) > 0 Then SetPeriodControls period
    cfg.Range("A1").Value = "Summary"
    cfg.Range("A5").Value = "Year"
    cfg.Range("C5").Value = "Month"
    StylePeriodControls cfg
    cfg.Range("A6:B6").ClearContents
    cfg.Range("A7:F19").ClearContents
    cfg.Range("A8").Value = "Location"
    cfg.Range("B8").Value = "Revenue"
    cfg.Range("C8").Value = "Cost"
    cfg.Range("D8").Value = "GP$"
    cfg.Range("E8").Value = "GP%"
    cfg.Range("F8").Value = "Rows"
    r = 9
    first = 9
    For Each sh In LocationSheets()
        locName = CStr(sh(1))
        cfg.Cells(r, 1).Value = CStr(sh(0))
        f = "MarginData[period],D5&"" ""&B5,MarginData[loc]," & Xq(locName)
        cfg.Cells(r, 2).Formula = "=SUMIFS(MarginData[rev]," & f & ")"
        cfg.Cells(r, 3).Formula = "=SUMIFS(MarginData[cost]," & f & ")"
        cfg.Cells(r, 4).Formula = "=B" & r & "-C" & r
        cfg.Cells(r, 5).Formula = "=IF(B" & r & "=0,0,D" & r & "/B" & r & ")"
        cfg.Cells(r, 6).NumberFormat = "0 ""rows"""
        cfg.Cells(r, 6).Formula = "=SUMIFS(MarginData[n]," & f & ")"
        r = r + 1
    Next sh
    last = r - 1
    cfg.Cells(r, 1).Value = "Total"
    cfg.Cells(r, 2).Formula = "=SUM(B" & first & ":B" & last & ")"
    cfg.Cells(r, 3).Formula = "=SUM(C" & first & ":C" & last & ")"
    cfg.Cells(r, 4).Formula = "=B" & r & "-C" & r
    cfg.Cells(r, 5).Formula = "=IF(B" & r & "=0,0,D" & r & "/B" & r & ")"
    cfg.Cells(r, 6).NumberFormat = "0 ""rows"""
    cfg.Cells(r, 6).Formula = "=SUM(F" & first & ":F" & last & ")"
    cfg.Range("B" & first & ":D" & r).NumberFormat = FMT_MONEY
    cfg.Range("E" & first & ":E" & r).NumberFormat = FMT_PCT
    With cfg.Range("A8:F" & r)
        .Borders.LineStyle = xlContinuous
        .Borders.Weight = xlThin
        .Borders.Color = RGB(0, 0, 0)
    End With
    AddGpPctCf cfg.Range("E" & first & ":E" & last)
    On Error Resume Next
    cfg.Columns("A:F").AutoFit
    cfg.Columns("F").ColumnWidth = 14
    On Error GoTo 0
    cfg.Range("A20").Value = "Last refresh"
    If Not cfg.Range("B20").MergeCells Then cfg.Range("B20:F20").Merge
    cfg.Range("B20").NumberFormat = "@"
    If total >= 0 Then
        cfg.Range("B20").Value = CStr(Now) & "  " & period & "  " & CStr(total) & " rows"
    ElseIf Len(CStr(cfg.Range("B20").Value & "")) = 0 Then
        cfg.Range("B20").Value = CStr(Now) & "  all periods"
    End If
    Application.CutCopyMode = False
    ApplySummaryProtection
End Sub

' Pull every period from SQL into hidden MarginData. Does not refresh shop tabs.
Public Sub RefreshMarginData()
    If busy Then Exit Sub
    busy = True
    Dim cn As Object
    On Error GoTo DumpFail
    Application.EnableEvents = False
    Application.DisplayAlerts = False
    AllowWorkbookEdits
    Set cn = OpenCn()
    LoadMarginData cn
    cn.Close
    FillPeriodListFromData
    WriteConfigSummary CurrentPeriod(), -1
    AllowVbaWrites ConfigSheet()
    ConfigSheet().Range("B20").NumberFormat = "@"
    ConfigSheet().Range("B20").Value = CStr(Now) & "  all periods"
    ApplyAllProtection
    RestoreWorkbookProtect
    Application.EnableEvents = True
    Application.DisplayAlerts = True
    busy = False
    Exit Sub
DumpFail:
    busy = False
    Application.EnableEvents = True
    Application.DisplayAlerts = True
    If Not cn Is Nothing Then If cn.State = 1 Then cn.Close
    ApplyAllProtection
    RestoreWorkbookProtect
    MsgBox "Summary data refresh failed: " & Err.Number & " " & Err.Description, vbCritical
End Sub

Private Sub LoadMarginData(ByVal cn As Object)
    Dim ws As Worksheet
    Dim rs As Object
    Dim lo As ListObject
    Set ws = DataSheet()
    Set rs = CreateObject("ADODB.Recordset")
    rs.CursorLocation = 3
    ' Same table split as FillSheet. Do not UNION both tables — jobs at 60/70
    ' in IVSProjectMargins are not on the Dist/Recond tabs.
    rs.Open _
        "SELECT period_name, location_name," & _
        " SUM(TRY_CONVERT(float, month_revenue))," & _
        " SUM(TRY_CONVERT(float, month_cost))," & _
        " SUM(TRY_CONVERT(float, month_margin))," & _
        " COUNT(*)" & _
        " FROM (" & _
        "  SELECT period_name, location_name, month_revenue, month_cost, month_margin" & _
        "  FROM dbo.IVSProjectMargins" & _
        "  WHERE period_name IS NOT NULL AND location_name IS NOT NULL" & _
        "    AND location_name NOT IN ('60 - Distribution','70 - Reconditioned')" & _
        "  UNION ALL" & _
        "  SELECT period_name, location_name, month_revenue, month_cost, month_margin" & _
        "  FROM dbo.IVSDistributionMargins" & _
        "  WHERE period_name IS NOT NULL AND location_name IS NOT NULL" & _
        " ) x GROUP BY period_name, location_name", cn
    On Error Resume Next
    ws.ListObjects("MarginData").Delete
    On Error GoTo 0
    ws.Cells.Clear
    ws.Range("A1").Value = "period"
    ws.Range("B1").Value = "loc"
    ws.Range("C1").Value = "rev"
    ws.Range("D1").Value = "cost"
    ws.Range("E1").Value = "margin"
    ws.Range("F1").Value = "n"
    If Not rs.EOF Then ws.Range("A2").CopyFromRecordset rs
    rs.Close
    Set lo = ws.ListObjects.Add(1, ws.Range("A1").CurrentRegion, , 1)
    lo.Name = "MarginData"
    ws.Visible = xlSheetVeryHidden
End Sub

Private Sub FillPeriodListFromData()
    Dim cfg As Worksheet
    Dim lo As ListObject
    Dim years As Object
    Dim months As Object
    Dim i As Long
    Dim p As String
    Dim yr As String
    Dim mon As String
    Dim ykeys As Variant
    Dim mkeys As Variant
    Set cfg = ConfigSheet()
    AllowVbaWrites cfg
    If InStr(PeriodText(cfg.Range(YEAR_CELL).Value), " ") > 0 Then
        SetPeriodControls PeriodText(cfg.Range(YEAR_CELL).Value)
    End If
    On Error Resume Next
    Set lo = DataSheet().ListObjects("MarginData")
    On Error GoTo 0
    If lo Is Nothing Then Exit Sub
    If lo.DataBodyRange Is Nothing Then Exit Sub
    Set years = CreateObject("Scripting.Dictionary")
    years.CompareMode = 1
    For i = 1 To lo.ListRows.Count
        p = PeriodText(lo.ListColumns("period").DataBodyRange.Cells(i, 1).Value)
        If Len(p) >= 8 Then
            yr = Right$(p, 4)
            If Not years.Exists(yr) Then years.Add yr, CLng(yr)
        End If
    Next i
    If years.Count = 0 Then Exit Sub
    ykeys = SortedDictKeys(years)
    cfg.Range("Z1").Value = "Years"
    cfg.Range("Z2:Z50").NumberFormat = "@"
    cfg.Range("Z2:Z50").ClearContents
    cfg.Columns("Z").Hidden = True
    For i = LBound(ykeys) To UBound(ykeys)
        cfg.Cells(i + 2, 26).Value = CStr(ykeys(i))
    Next i
    yr = SelectedYear()
    If Len(yr) = 0 Or Not years.Exists(yr) Then yr = CStr(ykeys(UBound(ykeys)))
    Set months = CreateObject("Scripting.Dictionary")
    months.CompareMode = 1
    For i = 1 To lo.ListRows.Count
        p = PeriodText(lo.ListColumns("period").DataBodyRange.Cells(i, 1).Value)
        If Len(p) >= 8 Then
            If Right$(p, 4) = yr Then
                mon = Left$(p, 3)
                If Not months.Exists(mon) Then months.Add mon, Month(CDate(mon & " 1"))
            End If
        End If
    Next i
    mkeys = SortedDictKeys(months)
    cfg.Range("AA1").Value = "Months"
    cfg.Range("AA2:AA20").NumberFormat = "@"
    cfg.Range("AA2:AA20").ClearContents
    cfg.Columns("AA").Hidden = True
    For i = LBound(mkeys) To UBound(mkeys)
        cfg.Cells(i + 2, 27).Value = CStr(mkeys(i))
    Next i
    mon = SelectedMonth()
    If Len(mon) = 0 Or Not months.Exists(mon) Then mon = CStr(mkeys(UBound(mkeys)))
    SetPeriodControls mon & " " & yr
    On Error Resume Next
    With cfg.Range(YEAR_CELL).Validation
        .Delete
        .Add Type:=xlValidateList, AlertStyle:=xlValidAlertStop, Formula1:="=$Z$2:$Z$" & CStr(years.Count + 1)
        .IgnoreBlank = True
        .InCellDropdown = True
    End With
    With cfg.Range(MONTH_CELL).Validation
        .Delete
        .Add Type:=xlValidateList, AlertStyle:=xlValidAlertStop, Formula1:="=$AA$2:$AA$" & CStr(months.Count + 1)
        .IgnoreBlank = True
        .InCellDropdown = True
    End With
    On Error GoTo 0
End Sub

Private Function SortedDictKeys(ByVal d As Object) As Variant
    Dim keys As Variant
    Dim i As Long
    Dim j As Long
    Dim tmp As Variant
    keys = d.Keys
    For i = LBound(keys) To UBound(keys) - 1
        For j = i + 1 To UBound(keys)
            If d(CStr(keys(j))) < d(CStr(keys(i))) Then
                tmp = keys(i)
                keys(i) = keys(j)
                keys(j) = tmp
            End If
        Next j
    Next i
    SortedDictKeys = keys
End Function

Private Function HasMarginData() As Boolean
    Dim ws As Worksheet
    Dim lo As ListObject
    On Error Resume Next
    Set ws = ThisWorkbook.Worksheets("MarginData")
    If ws Is Nothing Then Exit Function
    Set lo = ws.ListObjects("MarginData")
    If lo Is Nothing Then Exit Function
    HasMarginData = Not lo.DataBodyRange Is Nothing
    On Error GoTo 0
End Function

Private Function DataSheet() As Worksheet
    On Error Resume Next
    Set DataSheet = ThisWorkbook.Worksheets("MarginData")
    On Error GoTo 0
    If DataSheet Is Nothing Then
        Set DataSheet = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Worksheets(ThisWorkbook.Worksheets.Count))
        DataSheet.Name = "MarginData"
    End If
    DataSheet.Visible = xlSheetVeryHidden
End Function

Private Function Xq(ByVal s As String) As String
    Xq = """" & Replace(s, """", """""") & """"
End Function

Private Function ConfigSheet() As Worksheet
    On Error Resume Next
    Set ConfigSheet = ThisWorkbook.Worksheets("Summary")
    If ConfigSheet Is Nothing Then Set ConfigSheet = ThisWorkbook.Worksheets("Config")
    On Error GoTo 0
End Function

Private Function IsSummarySheet(ByVal n As String) As Boolean
    IsSummarySheet = (StrComp(n, "Summary", vbTextCompare) = 0) Or (StrComp(n, "Config", vbTextCompare) = 0)
End Function

Public Sub RefreshDistribution()
    If busy Then Exit Sub
    busy = True
    Dim period As String
    period = CurrentPeriod()
    If Len(period) = 0 Then
        busy = False
        Exit Sub
    End If
    Dim cn As Object
    On Error GoTo DistFail
    Application.ScreenUpdating = False
    Application.EnableEvents = False
    Application.DisplayAlerts = False
    Set cn = OpenCn()
    FillSheet GetOrCreateSheet(TabContaining("distribution", "60-Distribution")), "60 - Distribution", period, cn
    cn.Close
    ProtectLocationSheets
    Application.EnableEvents = True
    Application.DisplayAlerts = True
    Application.ScreenUpdating = True
    busy = False
    Exit Sub
DistFail:
    busy = False
    Application.EnableEvents = True
    Application.DisplayAlerts = True
    Application.ScreenUpdating = True
    If Not cn Is Nothing Then If cn.State = 1 Then cn.Close
    ProtectLocationSheets
    MsgBox "Distribution refresh failed: " & Err.Description, vbCritical
End Sub

Public Sub RefreshReconditioned()
    If busy Then Exit Sub
    busy = True
    Dim period As String
    period = CurrentPeriod()
    If Len(period) = 0 Then
        busy = False
        Exit Sub
    End If
    Dim cn As Object
    On Error GoTo RecFail
    Application.ScreenUpdating = False
    Application.EnableEvents = False
    Application.DisplayAlerts = False
    Set cn = OpenCn()
    FillSheet GetOrCreateSheet(TabContaining("reconditioned", "70-Reconditioned")), "70 - Reconditioned", period, cn
    cn.Close
    ProtectLocationSheets
    Application.EnableEvents = True
    Application.DisplayAlerts = True
    Application.ScreenUpdating = True
    busy = False
    Exit Sub
RecFail:
    busy = False
    Application.EnableEvents = True
    Application.DisplayAlerts = True
    Application.ScreenUpdating = True
    If Not cn Is Nothing Then If cn.State = 1 Then cn.Close
    ProtectLocationSheets
    MsgBox "Reconditioned refresh failed: " & Err.Description, vbCritical
End Sub

' Call from ThisWorkbook.Workbook_SheetChange
Public Sub OnSheetChange(ByVal sh As Object, ByVal Target As Range)
    If busy Then Exit Sub
    Dim loc As String
    loc = LocationForSheet(sh.Name)
    If Len(loc) = 0 Then
        If IsSummarySheet(sh.Name) Then
            If Intersect(Target, sh.Range(YEAR_CELL)) Is Nothing And Intersect(Target, sh.Range(MONTH_CELL)) Is Nothing Then Exit Sub
            Application.EnableEvents = False
            If Not Intersect(Target, sh.Range(YEAR_CELL)) Is Nothing Then
                PutPeriod sh.Range(YEAR_CELL), SelectedYear()
            End If
            If Not Intersect(Target, sh.Range(MONTH_CELL)) Is Nothing Then
                PutPeriod sh.Range(MONTH_CELL), SelectedMonth()
            End If
            FillPeriodListFromData
            Application.EnableEvents = True
            RefreshAll
        End If
        Exit Sub
    End If

    If Not Intersect(Target, sh.Range(PERIOD_CELL)) Is Nothing Then
        If Len(PeriodText(sh.Range(PERIOD_CELL).Value)) = 0 Then Exit Sub
        Application.EnableEvents = False
        SetPeriodControls PeriodText(sh.Range(PERIOD_CELL).Value)
        Application.EnableEvents = True
        RefreshAll
        Exit Sub
    End If

    If Intersect(Target, sh.Columns(COL_NOTES)) Is Nothing Then Exit Sub
    Dim cell As Range
    For Each cell In Intersect(Target, sh.Columns(COL_NOTES))
        If cell.Row >= FIRST_DATA_ROW Then
            SaveNote sh, cell.Row
        End If
    Next cell
End Sub

Private Function FillSheet(ByVal ws As Worksheet, ByVal locName As String, ByVal period As String, ByVal cn As Object) As Long
    Dim keepFilter As Boolean
    AllowVbaWrites ws
    UnlistMargin ws
    keepFilter = ws.AutoFilterMode
    If keepFilter Then ws.AutoFilterMode = False
    ClearOldRows ws

    Dim sql As String
    ' Table columns are NVARCHAR. CAST so Excel gets numbers/dates, not text.
    sql = "SELECT project_number," & _
        " TRY_CONVERT(float, month_revenue), TRY_CONVERT(float, month_cost)," & _
        " TRY_CONVERT(float, month_margin), TRY_CONVERT(float, month_gp_pct)," & _
        " TRY_CONVERT(float, revenue), TRY_CONVERT(float, cost)," & _
        " TRY_CONVERT(float, margin), TRY_CONVERT(float, gp_pct)," & _
        " status, TRY_CONVERT(date, closed_date), customer_name, salesrep," & _
        " location_name, period_name, notes, id, so_number, split" & _
        " FROM " & MarginTable(locName) & _
        " WHERE period_name = " & SqlText(period) & _
        " AND location_name = " & SqlText(locName) & _
        " AND (TRY_CONVERT(float, month_revenue) <> 0 OR TRY_CONVERT(float, month_cost) <> 0)" & _
        " ORDER BY CASE WHEN project_number = 'WIP Absorption' THEN 2 WHEN project_number = 'No Project' THEN 1 ELSE 0 END," & _
        " project_number"

    Dim rs As Object
    Set rs = CreateObject("ADODB.Recordset")
    rs.CursorLocation = 3
    rs.Open sql, cn
    If rs.EOF Then
        FillSheet = 0
        rs.Close
        WriteHeaders ws, period, 0
        TrimBelow ws, HEADER_ROW
        ApplyLocationFont ws
        RestoreFilter ws, HEADER_ROW
        Exit Function
    End If
    ws.Range("A" & FIRST_DATA_ROW).CopyFromRecordset rs
    FillSheet = rs.RecordCount
    rs.Close
    Dim last As Long
    last = FIRST_DATA_ROW + FillSheet - 1
    WriteHeaders ws, period, FillSheet
    FormatProjects ws.Range("A" & FIRST_DATA_ROW & ":A" & last)
    CoerceIds ws.Range("Q" & FIRST_DATA_ROW & ":Q" & last)
    CoerceNums ws.Range("B" & FIRST_DATA_ROW & ":I" & last)
    CoerceDates ws.Range("K" & FIRST_DATA_ROW & ":K" & last)
    FillPeriodColumn ws, last, period
    ApplyMoneyFormats ws, last
    TrimBelow ws, last
    ApplyDataBorders ws, last
    ApplyLocationFont ws
    StylePlugRows ws, last
    RestoreFilter ws, last
End Function

Private Function IsNoProject(ByVal v As Variant) As Boolean
    If IsEmpty(v) Or IsNull(v) Then Exit Function
    IsNoProject = (StrComp(Trim$(CStr(v)), "No Project", vbTextCompare) = 0)
End Function

Private Function IsWipAbsorption(ByVal v As Variant) As Boolean
    If IsEmpty(v) Or IsNull(v) Then Exit Function
    IsWipAbsorption = (StrComp(Trim$(CStr(v)), "WIP Absorption", vbTextCompare) = 0)
End Function

Private Function IsPlugRow(ByVal v As Variant) As Boolean
    IsPlugRow = IsNoProject(v) Or IsWipAbsorption(v)
End Function

' No Project then WIP Absorption, in that order, as the last data rows.
Private Sub PinNamedRowLast(ByVal ws As Worksheet, ByVal last As Long, ByVal name As String)
    Dim r As Long
    Dim found As Long
    If last <= FIRST_DATA_ROW Then Exit Sub
    found = 0
    For r = FIRST_DATA_ROW To last
        If StrComp(Trim$(CStr(ws.Cells(r, COL_PROJECT).Value & "")), name, vbTextCompare) = 0 Then
            found = r
            Exit For
        End If
    Next r
    If found = 0 Or found = last Then Exit Sub
    Dim vals As Variant
    Dim below As Variant
    vals = ws.Range(ws.Cells(found, 1), ws.Cells(found, LAST_COL)).Value
    below = ws.Range(ws.Cells(found + 1, 1), ws.Cells(last, LAST_COL)).Value
    ws.Range(ws.Cells(found, 1), ws.Cells(last - 1, LAST_COL)).Value = below
    ws.Range(ws.Cells(last, 1), ws.Cells(last, LAST_COL)).Value = vals
End Sub

Private Sub PinPlugRowsLast(ByVal ws As Worksheet, ByVal last As Long)
    PinNamedRowLast ws, last, "No Project"
    PinNamedRowLast ws, last, "WIP Absorption"
End Sub

Private Sub StylePlugRows(ByVal ws As Worksheet, ByVal last As Long)
    Dim r As Long
    If last < FIRST_DATA_ROW Then Exit Sub
    ws.Range(ws.Cells(FIRST_DATA_ROW, 1), ws.Cells(last, LAST_COL)).Font.Bold = False
    For r = FIRST_DATA_ROW To last
        If IsPlugRow(ws.Cells(r, COL_PROJECT).Value) Then
            ws.Range(ws.Cells(r, 1), ws.Cells(r, LAST_COL)).Font.Bold = True
        End If
    Next r
End Sub

' Number formats only. Does not change fonts, fills, or borders.
Public Sub ApplyMoneyFormatsAll()
    Dim ws As Worksheet
    Dim last As Long
    For Each ws In ThisWorkbook.Worksheets
        If Not IsSummarySheet(ws.Name) Then
            last = ws.Cells(ws.Rows.Count, COL_PROJECT).End(xlUp).Row
            ApplyMoneyFormats ws, last
        End If
    Next ws
End Sub

Private Sub ApplyMoneyFormats(ByVal ws As Worksheet, ByVal last As Long)
    ws.Range("B2:D2").NumberFormat = FMT_MONEY
    ws.Range("E2").NumberFormat = FMT_PCT
    If last < FIRST_DATA_ROW Then Exit Sub
    ws.Range("B" & FIRST_DATA_ROW & ":D" & last).NumberFormat = FMT_MONEY
    ws.Range("F" & FIRST_DATA_ROW & ":H" & last).NumberFormat = FMT_MONEY
    ws.Range("E" & FIRST_DATA_ROW & ":E" & last).NumberFormat = FMT_PCT
    ws.Range("I" & FIRST_DATA_ROW & ":I" & last).NumberFormat = FMT_PCT
    ws.Range("K" & FIRST_DATA_ROW & ":K" & last).NumberFormat = FMT_DATE
    If last >= FIRST_DATA_ROW Then
        ws.Range(ws.Cells(FIRST_DATA_ROW, COL_PERIOD), ws.Cells(last, COL_PERIOD)).NumberFormat = "@"
    End If
End Sub

' CopyFromRecordset turns "Aug 2026" into a date (shows as Aug 26). Write the SQL period text back.
Private Sub FillPeriodColumn(ByVal ws As Worksheet, ByVal last As Long, ByVal period As String)
    Dim p As String
    If last < FIRST_DATA_ROW Then Exit Sub
    p = PeriodText(period)
    If Len(p) = 0 Then p = Trim$(CStr(period))
    ws.Range(ws.Cells(FIRST_DATA_ROW, COL_PERIOD), ws.Cells(last, COL_PERIOD)).NumberFormat = "@"
    ws.Range(ws.Cells(FIRST_DATA_ROW, COL_PERIOD), ws.Cells(last, COL_PERIOD)).Value = p
End Sub

Public Sub ApplyDataBordersAll()
    Dim ws As Worksheet
    Dim last As Long
    For Each ws In ThisWorkbook.Worksheets
        If Not IsSummarySheet(ws.Name) Then
            last = ws.Cells(ws.Rows.Count, COL_PROJECT).End(xlUp).Row
            If last < HEADER_ROW Then last = HEADER_ROW
            ApplyDataBorders ws, last
        End If
    Next ws
End Sub

' Thin grid on the block that has data. Does not change fills, fonts, or number formats.
Private Sub ApplyDataBorders(ByVal ws As Worksheet, ByVal last As Long)
    Dim oldLast As Long
    If last < 1 Then last = 1
    oldLast = UsedLastRow(ws)
    If oldLast > last Then
        ws.Range(ws.Cells(last + 1, 1), ws.Cells(oldLast, LAST_COL)).Borders.LineStyle = xlNone
    End If
    With ws.Range(ws.Cells(1, 1), ws.Cells(last, LAST_COL))
        .Borders.LineStyle = xlContinuous
        .Borders.Weight = xlThin
        .Borders.Color = RGB(0, 0, 0)
    End With
End Sub

Private Sub RestoreFilter(ByVal ws As Worksheet, ByVal last As Long)
    If last < HEADER_ROW Then last = HEADER_ROW
    If ws.AutoFilterMode Then ws.AutoFilterMode = False
    ws.Range("A" & HEADER_ROW & ":S" & last).AutoFilter
End Sub

' Values only. Do not Clear / UnMerge / restomp fonts, fills, or number formats.
Private Sub WriteHeaders(ByVal ws As Worksheet, ByVal period As String, ByVal n As Long)
    ws.Range("A1").Value = "Period"
    If Not ws.Range("B1").MergeCells Then ws.Range("B1:E1").Merge
    PutPeriod ws.Range("B1"), period
    If Not ws.Range("F1").MergeCells Then ws.Range("F1:I1").Merge
    ws.Range("F1").Value = "All-Time"
    ws.Range("J1").Value = CStr(n) & " rows"
    If InStr(LCase$(ws.Name), "distribution") > 0 Or InStr(LCase$(ws.Name), "reconditioned") > 0 Then
        ws.Cells(HEADER_ROW, 1).Value = "Sales Order"
    Else
        ws.Cells(HEADER_ROW, 1).Value = "Project"
    End If
    ws.Cells(HEADER_ROW, 2).Value = "Revenue"
    ws.Cells(HEADER_ROW, 3).Value = "Cost"
    ws.Cells(HEADER_ROW, 4).Value = "GP$"
    ws.Cells(HEADER_ROW, 5).Value = "GP%"
    ws.Cells(HEADER_ROW, 6).Value = "Revenue"
    ws.Cells(HEADER_ROW, 7).Value = "Cost"
    ws.Cells(HEADER_ROW, 8).Value = "GP$"
    ws.Cells(HEADER_ROW, 9).Value = "GP%"
    ws.Cells(HEADER_ROW, 10).Value = "Status"
    ws.Cells(HEADER_ROW, 11).Value = "Date Closed"
    ws.Cells(HEADER_ROW, 12).Value = "Customer"
    ws.Cells(HEADER_ROW, 13).Value = "Sales Rep"
    ws.Cells(HEADER_ROW, 14).Value = "Location"
    ws.Cells(HEADER_ROW, 15).Value = "Period"
    ws.Cells(HEADER_ROW, 16).Value = "Notes"
    ws.Cells(HEADER_ROW, 17).Value = "Internal ID"
    ws.Cells(HEADER_ROW, 18).Value = "Sales Order"
    ws.Cells(HEADER_ROW, 19).Value = "Split"
    WriteMonthSummary ws, n
    EnsureGpPctCf ws
End Sub

' Data rows only. Skip month-total / headers. Blanks get no color.
Private Sub EnsureGpPctCf(ByVal ws As Worksheet)
    AddGpPctCf ws.Range("E" & FIRST_DATA_ROW & ":E1048576")
    AddGpPctCf ws.Range("I" & FIRST_DATA_ROW & ":I1048576")
End Sub

Public Sub ApplyGpPctCfAll()
    Dim sh As Variant
    For Each sh In LocationSheets()
        EnsureGpPctCf GetOrCreateSheet(CStr(sh(0)))
    Next sh
End Sub

Private Sub AddGpPctCf(ByVal rng As Range)
    On Error Resume Next
    rng.FormatConditions.Delete
    Dim a As String
    Dim fc As Object
    a = rng.Cells(1, 1).Address(RowAbsolute:=False, ColumnAbsolute:=False)
    Set fc = rng.FormatConditions.Add(Type:=xlExpression, Formula1:="=AND(ISNUMBER(" & a & ")," & a & "<0.3)")
    fc.Interior.Color = RGB(255, 199, 206)
    fc.StopIfTrue = True
    Set fc = rng.FormatConditions.Add(Type:=xlExpression, Formula1:="=AND(ISNUMBER(" & a & ")," & a & ">=0.3," & a & "<0.51)")
    fc.Interior.Color = RGB(198, 239, 206)
    fc.StopIfTrue = True
    Set fc = rng.FormatConditions.Add(Type:=xlExpression, Formula1:="=AND(ISNUMBER(" & a & ")," & a & ">=0.51)")
    fc.Interior.Color = RGB(189, 215, 238)
    On Error GoTo 0
End Sub

' Month only. GP% is blended (tot GP$ / tot rev), not an average of row GP%.
Private Sub WriteMonthSummary(ByVal ws As Worksheet, ByVal n As Long)
    Dim last As Long
    last = FIRST_DATA_ROW + n - 1
    If last < FIRST_DATA_ROW Then last = FIRST_DATA_ROW
    ws.Cells(SUMMARY_ROW, 1).Value = "Month total"
    ws.Cells(SUMMARY_ROW, 2).Formula = "=SUBTOTAL(9,B" & FIRST_DATA_ROW & ":B" & last & ")"
    ws.Cells(SUMMARY_ROW, 3).Formula = "=SUBTOTAL(9,C" & FIRST_DATA_ROW & ":C" & last & ")"
    ws.Cells(SUMMARY_ROW, 4).Formula = "=B" & SUMMARY_ROW & "-C" & SUMMARY_ROW
    ws.Cells(SUMMARY_ROW, 5).Formula = "=IF(B" & SUMMARY_ROW & "=0,0,D" & SUMMARY_ROW & "/B" & SUMMARY_ROW & ")"
End Sub

Private Function UsedLastRow(ByVal ws As Worksheet) As Long
    On Error Resume Next
    UsedLastRow = ws.UsedRange.Row + ws.UsedRange.Rows.Count - 1
    On Error GoTo 0
    If UsedLastRow < HEADER_ROW Then UsedLastRow = HEADER_ROW
End Function

' Last job/SO row. UsedRange can include the E:E / I:I CF dump to row 1048576.
Private Function DataLastRow(ByVal ws As Worksheet) As Long
    DataLastRow = ws.Cells(ws.Rows.Count, COL_PROJECT).End(xlUp).Row
    If DataLastRow < HEADER_ROW Then DataLastRow = HEADER_ROW
End Function

Private Sub ClearOldRows(ByVal ws As Worksheet)
    Dim oldLast As Long
    oldLast = UsedLastRow(ws)
    If oldLast >= FIRST_DATA_ROW Then
        ws.Range(ws.Cells(FIRST_DATA_ROW, 1), ws.Cells(oldLast, LAST_COL)).ClearContents
    End If
End Sub

Private Sub TrimBelow(ByVal ws As Worksheet, ByVal last As Long)
    Dim oldLast As Long
    oldLast = UsedLastRow(ws)
    If oldLast < last Then oldLast = last
    If oldLast > last Then
        ws.Range(ws.Cells(last + 1, 1), ws.Cells(oldLast, LAST_COL)).ClearContents
        ws.Range(ws.Cells(last + 1, 1), ws.Cells(oldLast, LAST_COL)).Borders.LineStyle = xlNone
    End If
    ws.Range(ws.Cells(1, LAST_COL + 1), ws.Cells(oldLast, LAST_COL + 2)).ClearContents
End Sub

' 25/26 jobs are text 00.00000 so Find can match the trailing zero (26.32410).
' Older jobs (23.347, 22-0475) stay as-is. All 25/26 jobs in SQL have 5 decimals.
Private Sub FormatProjects(ByVal rng As Range)
    Dim cell As Range
    Dim n As Double
    Dim yr As Long
    For Each cell In rng.Cells
        If IsEmpty(cell.Value) Then GoTo NextCell
        If Not IsNumeric(cell.Value) Then
            cell.NumberFormat = "@"
            GoTo NextCell
        End If
        n = CDbl(cell.Value)
        yr = Int(n)
        If yr = 25 Or yr = 26 Then
            cell.NumberFormat = "@"
            cell.Value = Format$(n, "00.00000")
        Else
            cell.Value = n
            cell.NumberFormat = "0.#####"
        End If
NextCell:
    Next cell
End Sub

Public Sub ApplyProjectText()
    Dim sh As Variant
    Dim ws As Worksheet
    Dim last As Long
    For Each sh In LocationSheets()
        Set ws = GetOrCreateSheet(CStr(sh(0)))
        last = UsedLastRow(ws)
        If last >= FIRST_DATA_ROW Then
            FormatProjects ws.Range("A" & FIRST_DATA_ROW & ":A" & last)
        End If
    Next sh
End Sub

' Fills column R only. Does not refresh or rewrite A:Q.
Public Sub FillSalesOrders()
    Dim period As String
    period = CurrentPeriod()
    If Len(period) = 0 Then Exit Sub
    Dim cn As Object
    Set cn = ConnectSql(15)
    If cn Is Nothing Then Exit Sub
    Dim sh As Variant
    For Each sh In LocationSheets()
        If Not IsSoLocation(CStr(sh(1))) Then
            FillSoColumn GetOrCreateSheet(CStr(sh(0))), CStr(sh(1)), period, cn
        End If
    Next sh
    cn.Close
    ProtectLocationSheets
End Sub

Private Sub FillSoColumn(ByVal ws As Worksheet, ByVal locName As String, ByVal period As String, ByVal cn As Object)
    AllowVbaWrites ws
    Dim rs As Object
    Dim d As Object
    Dim last As Long
    Dim r As Long
    Dim k As String
    Set rs = CreateObject("ADODB.Recordset")
    rs.Open "SELECT project_number, so_number FROM " & MarginTable(locName) & _
        " WHERE period_name = " & SqlText(period) & _
        " AND location_name = " & SqlText(locName), cn
    Set d = CreateObject("Scripting.Dictionary")
    d.CompareMode = 1
    Do While Not rs.EOF
        d(ProjectKey(rs.Fields(0).Value)) = rs.Fields(1).Value
        rs.MoveNext
    Loop
    rs.Close
    ws.Cells(HEADER_ROW, COL_SO).Value = "Sales Order"
    last = UsedLastRow(ws)
    If last < FIRST_DATA_ROW Then Exit Sub
    For r = FIRST_DATA_ROW To last
        k = ProjectKey(ws.Cells(r, COL_PROJECT).Value)
        If Len(k) > 0 And d.Exists(k) Then
            ws.Cells(r, COL_SO).NumberFormat = "@"
            ws.Cells(r, COL_SO).Value = CStr(d(k) & "")
        End If
    Next r
End Sub

' Fills column Q only. Does not refresh or rewrite A:P.
Public Sub FillInternalIds()
    Dim period As String
    period = CurrentPeriod()
    If Len(period) = 0 Then Exit Sub
    Dim cn As Object
    Set cn = ConnectSql(15)
    If cn Is Nothing Then Exit Sub
    Dim sh As Variant
    For Each sh In LocationSheets()
        FillInternalIdColumn GetOrCreateSheet(CStr(sh(0))), CStr(sh(1)), period, cn
    Next sh
    cn.Close
End Sub

Private Sub FillInternalIdColumn(ByVal ws As Worksheet, ByVal locName As String, ByVal period As String, ByVal cn As Object)
    Dim rs As Object
    Dim d As Object
    Dim last As Long
    Dim r As Long
    Dim k As String
    Set rs = CreateObject("ADODB.Recordset")
    rs.Open "SELECT project_number, id FROM " & MarginTable(locName) & _
        " WHERE period_name = " & SqlText(period) & _
        " AND location_name = " & SqlText(locName), cn
    Set d = CreateObject("Scripting.Dictionary")
    d.CompareMode = 1
    Do While Not rs.EOF
        d(ProjectKey(rs.Fields(0).Value)) = rs.Fields(1).Value
        rs.MoveNext
    Loop
    rs.Close
    ws.Cells(HEADER_ROW, COL_INTERNAL).Value = "Internal ID"
    last = UsedLastRow(ws)
    If last < FIRST_DATA_ROW Then
        RestoreFilter ws, HEADER_ROW
        Exit Sub
    End If
    For r = FIRST_DATA_ROW To last
        k = ProjectKey(ws.Cells(r, COL_PROJECT).Value)
        If Len(k) > 0 And d.Exists(k) Then
            If IsNumeric(d(k)) Then
                ws.Cells(r, COL_INTERNAL).Value = CLng(CDbl(d(k)))
            Else
                ws.Cells(r, COL_INTERNAL).Value = d(k)
            End If
        End If
    Next r
    RestoreFilter ws, last
End Sub

Private Function ProjectKey(ByVal v As Variant) As String
    Dim n As Double
    If IsEmpty(v) Or IsNull(v) Then Exit Function
    If IsNumeric(v) Then
        n = CDbl(v)
        If Int(n) = 25 Or Int(n) = 26 Then
            ProjectKey = Format$(n, "00.00000")
        Else
            ProjectKey = CStr(v)
        End If
    Else
        ProjectKey = Trim$(CStr(v))
    End If
End Function

Private Sub CoerceIds(ByVal rng As Range)
    Dim cell As Range
    For Each cell In rng.Cells
        If Not IsEmpty(cell.Value) And IsNumeric(cell.Value) Then
            cell.Value = CLng(CDbl(cell.Value))
        End If
    Next cell
End Sub

Private Sub CoerceNums(ByVal rng As Range)
    Dim a As Variant
    Dim r As Long
    Dim c As Long
    a = rng.Value
    If Not IsArray(a) Then
        If Not IsEmpty(a) And IsNumeric(a) Then rng.Value = CDbl(a)
        Exit Sub
    End If
    For r = 1 To UBound(a, 1)
        For c = 1 To UBound(a, 2)
            If Not IsEmpty(a(r, c)) Then
                If IsNumeric(a(r, c)) Then a(r, c) = CDbl(a(r, c))
            End If
        Next c
    Next r
    rng.Value = a
End Sub

Private Sub CoerceDates(ByVal rng As Range)
    Dim a As Variant
    Dim r As Long
    a = rng.Value
    If Not IsArray(a) Then
        If Not IsEmpty(a) And IsDate(a) Then rng.Value = CDate(a)
        Exit Sub
    End If
    For r = 1 To UBound(a, 1)
        If Not IsEmpty(a(r, 1)) Then
            If IsDate(a(r, 1)) Then a(r, 1) = CDate(a(r, 1))
        End If
    Next r
    rng.Value = a
End Sub

Private Function SqlText(ByVal s As String) As String
    SqlText = "'" & Replace(s, "'", "''") & "'"
End Function

Private Sub SaveNote(ByVal ws As Worksheet, ByVal row As Long)
    Dim project As String
    Dim period As String
    Dim note As String
    project = ProjectKey(ws.Cells(row, COL_PROJECT).Value)
    period = CurrentPeriod()
    note = Nz(ws.Cells(row, COL_NOTES).Value)
    If Len(project) = 0 Or Len(period) = 0 Then Exit Sub

    Dim cn As Object
    On Error GoTo Fail
    Set cn = ConnectSql(5)
    If cn Is Nothing Then Exit Sub
    cn.Execute "UPDATE " & MarginTable(LocationForSheet(ws.Name)) & " SET notes = " & SqlText(note) & _
        " WHERE project_number = " & SqlText(project) & _
        " AND period_name = " & SqlText(period) & _
        " AND location_name = " & SqlText(LocationForSheet(ws.Name))
    cn.Close
    Exit Sub
Fail:
    If Not cn Is Nothing Then If cn.State = 1 Then cn.Close
End Sub

Public Sub RefreshPeriodList(Optional ByVal cn As Object)
    Dim own As Boolean
    If cn Is Nothing Then
        Set cn = ConnectSql(15)
        If cn Is Nothing Then Exit Sub
        own = True
    End If
    Dim rs As Object
    Set rs = cn.Execute( _
        "SELECT DISTINCT period_name FROM (" & _
        " SELECT period_name FROM dbo.IVSProjectMargins WHERE period_name IS NOT NULL" & _
        " UNION" & _
        " SELECT period_name FROM dbo.IVSDistributionMargins WHERE period_name IS NOT NULL" & _
        ") p")
    Dim cfgWs As Worksheet
    Set cfgWs = ConfigSheet()
    AllowVbaWrites cfgWs
    cfgWs.Range("Z1").Value = "Periods"
    cfgWs.Range("Z2:Z50").NumberFormat = "@"
    cfgWs.Range("Z2:Z50").ClearContents
    cfgWs.Columns("Z").Hidden = True
    Dim i As Long
    i = 2
    Do While Not rs.EOF
        PutPeriod cfgWs.Cells(i, 26), PeriodText(rs.Fields(0).Value)
        i = i + 1
        rs.MoveNext
    Loop
    rs.Close
    If i = 2 Then
        If own Then cn.Close
        Exit Sub
    End If
    On Error Resume Next
    With cfgWs.Range("B5").Validation
        .Delete
        .Add Type:=xlValidateList, AlertStyle:=xlValidAlertStop, Formula1:="=$Z$2:$Z$" & CStr(i - 1)
        .IgnoreBlank = True
        .InCellDropdown = True
    End With
    On Error GoTo 0
    Dim sh As Variant
    For Each sh In LocationSheets()
        On Error Resume Next
        GetOrCreateSheet(CStr(sh(0))).Range(PERIOD_CELL).Validation.Delete
        On Error GoTo 0
    Next sh
    If own Then cn.Close
End Sub

Private Function GetOrCreateSheet(ByVal sheetName As String) As Worksheet
    Dim ws As Worksheet
    On Error Resume Next
    Set ws = ThisWorkbook.Worksheets(sheetName)
    On Error GoTo 0
    If ws Is Nothing Then
        Set ws = FindSheetLike(sheetName)
    End If
    If ws Is Nothing Then
        Set ws = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Worksheets(ThisWorkbook.Worksheets.Count))
        ws.Name = sheetName
        EnsureHeaders ws
    End If
    Set GetOrCreateSheet = ws
End Function

Private Function FindSheetLike(ByVal sheetName As String) As Worksheet
    Dim key As String
    Dim ws As Worksheet
    key = LCase$(sheetName)
    If InStr(key, "bastrop") > 0 Then key = "bastrop"
    If InStr(key, "mobile") > 0 Then key = "mobile"
    If InStr(key, "cleveland") > 0 Then key = "cleveland"
    If InStr(key, "distribution") > 0 Then key = "distribution"
    If InStr(key, "reconditioned") > 0 Then key = "reconditioned"
    For Each ws In ThisWorkbook.Worksheets
        If Not IsSummarySheet(ws.Name) Then
            If InStr(LCase$(ws.Name), key) > 0 Then
                Set FindSheetLike = ws
                Exit Function
            End If
        End If
    Next ws
End Function

Private Sub EnsureHeaders(ByVal ws As Worksheet)
    WriteHeaders ws, CurrentPeriod(), 0
End Sub

Private Function LocationSheets() As Variant
    ' Uses the tab that contains bastrop / cleveland / mobile. SQL name is the NetSuite location.
    LocationSheets = Array( _
        Array(TabContaining("bastrop", "10-Bastrop Service"), "10 - Bastrop Service"), _
        Array(TabContaining("cleveland", "20-Cleveland Service"), "20 - Cleveland Service"), _
        Array(TabContaining("mobile", "50-Mobile Service"), "50 - Mobile Service"), _
        Array(TabContaining("distribution", "60-Distribution"), "60 - Distribution"), _
        Array(TabContaining("reconditioned", "70-Reconditioned"), "70 - Reconditioned") _
    )
End Function

Private Function TabContaining(ByVal key As String, ByVal fallback As String) As String
    Dim ws As Worksheet
    Dim hiddenName As String
    For Each ws In ThisWorkbook.Worksheets
        If InStr(1, ws.Name, key, vbTextCompare) > 0 Then
            If ws.Visible = xlSheetVisible Then
                TabContaining = ws.Name
                Exit Function
            End If
            If Len(hiddenName) = 0 Then hiddenName = ws.Name
        End If
    Next ws
    If Len(hiddenName) > 0 Then
        ThisWorkbook.Worksheets(hiddenName).Visible = xlSheetVisible
        TabContaining = hiddenName
        Exit Function
    End If
    TabContaining = fallback
End Function

Private Function IsSoLocation(ByVal locName As String) As Boolean
    IsSoLocation = (StrComp(locName, "60 - Distribution", vbTextCompare) = 0) _
        Or (StrComp(locName, "70 - Reconditioned", vbTextCompare) = 0)
End Function

Private Function MarginTable(ByVal locName As String) As String
    If IsSoLocation(locName) Then
        MarginTable = "dbo.IVSDistributionMargins"
    Else
        MarginTable = "dbo.IVSProjectMargins"
    End If
End Function

Private Function LocationForSheet(ByVal sheetName As String) As String
    Dim sh As Variant
    For Each sh In LocationSheets()
        If StrComp(CStr(sh(0)), sheetName, vbTextCompare) = 0 Then
            LocationForSheet = CStr(sh(1))
            Exit Function
        End If
    Next sh
    Dim n As String
    n = LCase$(sheetName)
    If InStr(n, "bastrop") > 0 Then LocationForSheet = "10 - Bastrop Service"
    If InStr(n, "cleveland") > 0 Then LocationForSheet = "20 - Cleveland Service"
    If InStr(n, "mobile") > 0 Then LocationForSheet = "50 - Mobile Service"
    If InStr(n, "distribution") > 0 Then LocationForSheet = "60 - Distribution"
    If InStr(n, "reconditioned") > 0 Then LocationForSheet = "70 - Reconditioned"
End Function

Private Function CurrentPeriod() As String
    Dim mon As String
    Dim yr As String
    mon = SelectedMonth()
    yr = SelectedYear()
    If Len(mon) > 0 And Len(yr) > 0 Then
        CurrentPeriod = mon & " " & yr
        Exit Function
    End If
    On Error Resume Next
    CurrentPeriod = PeriodText(GetOrCreateSheet(CStr(LocationSheets()(0)(0))).Range(PERIOD_CELL).Value)
    On Error GoTo 0
End Function

Private Function SelectedYear() As String
    Dim v As Variant
    Dim p As String
    v = ConfigSheet().Range(YEAR_CELL).Value
    If IsNumeric(v) Then
        If CDbl(v) >= 2000# And CDbl(v) < 2100# Then
            SelectedYear = CStr(CLng(v))
            Exit Function
        End If
    End If
    p = PeriodText(v)
    If InStr(p, " ") > 0 Then SelectedYear = Right$(p, 4)
    If Len(SelectedYear) = 0 And Len(p) = 4 Then SelectedYear = p
End Function

Private Function SelectedMonth() As String
    Dim v As Variant
    Dim p As String
    v = ConfigSheet().Range(MONTH_CELL).Value
    p = PeriodText(v)
    If Len(p) = 0 Then Exit Function
    SelectedMonth = Left$(p, 3)
End Function

Private Sub SetPeriodControls(ByVal period As String)
    Dim p As String
    p = PeriodText(period)
    If Len(p) < 8 Then Exit Sub
    PutPeriod ConfigSheet().Range(YEAR_CELL), Right$(p, 4)
    PutPeriod ConfigSheet().Range(MONTH_CELL), Left$(p, 3)
End Sub

' Excel turns "Aug 2026" into 8/1/2026. SQL period_name is the text Aug 2026.
Private Function PeriodText(ByVal v As Variant) As String
    If IsEmpty(v) Then Exit Function
    If IsNull(v) Then Exit Function
    If IsNumeric(v) Then
        If CDbl(v) > 20000# And CDbl(v) < 80000# Then
            PeriodText = Format$(CDate(CDbl(v)), "mmm yyyy")
            Exit Function
        End If
    End If
    If IsDate(v) Then
        PeriodText = Format$(CDate(v), "mmm yyyy")
    Else
        PeriodText = Trim$(CStr(v))
    End If
End Function

Private Sub PutPeriod(ByVal rng As Range, ByVal period As String)
    AllowVbaWrites rng.Worksheet
    rng.NumberFormat = "@"
    rng.Value = period
End Sub

' Users can edit Summary year/month and Notes on location tabs. VBA unprotects, then re-locks.
Public Sub ApplyAllProtection()
    AllowWorkbookEdits
    ApplySummaryProtection
    ProtectLocationSheets
End Sub

' Review > Protect Workbook locks structure. VBA cannot add/hide the dump sheet until that is off.
Private Sub AllowWorkbookEdits()
    If Not ThisWorkbook.ProtectStructure Then Exit Sub
    restoreWbProtect = True
    On Error Resume Next
    ThisWorkbook.Unprotect SHEET_PWD
    If ThisWorkbook.ProtectStructure Then ThisWorkbook.Unprotect
    On Error GoTo 0
End Sub

Private Sub RestoreWorkbookProtect()
    If Not restoreWbProtect Then Exit Sub
    On Error Resume Next
    If Not ThisWorkbook.ProtectStructure Then
        ThisWorkbook.Protect Password:=SHEET_PWD, Structure:=True, Windows:=False
    End If
    restoreWbProtect = False
    On Error GoTo 0
End Sub

Public Sub ApplySummaryProtection()
    Dim ws As Worksheet
    Set ws = ConfigSheet()
    If ws Is Nothing Then Exit Sub
    AllowVbaWrites ws
    ws.Cells.Locked = True
    ws.Range(YEAR_CELL).Locked = False
    ws.Range(MONTH_CELL).Locked = False
    StylePeriodControls ws
    On Error Resume Next
    ws.Protect Password:=SHEET_PWD, UserInterfaceOnly:=True, DrawingObjects:=True, Contents:=True, Scenarios:=True, AllowFormattingColumns:=True
    On Error GoTo 0
End Sub

Private Sub UnlistMargin(ByVal ws As Worksheet)
    Dim i As Long
    On Error Resume Next
    For i = ws.ListObjects.Count To 1 Step -1
        ws.ListObjects(i).Unlist
    Next i
    On Error GoTo 0
End Sub

Private Sub EnsureSortButton(ByVal ws As Worksheet)
    Dim b As Button
    Dim shp As Shape
    On Error Resume Next
    For Each b In ws.Buttons
        If InStr(1, b.OnAction, "SortByActiveColumn", vbTextCompare) > 0 Then b.Delete
    Next b
    For Each shp In ws.Shapes
        If InStr(1, shp.OnAction, "SortByActiveColumn", vbTextCompare) > 0 Or shp.Name = "SortBtn" Then shp.Delete
    Next shp
    On Error GoTo 0
    Set shp = ws.Shapes.AddShape(msoShapeRoundedRectangle, ws.Range("K1").Left, ws.Range("A1").Top, 72, 20)
    shp.Name = "SortBtn"
    shp.OnAction = "'" & ThisWorkbook.Name & "'!ProjectMargins.SortByActiveColumn"
    shp.Fill.ForeColor.RGB = RGB(46, 160, 67)
    shp.Line.Visible = msoFalse
    With shp.TextFrame
        .Characters.Text = "Sort"
        .Characters.Font.Name = SHEET_FONT
        .Characters.Font.Size = 11
        .Characters.Font.Bold = True
        .Characters.Font.Color = RGB(255, 255, 255)
        .HorizontalAlignment = xlCenter
        .VerticalAlignment = xlCenter
    End With
End Sub

Private Sub ApplyLocationFont(ByVal ws As Worksheet)
    Dim last As Long
    last = UsedLastRow(ws)
    If last < 1 Then last = HEADER_ROW
    With ws.Range(ws.Cells(1, 1), ws.Cells(last, LAST_COL)).Font
        .Name = SHEET_FONT
        .Size = 11
    End With
End Sub

' Floor widths so ##### does not show. Do not shrink — users may widen Notes.
Private Sub FitLocationColumns(ByVal ws As Worksheet)
    EnsureMinWidth ws, "A", 14
    EnsureMinWidth ws, "B:D", 16
    EnsureMinWidth ws, "E", 8
    EnsureMinWidth ws, "F:H", 16
    EnsureMinWidth ws, "I", 8
    EnsureMinWidth ws, "J", 16
    EnsureMinWidth ws, "K", 12
    EnsureMinWidth ws, "L", 22
    EnsureMinWidth ws, "M", 16
    EnsureMinWidth ws, "N", 22
    EnsureMinWidth ws, "O", 12
    EnsureMinWidth ws, "P", 40
    EnsureMinWidth ws, "Q", 12
    EnsureMinWidth ws, "R", 14
    EnsureMinWidth ws, "S", 8
End Sub

Private Sub EnsureMinWidth(ByVal ws As Worksheet, ByVal cols As String, ByVal minW As Double)
    Dim c As Range
    For Each c In ws.Columns(cols).Columns
        If c.ColumnWidth < minW Then c.ColumnWidth = minW
    Next c
End Sub

Private Sub FreezeHeader(ByVal ws As Worksheet)
    Dim prev As Worksheet
    Set prev = ActiveSheet
    On Error Resume Next
    ws.Activate
    With ActiveWindow
        If .SplitRow <> HEADER_ROW Or Not .FreezePanes Then
            .FreezePanes = False
            .SplitColumn = 0
            .SplitRow = HEADER_ROW
            .FreezePanes = True
        End If
    End With
    prev.Activate
    On Error GoTo 0
End Sub

Private Sub StylePeriodControls(ByVal ws As Worksheet)
    ws.Range("A5,C5," & YEAR_CELL & "," & MONTH_CELL).Font.Bold = True
    ws.Range(YEAR_CELL & "," & MONTH_CELL).Interior.Color = RGB(255, 255, 0)
    With ws.Range("A5:D5")
        .Borders.LineStyle = xlContinuous
        .Borders.Weight = xlMedium
        .Borders.Color = RGB(0, 0, 0)
    End With
End Sub

Private Sub ProtectLocationSheets()
    Dim sh As Variant
    Dim ws As Worksheet
    For Each sh In LocationSheets()
        Set ws = Nothing
        On Error Resume Next
        Set ws = ThisWorkbook.Worksheets(CStr(sh(0)))
        On Error GoTo 0
        If Not ws Is Nothing Then ApplyLocationProtection ws
    Next sh
End Sub

Private Sub ApplyLocationProtection(ByVal ws As Worksheet)
    Dim last As Long
    AllowVbaWrites ws
    UnlistMargin ws
    ws.Cells(HEADER_ROW, 6).Value = "Revenue"
    ws.Cells(HEADER_ROW, 7).Value = "Cost"
    ws.Cells(HEADER_ROW, 8).Value = "GP$"
    ws.Cells(HEADER_ROW, 9).Value = "GP%"
    ws.Cells(HEADER_ROW, 18).Value = "Sales Order"
    ws.Cells(HEADER_ROW, 19).Value = "Split"
    ws.Cells.Locked = True
    last = DataLastRow(ws)
    If last < FIRST_DATA_ROW Then last = FIRST_DATA_ROW
    FillPeriodColumn ws, last, CurrentPeriod()
    ws.Range(ws.Cells(FIRST_DATA_ROW, COL_NOTES), ws.Cells(last, COL_NOTES)).Locked = False
    ApplyLocationFont ws
    FitLocationColumns ws
    FreezeHeader ws
    EnsureSortButton ws
    On Error Resume Next
    ws.Protect Password:=SHEET_PWD, UserInterfaceOnly:=True, DrawingObjects:=False, Contents:=True, Scenarios:=True, AllowFiltering:=True, AllowFormattingColumns:=True
    On Error GoTo 0
End Sub

' Unprotect only. Re-lock with ApplySummaryProtection when the write is done.
' Re-protecting here made FormatConditions / Cells.Locked / AutoFit throw 1004.
Private Sub AllowVbaWrites(ByVal ws As Worksheet)
    If ws Is Nothing Then Exit Sub
    If Not ws.ProtectContents Then Exit Sub
    On Error Resume Next
    ws.Unprotect SHEET_PWD
    Err.Clear
    On Error GoTo 0
End Sub

Private Function OpenCn() As Object
    Set OpenCn = ConnectSql(30)
    If OpenCn Is Nothing Then Err.Raise 5, , "Could not open SQL (tried MSOLEDBSQL19, MSOLEDBSQL, SQLOLEDB)."
End Function

' Returns Nothing if SQL is unreachable. Notes use this so a down DB does not throw.
Private Function ConnectSql(ByVal seconds As Long) As Object
    Dim cn As Object
    Set cn = CreateObject("ADODB.Connection")
    cn.ConnectionTimeout = seconds
    cn.CommandTimeout = seconds
    On Error Resume Next
    cn.Open "Provider=MSOLEDBSQL19;Server=" & SQL_SERVER & ";Database=" & SQL_DB & ";UID=" & SQL_USER & ";PWD=" & SQL_PWD & ";Encrypt=yes;TrustServerCertificate=yes;"
    If cn.State = 1 Then GoTo Ok
    Err.Clear
    cn.Open "Provider=MSOLEDBSQL;Server=" & SQL_SERVER & ";Database=" & SQL_DB & ";UID=" & SQL_USER & ";PWD=" & SQL_PWD & ";Encrypt=yes;TrustServerCertificate=yes;"
    If cn.State = 1 Then GoTo Ok
    Err.Clear
    cn.Open "Provider=SQLOLEDB;Server=" & SQL_SERVER & ";Database=" & SQL_DB & ";UID=" & SQL_USER & ";PWD=" & SQL_PWD & ";"
    If cn.State = 1 Then GoTo Ok
    Exit Function
Ok:
    Set ConnectSql = cn
End Function

Private Function Nz(ByVal v As Variant) As String
    If IsNull(v) Then Nz = "" Else Nz = CStr(v)
End Function
