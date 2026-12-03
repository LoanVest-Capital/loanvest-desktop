# LoanVest Hub for Windows

A thin desktop frame around https://hub.loanvestcapital.com. The Hub itself always loads from the website, so
publishing in Lovable updates it right away. This app only adds: pop-ups over every window (the Hub's own
`/desktop-popup` page), the system tray, start with Windows, unread count on the taskbar, a flash on calls,
and automatic updates.

## Release a new version
1. Change `version` in `package.json` (for example 1.0.6) and push.
2. That's it: GitHub builds `LoanVest-Hub-Setup-1.0.6.exe` and publishes the release by itself (about 5 minutes).
3. Installed apps download it in the background and install it the next time the computer sits idle for 20 minutes (or on the next restart).

Changes to the Hub itself never need this; they go live with every Lovable publish.

## Security
The website runs with no Node access (context isolation + sandbox). The preload scripts expose only a few
messages, and they're accepted only from hub.loanvestcapital.com. Other sites open in the normal browser.
Microphone and notifications are allowed for the Hub only.
