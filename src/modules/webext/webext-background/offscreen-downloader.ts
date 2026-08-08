/**
 * Offscreen document script.
 *
 * Runs in a minimal DOM context whose only job is to mint blob urls on behalf of
 * the MV3 service worker, which has no URL.createObjectURL of its own. Offscreen
 * documents may only use the chrome.runtime APIs, so the download itself is
 * started by the service worker once it has the url.
 */

import browser from 'webextension-polyfill';
import {
  OffscreenAction,
  OffscreenCreateObjectUrlMessage,
  OffscreenMessage,
  OffscreenMessageTarget,
  OffscreenObjectUrlResult,
  OffscreenRevokeObjectUrlMessage
} from './offscreen.interface';

const objectUrls = new Set<string>();

const createObjectUrl = (message: OffscreenCreateObjectUrlMessage): OffscreenObjectUrlResult => {
  try {
    const url = URL.createObjectURL(new Blob([message.textContents], { type: 'text/plain' }));
    objectUrls.add(url);
    return { url };
  } catch (err) {
    return { error: (err as Error)?.message ?? 'Failed to create object url' };
  }
};

const revokeObjectUrl = (message: OffscreenRevokeObjectUrlMessage): OffscreenObjectUrlResult => {
  if (objectUrls.delete(message.url)) {
    URL.revokeObjectURL(message.url);
  }
  return {};
};

browser.runtime.onMessage.addListener((message: unknown): Promise<OffscreenObjectUrlResult> | undefined => {
  const offscreenMessage = message as OffscreenMessage;
  // Returning undefined leaves the message for the background service to handle
  if (offscreenMessage?.target !== OffscreenMessageTarget) {
    return undefined;
  }

  switch (offscreenMessage.action) {
    case OffscreenAction.CreateObjectUrl:
      return Promise.resolve(createObjectUrl(offscreenMessage));
    case OffscreenAction.RevokeObjectUrl:
      return Promise.resolve(revokeObjectUrl(offscreenMessage));
    default:
      return Promise.resolve({ error: 'Unknown offscreen action' });
  }
});
