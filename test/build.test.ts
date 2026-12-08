import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatSummary, summarizeBuildLog } from '../src/build.js';

const fx = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

describe('summarizeBuildLog', () => {
  it('gradle + kotlin: failed task, deduped errors with file:line, ignores warnings', () => {
    const s = summarizeBuildLog(fx('gradle-kotlin.log'));
    expect(s.tools).toContain('gradle');
    expect(s.failed).toBe(true);
    expect(s.failedTasks).toEqual([':app:compileDebugKotlin']);
    expect(s.issues.map((i) => [i.kind, i.line, i.message])).toEqual([
      ['kotlin', 14, 'Unresolved reference: ReactActivityDelegateWrapper'],
      ['kotlin', 22, 'Type mismatch: inferred type is String? but String was expected'],
    ]);
    expect(s.issues[0]!.file).toBe('/Users/dev/app/android/app/src/main/java/com/app/MainActivity.kt');
    expect(s.hints[0]).toMatch(/Execution failed for task ':app:compileDebugKotlin'/);
  });

  it('gradle dependency problems', () => {
    const s = summarizeBuildLog(fx('gradle-deps.log'));
    const kinds = s.issues.map((i) => i.kind);
    expect(kinds).toContain('dependency');
    expect(kinds).toContain('duplicate-class');
    expect(s.issues.find((i) => i.kind === 'dependency')!.message).toMatch(/react-native-gradle-plugin:0\.83\.1/);
  });

  it('xcodebuild: strips ANSI, finds swift error, linker error and failed commands', () => {
    const s = summarizeBuildLog(fx('xcode.log'));
    expect(s.tools).toContain('xcodebuild');
    expect(s.failed).toBe(true);
    expect(s.issues[0]).toMatchObject({ kind: 'compiler', line: 31, message: "cannot find 'RCTBundleURLProvider' in scope" });
    expect(s.issues.some((i) => i.kind === 'linker' && /Undefined symbols for arm64/.test(i.message))).toBe(true);
    expect(s.failedTasks).toHaveLength(2);
  });

  it('cocoapods', () => {
    const s = summarizeBuildLog(fx('pods.log'));
    expect(s.tools).toContain('cocoapods');
    expect(s.issues[0]).toMatchObject({ kind: 'pods', message: 'CocoaPods could not find compatible versions for pod "RNScreens":' });
  });

  it('metro unresolved module', () => {
    const s = summarizeBuildLog(fx('metro.log'));
    expect(s.tools).toContain('metro');
    expect(s.issues[0]).toMatchObject({ kind: 'resolve', file: '/Users/dev/app/src/screens/Home/index.tsx' });
    expect(s.issues[0]!.message).toMatch(/^Unable to resolve module @\/utils\/api\/moveIn$/);
  });

  it('formats a short summary and reports cut issues', () => {
    const s = summarizeBuildLog(fx('gradle-kotlin.log'), { maxIssues: 1 });
    const out = formatSummary(s);
    expect(out.split('\n')[0]).toMatch(/^FAILED — gradle/);
    expect(out).toMatch(/1 more issues/);
    expect(out.length).toBeLessThan(800);
  });

  it('clean log is OK', () => {
    expect(summarizeBuildLog('> Task :app:assembleDebug\nBUILD SUCCESSFUL in 3s\n').failed).toBe(false);
  });
});
