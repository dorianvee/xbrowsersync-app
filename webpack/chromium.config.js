const CopyWebpackPlugin = require('copy-webpack-plugin');
const Path = require('path');
const WebExtConfig = require('./webext.config');

const backgroundDir = Path.resolve(__dirname, '../src/modules/webext/webext-background');

module.exports = (env, argv) => {
  const webExtConfig = WebExtConfig(env, argv);
  const outputPath = Path.resolve(__dirname, '../build/chromium');

  // background.html only exists for the MV2 event page, which Chromium no longer
  // uses. Drop it and copy the offscreen document instead.
  const copyPlugin = webExtConfig.plugins.find((p) => p.constructor.name === 'CopyPlugin');
  copyPlugin.patterns = copyPlugin.patterns.filter((p) => p.from.indexOf('background.html') === -1);

  // Everything that runs in a page: the browser action popup, the offscreen
  // download document and the injected content script. These have a DOM, so they
  // use the real AngularJS.
  const pagesConfig = {
    ...webExtConfig,
    name: 'pages',
    entry: {
      ...webExtConfig.entry,
      app: './src/modules/webext/chromium/chromium-app/chromium-app.module.ts',
      offscreen: './src/modules/webext/webext-background/offscreen-downloader.ts'
    },
    optimization: webExtConfig.optimization?.splitChunks
      ? {
          ...webExtConfig.optimization,
          splitChunks: {
            ...webExtConfig.optimization.splitChunks,
            cacheGroups: {
              ...webExtConfig.optimization.splitChunks.cacheGroups,
              vendor: {
                ...webExtConfig.optimization.splitChunks.cacheGroups.vendor,
                // offscreen.html loads offscreen.js on its own, so it must not
                // depend on the shared vendor chunk
                chunks: (chunk) => chunk.name !== 'offscreen'
              }
            }
          }
        }
      : webExtConfig.optimization,
    output: {
      ...webExtConfig.output,
      path: Path.resolve(outputPath, 'assets')
    },
    plugins: [
      ...webExtConfig.plugins,
      new CopyWebpackPlugin({
        patterns: [
          {
            from: './res/webext/offscreen.html',
            to: '..'
          }
        ]
      })
    ]
  };

  // The MV3 service worker. It has no DOM, cannot import chunks and is loaded
  // straight from the manifest, so it is built as a separate self contained
  // bundle with AngularJS swapped out for lightweight shims.
  const backgroundConfig = {
    ...webExtConfig,
    name: 'background',
    // Depend on the pages build so its `clean` pass runs first and does not
    // delete the service worker bundle.
    dependencies: ['pages'],
    entry: {
      background: './src/modules/webext/chromium/chromium-background/chromium-background.module.ts'
    },
    optimization: {
      ...webExtConfig.optimization,
      // A service worker cannot load a separate vendor chunk
      splitChunks: false
    },
    output: {
      ...webExtConfig.output,
      clean: false,
      path: Path.resolve(outputPath, 'assets')
    },
    // Only the copy/asset plugins belong to the pages build
    plugins: webExtConfig.plugins.filter((p) => p.constructor.name !== 'CopyPlugin'),
    resolve: {
      ...webExtConfig.resolve,
      alias: {
        ...(webExtConfig.resolve?.alias ?? {}),
        // The real AngularJS and angular-ts-decorators touch `document` while
        // being evaluated, which aborts service worker startup. Shared services
        // only use angular's utility helpers and its decorators for DI metadata,
        // both of which the shims provide.
        angular$: Path.resolve(backgroundDir, 'angular-module-shim.ts'),
        'angular-ts-decorators$': Path.resolve(backgroundDir, 'angular-ts-decorators-shim.ts'),
        // lzutf8 detects a dedicated Web Worker via `self.document === undefined`,
        // which is also true in an MV3 service worker, so it hijacks the global
        // message handler. The shim hides that detection during module evaluation.
        lzutf8$: Path.resolve(backgroundDir, 'lzutf8-sw-shim.js')
      }
    }
  };

  return [pagesConfig, backgroundConfig];
};
