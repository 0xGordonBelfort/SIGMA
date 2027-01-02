// "server-only" is the app's mark on a file that must never reach a browser: it
// throws wherever it is loaded but in Next's own server build. The orders' checks
// and proofs run those very files in plain Node. Import this BEFORE any of them,
// and there it says nothing.

import Module from "node:module";
import { join } from "node:path";

const empty = join(__dirname, "serverOnly.empty.js");
const resolver = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const was = resolver._resolveFilename;
resolver._resolveFilename = function (request, ...rest) {
  return request === "server-only" ? empty : was.call(this, request, ...rest);
};
require.cache[empty] = { id: empty, filename: empty, loaded: true, exports: {}, children: [], paths: [] } as unknown as NodeJS.Module;

/** Put `exports` in the place of a module, for whoever loads it from now on.
 *  `path`: as `require.resolve` gives it. */
export function standIn(path: string, exports: unknown): void {
  require.cache[path] = { id: path, filename: path, loaded: true, exports, children: [], paths: [] } as unknown as NodeJS.Module;
}
