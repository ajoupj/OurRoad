// @ts-check
const { existsSync } = require('node:fs');
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('walkpack');

const previewApi = process.env.OURROAD_WEB_DEV_API_ORIGIN;
const previewPort = process.env.OURROAD_WEB_DEV_PORT;
if (previewApi && previewPort) {
  // The Windows watcher tests absolute paths when traversing generated outputs.
  const generatedOutputs =
    /[/\\]apps[/\\]mobile[/\\](?:android[/\\](?:app[/\\]build|\.gradle)|ios[/\\]Pods|dist|\.vercel[/\\]output)(?:[/\\]|$)/;
  config.resolver.blockList = [config.resolver.blockList ?? [], generatedOutputs].flat();

  const {
    apiOrigin,
    createLocalPreviewRouter,
  } = require('../../infra/scripts/shared/local-preview-router.mts');
  const route = createLocalPreviewRouter(apiOrigin(previewApi), Number(previewPort));
  const enhanceMiddleware = config.server.enhanceMiddleware;
  config.server.enhanceMiddleware = (middleware, server) => {
    const nextMiddleware = enhanceMiddleware?.(middleware, server) ?? middleware;
    return (req, res, next) => route(req, res, () => nextMiddleware(req, res, next));
  };
}

const EXPLICIT = /^(\.{1,2}\/.*)\.(tsx?|jsx?)$/;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web') {
    const m = EXPLICIT.exec(moduleName);
    if (m && !m[1].endsWith('.web')) {
      const candidate = `${m[1]}.web.${m[2]}`;
      if (existsSync(path.resolve(path.dirname(context.originModulePath), candidate))) {
        return context.resolveRequest(context, candidate, platform);
      }
    }
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
