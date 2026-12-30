// A gate runs the app's own code in Node, which cannot read a stylesheet.
// Import this FIRST: a CSS module is then its class names as they are written.
//
// And tsx writes JSX as React.createElement, where Next brings its own: a file
// that draws something as it loads (an icon in a list) needs a React to be there.

import Module from "node:module";
import * as React from "react";

(globalThis as { React?: typeof React }).React ??= React;

const { _extensions } = Module as unknown as { _extensions: Record<string, (m: { exports: unknown }) => void> };
_extensions[".css"] = (m) => {
  m.exports = { default: new Proxy({}, { get: (_, name) => name }), __esModule: true };
};
