type Flags = Record<string, string | boolean>;
export declare function parseArgs(argv: string[]): {
    pos: string[];
    flags: Flags;
    rest: string[];
};
export declare function main(argv?: string[]): Promise<void>;
export {};
