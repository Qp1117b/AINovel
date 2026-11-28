// ║  Node.js 内置模块类型声明                                         ║
// ║  为 Node.js 内置模块提供类型声明，用于浏览器/混合环境             ║
// ╚══════════════════════════════════════════════════════════════════╝

type Buffer = Uint8Array & {
  toString(encoding: 'utf8' | 'base64' | 'hex'): string;
  write(str: string, encoding?: 'utf8' | 'base64' | 'hex'): number;
  copy(target: Buffer, targetStart?: number, sourceStart?: number, sourceEnd?: number): number;
  slice(start?: number, end?: number): Buffer;
  length: number;
  fill(value: number | string, start?: number, end?: number): Buffer;
  compare(other: Buffer): number;
  equals(other: Buffer): boolean;
  indexOf(value: string | Buffer | number, byteOffset?: number): number;
};

declare var Buffer: {
  new (data: ArrayBufferLike): Buffer;
  from(data: ArrayBufferLike): Buffer;
  from(str: string, encoding?: string): Buffer;
  alloc(size: number): Buffer;
  isBuffer(obj: unknown): boolean;
  concat(list: Buffer[]): Buffer;
  isEncoding(encoding: string): boolean;
};

declare function require(module: string): unknown;

declare module 'buffer' {
  export const Buffer: {
    new (data: ArrayBufferLike): Buffer;
    from(data: ArrayBufferLike): Buffer;
    from(str: string, encoding?: string): Buffer;
    alloc(size: number): Buffer;
    isBuffer(obj: unknown): boolean;
    concat(list: Buffer[]): Buffer;
    isEncoding(encoding: string): boolean;
  };
}

declare module 'zlib' {
  export function deflateSync(data: Buffer | Uint8Array | string, options?: { level?: number }): Buffer;
  export function inflateSync(data: Buffer | Uint8Array): Buffer;
  export function gzipSync(data: Buffer | Uint8Array): Buffer;
  export function gunzipSync(data: Buffer | Uint8Array): Buffer;
}

declare module 'fs' {
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function writeFileSync(path: string, data: Buffer | string): void;
  export function readFileSync(path: string): Buffer;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function unlinkSync(path: string): void;
  export function rmdirSync(path: string, options?: { recursive?: boolean }): void;
  export function readdirSync(path: string): string[];

  export const promises: {
    mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
    writeFile(path: string, data: Buffer | string): Promise<void>;
    readFile(path: string): Promise<Buffer>;
    readFile(path: string, encoding: 'utf8'): Promise<string>;
    unlink(path: string): Promise<void>;
    readdir(path: string): Promise<string[]>;
  };
}

declare module 'path' {
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
  export function dirname(path: string): string;
  export function basename(path: string, ext?: string): string;
  export function extname(path: string): string;
  export function isAbsolute(path: string): boolean;
  export function normalize(path: string): string;
  export function relative(from: string, to: string): string;
}

declare module 'process' {
  export const env: Record<string, string | undefined>;
  export const version: string;
  export const platform: string;
  export function cwd(): string;
}

declare module 'crypto' {
  export function randomUUID(): string;
  export function createHash(algorithm: string): {
    update(data: string): void;
    digest(encoding: string): string;
  };
}
