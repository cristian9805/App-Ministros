' Ejecuta run-background.js con Node y sin ventana. El argumento "detener" cierra la app.
' run-background.js usa "inicio" para agregar Ministros a la carpeta Inicio de Windows.
Option Explicit
Dim shell, script, command, action, shortcut
Set shell = CreateObject("WScript.Shell")
If WScript.Arguments.Count > 0 Then action = WScript.Arguments(0)

If action = "inicio" Then
    Set shortcut = shell.CreateShortcut(shell.SpecialFolders("Startup") & "\Ministros.lnk")
    shortcut.TargetPath = shell.ExpandEnvironmentStrings("%SystemRoot%\System32\wscript.exe")
    shortcut.Arguments = """" & WScript.ScriptFullName & """"
    shortcut.Description = "Abre Ministros sin ventana"
    shortcut.Save
    WScript.Quit
End If

script = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName) & "\run-background.js"
command = "node.exe """ & script & """"
If action = "detener" Then command = command & " detener"
' 0 oculta la ventana. False evita esperar a que la app termine.
shell.Run command, 0, False
