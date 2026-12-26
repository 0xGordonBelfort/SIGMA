// A gate runs the app's own code in Node, which cannot read a stylesheet.
// Import this FIRST: a CSS module is then its class names as they are written.

import Module from "node:module";

const { _extensions } = Module as unknown as { _extensions: Record<string, (m: { exports: unknown }) => void> };
_extensions[".css"] = (m) => {
  m.exports = { default: new Proxy({}, { get: (_, name) => name }), __esModule: true };
};
