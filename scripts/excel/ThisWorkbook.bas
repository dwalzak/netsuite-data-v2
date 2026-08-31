' Paste this into ThisWorkbook (not a module): Alt+F11 -> ThisWorkbook

Private Sub Workbook_SheetChange(ByVal Sh As Object, ByVal Target As Range)
    ProjectMargins.OnSheetChange Sh, Target
End Sub

Private Sub Workbook_Open()
    On Error Resume Next
    ProjectMargins.ApplyAllProtection
End Sub
