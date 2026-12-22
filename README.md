# Homecast

Share files and screens between your Windows PCs and Android phones on the same Wi-Fi. Cast a PC to another device, use a PC, phone or tablet as a second display, or show your phone on the PC.

**[Download the latest version](https://github.com/showaibbinnasir/homecastpro/releases/latest)** for 64-bit Windows 10 or 11 (`.exe`) and Android 8 or newer (`.apk`), and install it on every device you want to connect.

## Use it

1. Open Homecast on both PCs. If Windows Firewall asks, allow private networks.
2. On the PC you want to watch from, click the other PC and enter its password.
3. On the other PC, choose **Mirror** or **Second display**, then press **Allow**.

The first second display installs the [Virtual Display Driver](https://github.com/VirtualDrivers/Virtual-Display-Driver) on the main PC, after Windows asks for permission. Remove it with the **Second display driver** button.

To send files, press **Send files** while connected, or drag them onto the picture or onto a device in the list. They arrive in the Homecast folder in Downloads.

### On a phone or tablet

Open Homecast, tap the PC and enter its password. Then send photos, videos, music or any file, or use **Share** in another app and pick Homecast. Under **Screens** you can see the PC's screen, use the phone as a second display, or show the phone on the PC. The PC asks before each of these.

Homecast looks for a new version when it opens and asks before updating itself. **Updates** at the top checks at any time.

## How it works

| File | What it does |
| --- | --- |
| `src/net.js` | Finds PCs (UDP 47801) and runs the password-protected control channel (TCP 47800) |
| `src/displays.js` | Switches virtual displays on and off through the Windows display API |
| `src/main.js` | Windows, settings and permissions |
| `src/ui/app.js` | The interface, and the encrypted WebRTC video and sound |
| `src/ui/files.js` | Sends files over the same encrypted connection |
| `src/updater.js` | Downloads and installs new versions from the GitHub releases |
| `src/received-files.js` | Saves received files safely |
| `phone/` | The phone app's screens and its end of the protocol. It shares `common.js`, `files.js` and `updates.js` with the PC app |
| `android/` | The Android app around them: discovery, gallery, share menu, screen capture, notifications and updates |
| `driver/` | The unmodified signed display driver, its setup script and licences |

The password is never sent. Each side proves it knows it, and five wrong tries lock a PC out for a minute.

## Develop

Needs Node.js 22.

```
npm ci
npm start             # run the app
npm run build         # make the installer in dist/ (on Windows)
npm run test:linux    # app tests on Linux
npm run test:windows  # installs a display driver: use a throwaway PC
node phone/build.js && (cd android && ./gradlew assembleDebug)   # make a test APK
TESTS=android npm run test:linux   # test it in a running emulator
```

## Release a new version

The APK is signed with a key kept in two repository secrets, `ANDROID_KEY` (the key file in base64) and `ANDROID_KEY_PASSWORD`. Keep a private copy: without that key, phones can't be updated.

1. Run `npm version 1.2.0 --no-git-tag-version`, with your new number.
2. Add a `## 1.2.0` section to `CHANGELOG.md`. It becomes the release notes.
3. Push to `main`.

GitHub tests the app on Linux, real Windows and an Android emulator, builds the installer and APK, and publishes the release with a checksum. Installed copies then offer the update. The pipeline also proves updating works: an older copy must update itself before the release, and again from GitHub after it. If a test fails, nothing is released. Pushes that don't change the version are only tested.
