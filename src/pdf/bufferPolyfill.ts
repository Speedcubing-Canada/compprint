import { Buffer } from 'buffer';

// All of the polyfills below must be set before @react-pdf/renderer initializes.
// This module is imported first in scorecardWorker.ts so its side effects run
// before any react-pdf module code executes.
const g = globalThis as Record<string, unknown>;

// react-pdf / pdfkit / fontkit use Buffer (Node.js API, absent in browsers/workers)
g.Buffer = Buffer;

// react-pdf's browser build references `window` directly - workers have `self` instead
if (typeof window === 'undefined') g.window = globalThis;

// png-js and other react-pdf deps call document DOM APIs at module init time.
// Workers have no `document`, but do have OffscreenCanvas for the canvas case.
if (typeof document === 'undefined') {
  const noop = () => null;
  g.document = {
    createElement:    (tag: string) => tag === 'canvas' ? new OffscreenCanvas(1, 1) : {},
    createElementNS:  noop,
    querySelector:    noop,
    querySelectorAll: () => [],
    getElementById:   noop,
    getElementsByTagName: () => [],
    head: { appendChild: noop, removeChild: noop },
    body: { appendChild: noop, removeChild: noop },
  };
}
