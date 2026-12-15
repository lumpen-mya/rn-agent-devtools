# rn-agent-devtools

React Native debugging tools built for coding agents (Claude Code, Cursor, Codex, …) and usable by humans:

- **Look inside the WebView of a running app.** Get a DOM outline, console errors, JS eval, safe-area and dark-mode state, and a screenshot. Existing agent tools for RN see the React Native JS runtime only, not what runs inside `react-native-webview`.
- **Compare screens.** Compare iOS vs Android or before vs after at a common width. You get the diff % and *where* it differs ("y 0–6%": status bar or safe area), not a wall of pixels.
- **Shrink native build logs.** Gradle, Kotlin/Java, CMake, xcodebuild, CocoaPods and Metro logs become failed tasks plus `file:line` errors.

There are three ways to use it, all from one package:

| | |
|---|---|
| **CLI** | `rn-agent-devtools webview console --level error` |
| **Claude Code skill** | `rn-agent-devtools install-skill`. The agent reads the skill only when it needs it, so it costs no context otherwise. |
| **MCP server** | `rn-agent-devtools mcp` (stdio), for clients without a shell. |

## When to use

Reach for this package when the task sounds like:

- "Why is the page inside the WebView broken?" / "read the console errors of the WebView in the running app"
- "Check the safe area / dark mode state inside the WebView on the emulator"
- "Does this screen look the same on iOS and Android?" / "what changed on this screen after my fix?"
- "The Gradle / xcodebuild / CocoaPods build failed: find the actual error" (instead of reading thousands of log lines)

```sh
npm install -g rn-agent-devtools && rn-agent-devtools install-skill
```

For coding agents (Claude Code, Codex, Cursor, …), install the agent skill so the agent knows when and how to use it:

```sh
npx skills add lumpen-mya/rn-agent-devtools
```

## Install

```sh
npm i -g rn-agent-devtools
rn-agent-devtools install-skill            # Claude Code: ~/.claude/skills (use --project for ./.claude/skills)
# or MCP:
claude mcp add rn-agent-devtools -- rn-agent-devtools mcp
```

Requires Node 20+. WebView and Android commands need `adb`; iOS screen capture needs macOS with Xcode.

## WebView

```console
$ rn-agent-devtools webview targets
com.example.app (pid 31736)
  [0] * Home — https://example.com/home

$ rn-agent-devtools webview console --level error
javascript:error ×12 Access to XMLHttpRequest at 'https://…' has been blocked by CORS policy …

$ rn-agent-devtools webview insets
{ "envSafeAreaInset": { "top": "51px", "bottom": "24px", … },
  "cssVariables": { "--safe-area-inset-top": "51px", … },
  "colorScheme": { "prefersDark": false, "htmlClass": "dark", "htmlBackground": "rgb(16, 20, 18)", … } }

$ rn-agent-devtools webview dom --max 400
Home — https://example.com/home — viewport 411x769 @2.625x, scrollY 0
<div#root>
  <header> [sticky]
    <h1> "Welcome"
    <a href=/guide> "Guide"
…
```

Also available: `webview eval "<js>"` and `webview screenshot -o file.png [--full]`. Select with `--app <package|pid>`, `--page <index|url-part>`, `--serial <adb serial>`.

How it works: every Android WebView with debugging enabled listens on an abstract socket `webview_devtools_remote_<pid>`. The tool finds it, `adb forward`s it to a free port and speaks the Chrome DevTools Protocol. The forward is removed afterwards.
- **Frozen apps.** Android freezes cached background apps, and their socket then hangs instead of answering. The tool detects this and brings the app to the foreground.
- **Several devices.** All ready devices are searched; unauthorized ones are skipped with a hint.

Already using [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp)? It can attach to the same socket for a full DevTools experience: `adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>` then `--wsEndpoint=ws://127.0.0.1:9333/devtools/browser`. This tool automates the discovery and keeps the output short.

## Screens

Example output (illustrative):

```console
$ rn-agent-devtools screen capture android -o android.png
$ rn-agent-devtools screen capture ios -o ios.png
$ rn-agent-devtools screen compare ios.png android.png -o diff.png
8.4% of pixels differ (compared at 540x1170; a 1179x2556, b 1080x2400)
  y 0%–5.1% (0–59px): 91.3% changed
  y 94.2%–100% (1102–1170px): 40.2% changed
side by side (a | b | diff): /abs/path/diff.png
```

## Builds

```console
$ rn-agent-devtools build run -- ./gradlew assembleDebug
FAILED — gradle — 2311 log lines
failed: :app:compileDebugKotlin
1. [kotlin] /…/MainActivity.kt:14 Unresolved reference: ReactActivityDelegateWrapper
2. [kotlin] /…/MainActivity.kt:22 Type mismatch: inferred type is String? but String was expected
hint: Execution failed for task ':app:compileDebugKotlin'. > Compilation error. See log for more details
```

`build summarize [file|-]` does the same for an existing log. `--json` gives structured output and `--tail 40` appends the raw end of the log.

## MCP tools

`webview_targets`, `webview_eval`, `webview_console`, `webview_dom`, `webview_insets`, `webview_screenshot`, `screen_capture`, `screen_compare`, `build_summarize`.

## Roadmap

- iOS simulator WebViews (WebKit Inspector protocol)
- iOS screen capture uses `xcrun simctl io booted screenshot`; it is implemented but not yet verified on macOS
- RN runtime logs and WebView console in one stream
- More build patterns (send a log that was not summarized well as an issue)

Pairs well with [react-native-webview-native-feel](https://github.com/lumpen-mya/react-native-webview-native-feel), which injects safe-area CSS variables and the app's color scheme into WebViews. `webview insets` shows whether that worked.

## License

MIT
