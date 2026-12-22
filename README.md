# Homecast

Cast one Windows PC's screen and sound to another on the same Wi-Fi, or use the other PC as a second display.

**[Download the latest version](https://github.com/showaibbinnasir/homecastpro/releases/latest)** for 64-bit Windows 10 or 11, and install it on every PC you want to connect.

## Use it

1. Open Homecast on both PCs. If Windows Firewall asks, allow private networks.
2. On the PC you want to watch from, click the other PC and enter its password.
3. On the other PC, choose **Mirror** or **Second display**, then press **Allow**.

The first second display installs the [Virtual Display Driver](https://github.com/VirtualDrivers/Virtual-Display-Driver) on the main PC, after Windows asks for permission. Remove it with the **Second display driver** button.

To send files, press **Send files** while connected, or drag them onto the picture or onto a device in the list. They arrive in the Homecast folder in Downloads.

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
```

## Release a new version

1. Run `npm version 1.2.0 --no-git-tag-version`, with your new number.
2. Add a `## 1.2.0` section to `CHANGELOG.md`. It becomes the release notes.
3. Push to `main`.

GitHub tests the app on Linux and real Windows, builds the installer, and publishes the release with a checksum. Installed copies then offer the update. The pipeline also proves updating works: an older copy must update itself before the release, and again from GitHub after it. If a test fails, nothing is released. Pushes that don't change the version are only tested.
