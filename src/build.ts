/**
 * Turn a long native build log (Gradle, Kotlin/Java, CMake/NDK, xcodebuild,
 * CocoaPods, Metro) into the few lines an agent actually needs.
 */

export type BuildTool =
  "gradle" | "xcodebuild" | "cocoapods" | "metro" | "unknown";

export type BuildIssue = {
  tool: BuildTool;
  kind: string;
  message: string;
  file?: string;
  line?: number;
  /** a few lines around the error, trimmed */
  context?: string[];
};

export type BuildSummary = {
  tools: BuildTool[];
  failed: boolean;
  /** e.g. ":app:compileDebugKotlin" or "CompileSwift ..." */
  failedTasks: string[];
  issues: BuildIssue[];
  /** "What went wrong" / "Try" style hints from the tool itself */
  hints: string[];
  totalLines: number;
  /** issues found before the --max cut */
  totalIssues: number;
};

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export function stripAnsi(s: string) {
  return s.replace(ANSI, "").replace(/\r(?!\n)/g, "\n");
}

function detectTools(text: string): BuildTool[] {
  const tools: BuildTool[] = [];
  if (
    /> Task :|BUILD FAILED in|FAILURE: Build failed|gradlew|Execution failed for task/.test(
      text,
    )
  )
    tools.push("gradle");
  if (
    /\*\* BUILD FAILED \*\*|xcodebuild|CompileSwift|CompileC |Ld .*normal|ProcessInfoPlistFile|PhaseScriptExecution/.test(
      text,
    )
  )
    tools.push("xcodebuild");
  if (/pod install|Analyzing dependencies|\[!\] |CocoaPods/.test(text))
    tools.push("cocoapods");
  if (
    /Metro|BUNDLE |Unable to resolve module|SyntaxError: .*\(\d+:\d+\)|error: bundling failed/.test(
      text,
    )
  )
    tools.push("metro");
  return tools.length ? tools : ["unknown"];
}

type Rule = {
  tool: BuildTool;
  kind: string;
  re: RegExp;
  build: (m: RegExpMatchArray) => Partial<BuildIssue>;
};

const RULES: Rule[] = [
  // Metro / Babel
  {
    tool: "metro",
    kind: "resolve",
    re: /(Unable to resolve module \S+)(?: from (\/[^:\s]+))?/,
    build: (m) => ({ message: m[1], file: m[2] }),
  },
  {
    tool: "metro",
    kind: "syntax",
    re: /^(?:error: )?SyntaxError: (\S+?): (.+?) \((\d+):\d+\)/,
    build: (m) => ({
      file: m[1],
      line: +m[3]!,
      message: `SyntaxError: ${m[2]}`,
    }),
  },
  // Kotlin: e: file:///path/Foo.kt:12:5 Unresolved reference: bar
  {
    tool: "gradle",
    kind: "kotlin",
    re: /^e: (?:file:\/\/)?(\/[^:\s]+\.kts?):(\d+):(?:\d+:?)?\s*(.+)$/,
    build: (m) => ({ file: m[1], line: +m[2]!, message: m[3] }),
  },
  // Java / javac: /path/Foo.java:12: error: cannot find symbol
  {
    tool: "gradle",
    kind: "java",
    re: /^(\/[^:\s]+\.java):(\d+): error: (.+)$/,
    build: (m) => ({ file: m[1], line: +m[2]!, message: m[3] }),
  },
  // Clang / Swift / CMake (both Android NDK and Xcode): /path/x.cpp:12:3: error: ...
  {
    tool: "unknown",
    kind: "compiler",
    re: /^(\/[^:\s]+\.(?:c|cc|cpp|cxx|h|hpp|m|mm|swift)):(\d+):(?:\d+:)?\s*(?:fatal )?error: (.+)$/,
    build: (m) => ({ file: m[1], line: +m[2]!, message: m[3] }),
  },
  {
    tool: "unknown",
    kind: "cmake",
    re: /^CMake Error at ([^:]+):(\d+)/,
    build: (m) => ({ file: m[1], line: +m[2]!, message: "CMake Error" }),
  },
  // Android resource linking / manifest merger
  {
    tool: "gradle",
    kind: "aapt",
    re: /^ERROR:\s*(\/\S+?):?\s*(AAPT: .+)$/,
    build: (m) => ({ file: m[1], message: m[2] }),
  },
  {
    tool: "gradle",
    kind: "manifest",
    re: /^(\/\S+AndroidManifest\.xml):(\d+):\d+-\d+:? Error:\s*$/,
    build: (m) => ({
      file: m[1],
      line: +m[2]!,
      message: "Manifest merger failed",
    }),
  },
  {
    tool: "gradle",
    kind: "dependency",
    re: /^\s*> (Could not (?:find|resolve) (?!all files|all dependencies).+)$/,
    build: (m) => ({ message: m[1] }),
  },
  {
    tool: "gradle",
    kind: "duplicate-class",
    re: /^\s*Duplicate class (\S+) found in modules (.+)$/,
    build: (m) => ({ message: `Duplicate class ${m[1]} in ${m[2]}` }),
  },
  // Xcode linker
  {
    tool: "xcodebuild",
    kind: "linker",
    re: /^(?:ld|clang): error: (.+)$/,
    build: (m) => ({ message: m[1] }),
  },
  {
    tool: "xcodebuild",
    kind: "linker",
    re: /^Undefined symbols? for architecture (\S+):$/,
    build: (m) => ({ message: `Undefined symbols for ${m[1]}` }),
  },
  {
    tool: "xcodebuild",
    kind: "xcode",
    re: /^error: (.+)$/,
    build: (m) => ({ message: m[1] }),
  },
  {
    tool: "xcodebuild",
    kind: "signing",
    re: /^(.*(?:No profiles for|requires a development team|Signing for ".+" requires).*)$/,
    build: (m) => ({ message: m[1]!.trim() }),
  },
  // CocoaPods
  {
    tool: "cocoapods",
    kind: "pods",
    re: /^\[!\] (.+)$/,
    build: (m) => ({ message: m[1] }),
  },
];

const BOILERPLATE =
  /^(FAILURE: |\* (Try|What went wrong|Exception)|The following build commands failed|BUILD FAILED|\*\* BUILD FAILED)/;

const NOISE = [/^w: /, /^warning: /i, /deprecat/i, /^Note: /];

export function summarizeBuildLog(
  raw: string,
  opts: { maxIssues?: number; contextLines?: number } = {},
): BuildSummary {
  const text = stripAnsi(raw);
  const lines = text.split("\n");
  const tools = detectTools(text);
  const maxIssues = opts.maxIssues ?? 10;
  const ctxN = opts.contextLines ?? 2;

  const issues: BuildIssue[] = [];
  const seen = new Set<string>();
  const failedTasks = new Set<string>();
  const hints: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trimEnd();
    if (!line || NOISE.some((r) => r.test(line))) continue;

    const task =
      line.match(/Execution failed for task '([^']+)'/) ??
      line.match(/^> Task (\S+) FAILED/);
    if (task) failedTasks.add(task[1]!);
    const xcFail = line.match(/^The following build commands failed:$/);
    if (xcFail) {
      for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]!); j++)
        failedTasks.add(lines[j]!.trim());
    }

    // Gradle's own explanation block
    if (/^\* What went wrong:/.test(line)) {
      const block: string[] = [];
      for (
        let j = i + 1;
        j < lines.length &&
        !/^\* (Try|Exception|Get more help)/.test(lines[j]!);
        j++
      ) {
        const t = lines[j]!.trim();
        if (t) block.push(t);
      }
      hints.push(block.slice(0, 6).join(" "));
    }

    for (const rule of RULES) {
      const m = line.match(rule.re);
      if (!m) continue;
      const issue: BuildIssue = {
        tool: rule.tool === "unknown" ? tools[0]! : rule.tool,
        kind: rule.kind,
        message: "",
        ...rule.build(m),
      } as BuildIssue;
      const key = `${issue.file}:${issue.line}:${issue.message}`;
      if (seen.has(key)) break;
      seen.add(key);
      if (ctxN > 0) {
        // Context stops at a blank line, another error, or the tool's own boilerplate.
        issue.context = [];
        for (const l of lines.slice(i + 1, i + 1 + ctxN)) {
          if (!l.trim() || BOILERPLATE.test(l) || RULES.some((r) => r.re.test(l))) break;
          issue.context.push(l.trimEnd());
        }
        if (!issue.context.length) delete issue.context;
      }
      issues.push(issue);
      break;
    }
  }

  const failed =
    /BUILD FAILED|FAILURE: Build failed|\*\* (?:BUILD|ARCHIVE) FAILED \*\*|error: bundling failed|Command failed with exit code/.test(
      text,
    ) || issues.length > 0;

  return {
    tools,
    failed,
    failedTasks: [...failedTasks],
    issues: issues.slice(0, maxIssues),
    hints: [...new Set(hints)].slice(0, 3),
    totalLines: lines.length,
    totalIssues: issues.length,
  };
}

export function formatSummary(s: BuildSummary): string {
  const omitted = s.totalIssues - s.issues.length;
  const out: string[] = [];
  out.push(
    `${s.failed ? "FAILED" : "OK"} — ${s.tools.join("+")} — ${s.totalLines} log lines`,
  );
  if (s.failedTasks.length) out.push(`failed: ${s.failedTasks.join(", ")}`);
  for (const [i, it] of s.issues.entries()) {
    const loc = it.file ? `${it.file}${it.line ? `:${it.line}` : ""} ` : "";
    out.push(`${i + 1}. [${it.kind}] ${loc}${it.message}`);
    for (const c of it.context ?? []) out.push(`     ${c.trim()}`);
  }
  if (omitted > 0) out.push(`… ${omitted} more issues (raise --max)`);
  for (const h of s.hints) out.push(`hint: ${h}`);
  if (s.failed && !s.issues.length && !s.hints.length)
    out.push(
      "no known error pattern matched. Re-run with --tail 40 to see the end of the log.",
    );
  return out.join("\n");
}
