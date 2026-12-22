@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "fx=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319"
"%fx%\csc.exe" /nologo /target:winexe /optimize+ /out:"%~1" /win32icon:setup.ico /win32manifest:setup.manifest ^
 /reference:"%fx%\WPF\PresentationFramework.dll","%fx%\WPF\PresentationCore.dll","%fx%\WPF\WindowsBase.dll",System.Xaml.dll,System.Windows.Forms.dll ^
 /resource:setup.xaml,layout /resource:banner.png,banner /resource:..\icons\128x128.png,logo Setup.cs
exit /b %errorlevel%
