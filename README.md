# LoanVest Hub for Windows

A thin desktop frame around https://hub.loanvestcapital.com. The Hub itself always loads from the website, so
publishing in Lovable updates it right away. This app only adds: pop-ups over every window (the Hub's own
`/desktop-popup` page), the system tray, start with Windows, unread count on the taskbar, a flash on calls,
and automatic updates.

## Release a new version
1. Change `version` in `package.json` (for example 2.0.1) and push.
2. That's it: GitHub builds `LoanVest-Hub-Setup.exe` and publishes the release by itself (about 5 minutes).
3. Installed apps download it in the background and install it the next time the computer sits idle for 20 minutes (or on the next restart).

Changes to the Hub itself never need this; they go live with every Lovable publish.

The website runs with no Node access (context isolation + sandbox). The preload scripts expose only a few
messages, and they're accepted only from hub.loanvestcapital.com. Other sites open in the normal browser.
Microphone and notifications are allowed for the Hub only.

Locked down (2.0): Electron is pinned to an exact version (update it on purpose, never "latest"); Electron fuses
turn off running as plain Node / debugger flags / NODE_OPTIONS, encrypt saved cookies (sign-in) with Windows'
own protection, check the app archive for tampering, and load app code only from that archive.

Download link (always the newest): https://github.com/LoanVest-Capital/loanvest-desktop/releases/latest/download/LoanVest-Hub-Setup.exe
(also in the Hub's user menu, "Get the desktop app", on Windows browsers).

## Still to do
- Code signing (Azure Artifact Signing, ~$10/month): removes "Unknown publisher" and lets updates be verified by
  publisher. Then set `win.azureSignOptions` and the updater's publisher check.
- Mac: the code already handles Mac (Dock badge/bounce, menu bar icon, Cmd shortcuts, open at login, pop-ups top
  right, mic permission text). Building it needs an Apple Developer account ($99/yr) for signing + notarization
  (Mac auto-update requires a signed app) and a macos runner in the workflow.

## Security
