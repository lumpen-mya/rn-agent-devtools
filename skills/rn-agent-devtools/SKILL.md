---
name: rn-agent-devtools
description: Debug React Native apps from the terminal. Inspect a WebView inside the running Android app (DOM outline, console errors, JS eval, safe-area/theme state, screenshot), compare iOS vs Android or before/after screenshots, and shrink Gradle/Xcode/CocoaPods/Metro build logs to the real errors. Use when a WebView page in an RN app looks or behaves wrong, when checking safe-area/notch/dark-mode issues, when comparing platforms, or when a native build fails.
---

# rn-agent-devtools

Run `rn-agent-devtools <command>`. If it is not on PATH, install it with `npm i -g https://codeload.github.com/lumpen-mya/rn-agent-devtools/tar.gz/main`. Output is short on purpose; add `--json` for structured output.

## WebView inside the app (Android, needs adb)

Start here:

```sh
rn-agent-devtools webview targets          # apps with a debuggable WebView; * = visible page
```

Then pick what you need (add `--app <package>` / `--page <index|url-part>` when there are several):

| Goal | Command |
|---|---|
| What is on screen | `webview dom` (`--selector main`, `--boxes` for x,y,w,h, `--max 3000`) |
| Errors | `webview console --level error` (identical messages are folded as ×N) |
| Read state / run code | `webview eval "<js expression>"` (promises are awaited) |
| Notch / safe-area / dark mode | `webview insets` — `env(safe-area-inset-*)`, injected CSS vars, viewport, color scheme |
| Look at it | `webview screenshot -o /tmp/wv.png` then read the PNG |

Notes:
- If the app is in the background Android may freeze it; the tool brings it to the front automatically (`--no-wake` to disable).
- "No debuggable WebView found": the app must enable WebView debugging (`webviewDebuggingEnabled` on react-native-webview, on by default in debug builds).
- iOS WebViews are not supported yet. Use Safari Web Inspector.

## Screens

```sh
rn-agent-devtools screen capture android -o /tmp/android.png
rn-agent-devtools screen capture ios -o /tmp/ios.png          # booted simulator, macOS only
rn-agent-devtools screen compare /tmp/ios.png /tmp/android.png -o /tmp/diff.png
```

`compare` scales both images to the same width and prints the diff % and the vertical bands that differ, e.g. `y 0%–6%: 92% changed` points at the status bar or safe area. Read the side-by-side PNG (a | b | diff) only when the bands are not enough.

## Native build failures

```sh
rn-agent-devtools build run -- ./gradlew assembleDebug          # run and print only the summary
rn-agent-devtools build run -- xcodebuild -workspace ios/App.xcworkspace -scheme App build
rn-agent-devtools build summarize build.log                    # or pipe: ... 2>&1 | rn-agent-devtools build summarize
```

Prints failed tasks, errors as `file:line message`, and Gradle's "What went wrong". Do not read the raw log unless the summary says no pattern matched; then use `--tail 40`.
