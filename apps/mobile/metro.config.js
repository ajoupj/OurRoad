// @ts-check
const { existsSync } = require('node:fs');
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('walkpack');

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
