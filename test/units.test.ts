import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { parseDevices, parseDevtoolsSockets, parsePs } from '../src/adb.js';
import { parseArgs } from '../src/cli.js';
import { compare, diffRegions } from '../src/screen.js';
import { foldConsole, pickPage } from '../src/webview.js';

describe('adb parsing', () => {
  it('finds WebView and Chrome DevTools sockets once each', () => {
    const unix = [
      '0000000000000000: 00000002 00000000 00010000 0001 01 123456 @webview_devtools_remote_31736',
      '0000000000000000: 00000003 00000000 00000000 0001 03 123457 @webview_devtools_remote_31736',
      '0000000000000000: 00000002 00000000 00010000 0001 01 123458 @chrome_devtools_remote',
      '0000000000000000: 00000002 00000000 00010000 0001 01 123459 /dev/socket/zygote',
    ].join('\n');
    expect(parseDevtoolsSockets(unix)).toEqual([
      { socket: 'webview_devtools_remote_31736', pid: 31736, kind: 'webview' },
      { socket: 'chrome_devtools_remote', pid: null, kind: 'chrome' },
    ]);
  });
  it('maps pids to names and skips unauthorized devices', () => {
    expect(parsePs('  PID NAME\n31736 com.eum.chaedle\n  518 zygote64\n').get(31736)).toBe('com.eum.chaedle');
    expect(parseDevices('List of devices attached\nRFCX914 unauthorized usb:7-1\nemulator-5554 device product:x\n\n')).toEqual({
      ready: ['emulator-5554'],
      other: ['RFCX914 (unauthorized)'],
    });
  });
});

describe('page selection', () => {
  const page = (url: string, visible: boolean) => ({ id: url, type: 'page', title: url, url, webSocketDebuggerUrl: '', description: JSON.stringify({ visible }) });
  const pages = [page('https://a/one', false), page('https://a/two', true)];
  it('prefers the visible page, then index, then URL part', () => {
    expect(pickPage(pages)!.url).toBe('https://a/two');
    expect(pickPage(pages, '0')!.url).toBe('https://a/one');
    expect(pickPage(pages, 'one')!.url).toBe('https://a/one');
    expect(pickPage(pages, 'nope')).toBeUndefined();
  });
});

describe('console folding', () => {
  it('counts identical messages', () => {
    const e = { level: 'error', text: 'x', source: 's' };
    expect(foldConsole([e, e, { ...e, text: 'y' }])).toEqual([{ ...e, count: 2 }, { ...e, text: 'y', count: 1 }]);
  });
});

describe('cli args', () => {
  it('parses flags, booleans and passthrough', () => {
    expect(parseArgs(['build', 'run', '--max', '3', '--json', '--', './gradlew', 'assembleDebug'])).toEqual({
      pos: ['build', 'run'],
      flags: { max: '3', json: true },
      rest: ['./gradlew', 'assembleDebug'],
    });
    expect(parseArgs(['webview', 'dom', '--app=com.x', '-o', 'f.png']).flags).toEqual({ app: 'com.x', o: 'f.png' });
  });
});

function solid(w: number, h: number, rgb: [number, number, number], band?: { y0: number; y1: number; rgb: [number, number, number] }) {
  const p = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = band && y >= band.y0 && y < band.y1 ? band.rgb : rgb;
      const i = (y * w + x) * 4;
      p.data[i] = c[0];
      p.data[i + 1] = c[1];
      p.data[i + 2] = c[2];
      p.data[i + 3] = 255;
    }
  return PNG.sync.write(p);
}

describe('screen compare', () => {
  it('normalises different densities and locates the differing band', () => {
    // Same layout at 2x and 3x, but the 3x one has a dark top bar (e.g. a missing safe-area background).
    const a = solid(200, 400, [255, 255, 255]);
    const b = solid(300, 600, [255, 255, 255], { y0: 0, y1: 60, rgb: [0, 0, 0] });
    const r = compare(a, b);
    expect(r.width).toBe(200);
    expect(r.changedPct).toBeCloseTo(10, 0);
    expect(r.regions).toHaveLength(1);
    expect(r.regions[0]).toMatchObject({ fromPct: 0, toPct: 10 });
    expect(PNG.sync.read(r.sideBySide).width).toBe(200 * 3 + 16);
  });
  it('identical images differ by 0', () => {
    const a = solid(50, 50, [10, 20, 30]);
    expect(compare(a, a).changedPct).toBe(0);
  });
  it('merges rows separated by tiny gaps', () => {
    const rows = new Array(100).fill(0);
    rows[10] = rows[11] = rows[13] = 5;
    rows[80] = 5;
    expect(diffRegions(rows, 10).map((r) => [r.fromY, r.toY])).toEqual([[10, 13], [80, 80]]);
  });
});
