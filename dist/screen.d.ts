import { PNG } from "pngjs";
export type Platform = "android" | "ios";
export declare function capture(platform: Platform, opts?: {
    serial?: string;
    udid?: string;
}): Promise<Buffer>;
/** Bilinear resize to a target width, keeping aspect ratio. */
export declare function resizeToWidth(src: PNG, width: number): PNG;
export type DiffRegion = {
    fromY: number;
    toY: number;
    fromPct: number;
    toPct: number;
    changedPct: number;
};
export type CompareResult = {
    width: number;
    height: number;
    /** Original sizes before normalising to the same width. */
    sizes: {
        a: [number, number];
        b: [number, number];
    };
    changedPixels: number;
    changedPct: number;
    /** Horizontal bands where the images differ, top to bottom. */
    regions: DiffRegion[];
    /** a | b | diff side by side. */
    sideBySide: Buffer;
};
/** Group changed rows into bands; tiny gaps are merged so one bar is one region. */
export declare function diffRegions(rowCounts: number[], width: number, maxRegions?: number): DiffRegion[];
export declare function compare(aBuf: Buffer, bBuf: Buffer, opts?: {
    width?: number;
    threshold?: number;
}): CompareResult;
export declare function compareFiles(a: string, b: string, opts?: {
    width?: number;
    threshold?: number;
}): Promise<CompareResult>;
