/**
 * Turn a long native build log (Gradle, Kotlin/Java, CMake/NDK, xcodebuild,
 * CocoaPods, Metro) into the few lines an agent actually needs.
 */
export type BuildTool = "gradle" | "xcodebuild" | "cocoapods" | "metro" | "unknown";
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
export declare function stripAnsi(s: string): string;
export declare function summarizeBuildLog(raw: string, opts?: {
    maxIssues?: number;
    contextLines?: number;
}): BuildSummary;
export declare function formatSummary(s: BuildSummary): string;
