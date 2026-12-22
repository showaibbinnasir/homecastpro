# Changelog

## 1.1.1

First public release. If you have an earlier 1.1.0 installer, replace it: second displays did not work in it.

- Use another PC as a second display, not only a mirror. The main PC chooses when a device connects and can switch it at any time.
- Connect several devices at once: up to four second displays, plus mirrors.
- Turn sound on or off, and disconnect, for each device separately.
- The first second display installs a signed display driver, after Windows asks for permission. It can be removed from inside the app.
- Fixed: a file needed for second displays was missing from the installer, and driver setup failed when Homecast was started from PowerShell 7.

Windows may show "Windows protected your PC" because the installer isn't signed with a paid certificate. Choose **More info**, then **Run anyway**.

## 1.1.0 (not published)

- Added second displays and several devices at once.

## 1.0.0 (not published)

- Find other PCs on the same Wi-Fi, connect with a password, and cast the screen and sound after the host allows it.
