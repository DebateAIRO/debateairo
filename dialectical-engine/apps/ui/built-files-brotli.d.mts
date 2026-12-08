/** What the server's part reads of a request and may change: its address. */
export type BuiltFileRequest = {
  method?: string | undefined;
  url?: string | undefined;
  headers: Readonly<Record<string, string | readonly string[] | undefined>>;
};
/** What the server's part uses of an answer (Node's own `ServerResponse` fits). */
export type BuiltFileResponse = {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  getHeader(name: string): unknown;
  removeHeader(name: string): void;
  /** Node's writeHead has three call forms; the server's part passes on whatever it is given. */
  writeHead: (...args: never[]) => unknown;
};

/** `bytes`, Brotli-compressed at the strongest setting. */
export function brotliOf(bytes: Uint8Array): Buffer;
/** The build step (browser build only): a `.br` copy beside each built script and style file that it makes smaller. */
export class BuiltFilesBrotliPlugin {
  constructor(webpack: unknown);
  apply(compiler: unknown): void;
}
/** True when an Accept-Encoding header accepts Brotli (`br`, with no weight or a weight above 0). */
export function acceptsBrotli(header: unknown): boolean;
/**
 * Reads `<distDir>/static` once (each `.br` copy is compared with its file; one that differs is never sent) and returns
 * the function server.mjs calls before Next: true when it turned the request into one for the file's `.br` copy.
 * `files`: how many files have a copy that may be sent.
 */
export function createBrotliResponder(
  distDir: string,
  options?: Readonly<{ log?: (line: string) => void }>
): ((request: BuiltFileRequest, response: BuiltFileResponse) => boolean) & { files: number };
