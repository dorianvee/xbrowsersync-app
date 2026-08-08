/**
 * Chromium background entry point for MV3 service worker.
 * Replaces the AngularJS bootstrap with a manual DI container.
 */

import browser from 'webextension-polyfill';
import { WebExtV160UpgradeProviderService } from '../../shared/webext-upgrade/webext-v1.6.0-upgrade-provider.service';
import { setupAngularShim } from '../../webext-background/angular-shims';
import { createBackgroundContainer } from '../../webext-background/background-container';
import { ChromiumBookmarkService } from '../shared/chromium-bookmark/chromium-bookmark.service';
import { ChromiumPlatformService } from '../shared/chromium-platform/chromium-platform.service';

// Set up angular shim before any service code runs
setupAngularShim();

// Mark this as the background context
// eslint-disable-next-line no-undef, no-restricted-globals
(self as any).__xbs_isBackground = true;

// Create the DI container with Chromium-specific services.
// NOTE: this runs at top level on every service worker wake-up. The
// WebExtBackgroundService constructor is what registers runtime.onMessage, so
// if construction throws, the popup's sendMessage calls hang forever and the
// UI never initialises. Keep this path free of anything that can throw.
const { backgroundSvc, bookmarkSvc } = createBackgroundContainer({
  BookmarkServiceClass: ChromiumBookmarkService,
  PlatformServiceClass: ChromiumPlatformService,
  UpgradeProviderServiceClass: WebExtV160UpgradeProviderService
});

// Attach the native bookmark listeners on every service worker start, not just
// on install and browser startup. Chrome recycles an idle worker after about
// thirty seconds and wakes it by re-running this module, so anything registered
// from asynchronous startup work is missing for the rest of the browser session.
(bookmarkSvc as ChromiumBookmarkService).registerNativeEventListeners();

// Register event handlers synchronously (required for MV3 service workers)
let startupInitiated = false;

browser.runtime.onInstalled.addListener((details) => {
  if (startupInitiated) return;
  startupInitiated = true;
  backgroundSvc.onInstall(details.reason);
});

browser.runtime.onStartup.addListener(() => {
  if (startupInitiated) return;
  startupInitiated = true;
  backgroundSvc.init();
});
