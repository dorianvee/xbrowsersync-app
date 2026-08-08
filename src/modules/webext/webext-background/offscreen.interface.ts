/**
 * Message contract between the MV3 service worker and the offscreen document.
 *
 * `URL.createObjectURL` is not exposed to ServiceWorkerGlobalScope, so the worker
 * cannot turn file contents into a downloadable url by itself. An offscreen
 * document is a real DOM context that can, and its blob urls are readable by the
 * rest of the extension because they share an origin.
 *
 * The offscreen document only mints and revokes the url. It cannot run the
 * download itself: offscreen documents are limited to the chrome.runtime APIs,
 * so chrome.downloads is undefined there and the worker has to drive it.
 */

/**
 * Marks a runtime message as addressed to the offscreen document rather than to
 * the background service. The background message handler ignores any message
 * carrying this property so the two listeners never race to answer.
 */
export const OffscreenMessageTarget = 'xbs-offscreen';

export enum OffscreenAction {
  CreateObjectUrl = 'create-object-url',
  RevokeObjectUrl = 'revoke-object-url'
}

export interface OffscreenCreateObjectUrlMessage {
  target: typeof OffscreenMessageTarget;
  action: OffscreenAction.CreateObjectUrl;
  textContents: string;
}

export interface OffscreenRevokeObjectUrlMessage {
  target: typeof OffscreenMessageTarget;
  action: OffscreenAction.RevokeObjectUrl;
  url: string;
}

export type OffscreenMessage = OffscreenCreateObjectUrlMessage | OffscreenRevokeObjectUrlMessage;

/**
 * Errors do not survive structured cloning across runtime messaging, so the
 * outcome is reported as plain data and rehydrated by the caller.
 */
export interface OffscreenObjectUrlResult {
  url?: string;
  error?: string;
}
