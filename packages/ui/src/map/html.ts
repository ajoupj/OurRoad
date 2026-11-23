import { MAP_RUNTIME_SOURCE } from '../generated/map-runtime.ts';
import { kakaoSdkSrc, type MapCommand, type WebViewBootConfig } from './runtime.ts';

export const MAP_CONTAINER_ID = 'modu-map';

export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildMapHtml(config: Omit<WebViewBootConfig, 'containerId'>): string {
  const boot: WebViewBootConfig = { ...config, containerId: MAP_CONTAINER_ID };
  return [
    '<!doctype html>',
    '<html lang="ko">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">',
    '<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden}' +
      `#${MAP_CONTAINER_ID}{position:absolute;inset:0}</style>`,
    '</head>',
    '<body>',
    `<div id="${MAP_CONTAINER_ID}" aria-hidden="true"></div>`,
    `<script>${MAP_RUNTIME_SOURCE}</script>`,
    `<script>bootWebViewMap(window, ${scriptJson(boot)});</script>`,
    '</body>',
    '</html>',
  ].join('\n');
}

export function mapCommandScript(command: MapCommand): string {
  return `window.moduCommand && window.moduCommand(${scriptJson(command)});true;`;
}

export type RoadviewMessage = { type: 'roadview'; found: boolean };

export function buildRoadviewHtml(q: {
  appKey: string;
  lat: number;
  lng: number;
  radiusM: number;
}): string {
  const cfg = { src: kakaoSdkSrc(q.appKey), lat: q.lat, lng: q.lng, radius: q.radiusM };
  return [
    '<!doctype html>',
    '<html lang="ko">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">',
    '<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden}#rv{position:absolute;inset:0}</style>',
    '</head>',
    '<body>',
    '<div id="rv" aria-hidden="true"></div>',
    '<script>',
    '(function (c) {',
    '  var done = false;',
    '  function post(found) {',
    '    if (done) return;',
    '    done = true;',
    '    var w = window.ReactNativeWebView;',
    "    if (w) w.postMessage(JSON.stringify({ type: 'roadview', found: found }));",
    '  }',
    "  var s = document.createElement('script');",
    '  s.src = c.src;',
    '  s.async = true;',
    '  s.onerror = function () { post(false); };',
    '  s.onload = function () {',
    '    try {',
    '      var k = window.kakao;',
    '      if (!k || !k.maps || !k.maps.load) return post(false);',
    '      k.maps.load(function () {',
    '        if (!k.maps.Roadview || !k.maps.RoadviewClient) return post(false);',
    '        var pos = new k.maps.LatLng(c.lat, c.lng);',
    '        new k.maps.RoadviewClient().getNearestPanoId(pos, c.radius, function (id) {',
    '          if (id === null) return post(false);',
    "          new k.maps.Roadview(document.getElementById('rv')).setPanoId(id, pos);",
    '          post(true);',
    '        });',
    '      });',
    '    } catch (e) {',
    '      post(false);',
    '    }',
    '  };',
    '  document.head.appendChild(s);',
    `})(${scriptJson(cfg)});`,
    '</script>',
    '</body>',
    '</html>',
  ].join('\n');
}
