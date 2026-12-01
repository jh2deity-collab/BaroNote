' BaroNote for phones — API on the LAN and HTTPS web app on port 3443, in the background.
Set sh = CreateObject("WScript.Shell")
dir = Replace(WScript.ScriptFullName, WScript.ScriptName, "")
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "baronote.ps1"" -Mobile", 0, False
