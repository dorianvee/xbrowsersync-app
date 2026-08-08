/**
 * MV3 service-worker shim for lzutf8.
 *
 * lzutf8 auto-detects a Web Worker context with:
 *   typeof self == "object" && self.document === undefined && self.addEventListener != undefined
 * All three are true inside an MV3 extension service worker, so lzutf8 wrongly
 * concludes it is running *inside* a dedicated worker and installs a global
 * "message" listener. That listener assumes every message is an lzutf8 job,
 * throws on extension runtime messages, and aborts background container
 * construction before runtime.onMessage is ever registered.
 *
 * Fix: define a placeholder self.document only for the synchronous duration of
 * the lzutf8 module evaluation so the detection fails, then remove it so no
 * other library (DOMPurify, stacktrace-js) mistakenly detects a DOM.
 */
/* eslint-disable */
const g = self;
const hadDocument = 'document' in g;
if (!hadDocument) {
  g.document = undefined;
  Object.defineProperty(g, 'document', { value: {}, configurable: true, writable: true });
}

const lzutf8 = require('lzutf8/build/production/lzutf8.js');

if (!hadDocument) {
  delete g.document;
}

module.exports = lzutf8;
