# LoanVest Hub for Windows

A thin desktop frame around https://hub.loanvestcapital.com. The Hub itself always loads from the website, so
publishing in Lovable updates it right away. This app only adds: pop-ups over every window (the Hub's own
`/desktop-popup` page), the system tray, start with Windows, unread count on the taskbar, a flash on calls,
and automatic updates.

## Release a new version
1. Change `version` in `package.json` (for example 1.0.1) and commit.
2. In GitHub, create a release with tag `v1.0.1` (Releases → Draft a new release → choose a tag → type `v1.0.1`
   → Create new tag → Publish). GitHub builds `LoanVest-Hub-Setup-1.0.1.exe` and attaches it (about 5 minutes).
3. Installed apps download it in the background and switch over the next time they restart.

## Security
The website runs with no Node access (context isolation + sandbox). The preload scripts expose only a few
messages, and they're accepted only from hub.loanvestcapital.com. Other sites open in the normal browser.
Microphone and notifications are allowed for the Hub only.
