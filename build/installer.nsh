; Added to the Windows installer that electron-builder makes ("nsis.include" in package.json).
;
; NSIS greys out Install, without a word, when a whole drive such as D:\ is
; chosen. Here a drive may be chosen, and Evora goes into a folder of its own
; on it. It is never put into the drive itself, because uninstalling removes
; the whole folder that Evora is in.

!include "FileFunc.nsh"
!include "LogicLib.nsh"

!macro customHeader
  !ifndef BUILD_UNINSTALLER
    AllowRootDirInstall true

    ; Runs just before the section that installs. After the directory page
    ; electron-builder has already added the folder to the drive (D:\\Evora).
    Section "-Folder"
      Push $0
      Push $1
      ${GetRoot} "$INSTDIR" $0
      ${If} $INSTDIR == $0
      ${OrIf} $INSTDIR == "$0\"
        ${If} ${Silent}
          ; Asked for on the command line (/D=): nobody is there to be told, so nothing is installed.
          SetErrorLevel 2
          Quit
        ${EndIf}
        StrCpy $INSTDIR "$0\${APP_FILENAME}"
      ${Else}
        StrCpy $1 $INSTDIR 3 1
        ${If} $1 == ":\\"
          StrCpy $0 $INSTDIR 3
          StrCpy $1 $INSTDIR "" 4
          StrCpy $INSTDIR "$0$1"
        ${EndIf}
      ${EndIf}
      Pop $1
      Pop $0
    SectionEnd
  !endif
!macroend
