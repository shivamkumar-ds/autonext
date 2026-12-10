# AutoNext — auto Next for Sahakar Paathshaala (Mission Saksham)

Opens https://sahakarpaathshaala.nucfdc.in inside the app. When a video finishes, AutoNext taps the
Next arrow by itself, and the next video starts. If a question/test is on screen it waits for you.

- Green pill (bottom-left): tap to turn AutoNext on/off, or cancel the next tap.
- ⚙ Teach: if the Next arrow isn't found, tap Teach and then tap the arrow once.
- Screen stays on while AutoNext is open.

## Build (GitHub does it)
1. Public repo `autonext`, upload `overlay/`, `tool/`, `README.md`.
2. Settings → Secrets → Actions: `SIGNING_KEY`, `SIGNING_PASSWORD` (same values as VidGrab).
3. Add `.github/workflows/build-autonext.yml` (Add file → Create new file).
4. Green run → Releases → **AutoNext.apk**. Share link: https://github.com/shivamkumar-ds/autonext/releases/latest

## Fix the script without reinstalling
Edit `overlay/android/app/src/main/assets/autonext.js` and commit.
Every phone picks it up on the next app launch (open AutoNext, close, open again).

Made by Shivam Kumar, Surat People's Co-operative Bank
