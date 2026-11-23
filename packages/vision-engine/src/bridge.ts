export interface BridgeFile {
  url: string;
  sha256: string;
  bytes: number;
}

export interface BridgeRoleModel {
  role: string;
  onnx: BridgeFile;
  manifest: BridgeFile;
  decrypt?: { key_b64: string; plaintext_sha256: string; plaintext_bytes: number };
}

export interface BridgeInit {
  id: number;
  type: 'init';
  engine: { js: BridgeFile; wasm: BridgeFile };
  model?: { onnx: BridgeFile; manifest: BridgeFile };
  models?: BridgeRoleModel[];
}

export interface BridgeCrop {
  x: number;
  y: number;
  w: number;
  h: number;
  margin?: number;
}

export interface BridgeAnalyze {
  id: number;
  type: 'analyze';
  image_b64: string;
  role?: string;
  options?: { confidenceThreshold?: number; nmsThreshold?: number; maxDetections?: number };
  crop?: BridgeCrop;
}

export type BridgeRequest = BridgeInit | BridgeAnalyze;

export type BridgeResponse =
  | { id: number; ok: true; result?: unknown; ready?: true }
  | { id: number; ok: false; error: string };

export const bridgeCall = (req: BridgeRequest): string =>
  `window.__ourroadBridge&&window.__ourroadBridge.handle(${JSON.stringify(req)});true;`;

const SCRIPT = `
(function(){
  var engine=null, mod=null;
  function post(m){ var s=JSON.stringify(m); if(window.ReactNativeWebView&&window.ReactNativeWebView.postMessage){window.ReactNativeWebView.postMessage(s);} }
  function hex(buf){ return Array.prototype.map.call(new Uint8Array(buf),function(b){return ('0'+b.toString(16)).slice(-2);}).join(''); }
  function sameOrigin(u){ return new URL(u, location.href).origin === location.origin; }
  async function get(f){
    if(!sameOrigin(f.url)) throw new Error('cross-origin asset refused');
    var r=await fetch(f.url,{cache:'default'}); if(!r.ok) throw new Error('download failed '+r.status);
    var b=await r.arrayBuffer();
    if(b.byteLength!==f.bytes) throw new Error('size_mismatch');
    if(hex(await crypto.subtle.digest('SHA-256',b))!==f.sha256) throw new Error('hash_mismatch');
    return new Uint8Array(b);
  }
  var fail0=function(){};
  var engines={}, first=null;
  function b64bytes(s){ var raw=atob(s), out=new Uint8Array(raw.length); for(var i=0;i<raw.length;i++) out[i]=raw.charCodeAt(i); return out; }
  async function openEnc(bytes,d){
    var magic=bytes.slice(0,8);
    if(String.fromCharCode.apply(null,magic)!=='ORRMOD01') throw new Error('not_orrmod01');
    var raw=b64bytes(d.key_b64); d.key_b64='';
    var key=await crypto.subtle.importKey('raw',raw,{name:'AES-GCM'},false,['decrypt']); raw.fill(0);
    var body=bytes.subarray(36), ct=new Uint8Array(body.length+16); ct.set(body,0); ct.set(bytes.subarray(20,36),body.length);
    var plain;
    try { plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(8,20),additionalData:magic,tagLength:128},key,ct)); }
    catch(e){ throw new Error('decrypt_failed'); } finally { ct.fill(0); }
    if(plain.byteLength!==d.plaintext_bytes){ plain.fill(0); throw new Error('plain_size_mismatch'); }
    if(hex(await crypto.subtle.digest('SHA-256',plain))!==d.plaintext_sha256){ plain.fill(0); throw new Error('plain_hash_mismatch'); }
    return plain;
  }
  var engineSha=null;
  async function loadEngine(m,js,wasm){
    if(mod){ if(engineSha!==m.engine.wasm.sha256) throw new Error('engine changed'); return; }
    engineSha=m.engine.wasm.sha256;
    var url=URL.createObjectURL(new Blob([js],{type:'text/javascript'}));
    var instErr=new Promise(function(_,no){ fail0=no; });
    await new Promise(function(ok,fail){ var s=document.createElement('script'); s.src=url; s.onload=ok; s.onerror=function(){fail(new Error('engine script failed'));}; document.head.appendChild(s); });
    URL.revokeObjectURL(url);
    if(typeof createOurRoadEngine!=='function') throw new Error('engine factory missing');
    mod=await Promise.race([createOurRoadEngine({instantiateWasm:function(imports,done){ WebAssembly.instantiate(wasm,imports).then(function(r){done(r.instance,r.module);},function(e){fail0(e);}); return {}; }}),instErr]);
  }
  async function prepareRole(x){
    if(!/^[a-z0-9._-]{1,40}$/.test(x.role)) throw new Error('bad role');
    var onnx=await get(x.onnx), manifest=await get(x.manifest);
    if(x.decrypt){ var p=await openEnc(onnx,x.decrypt); onnx.fill(0); onnx=p; }
    var name=String(JSON.parse(new TextDecoder().decode(manifest)).model||'model.onnx');
    if(!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)){ onnx.fill(0); throw new Error('bad model name'); }
    return {role:x.role,onnx:onnx,manifest:manifest,name:name};
  }
  function loadRole(r){
    var x=r, onnx=r.onnx, manifest=r.manifest, name=r.name;
    var dir='/model/'+x.role.replace(/[^a-z0-9_-]/g,'_');
    mod.FS.mkdirTree(dir);
    mod.FS.writeFile(dir+'/model.json',manifest);
    mod.FS.writeFile(dir+'/'+name,onnx);
    onnx.fill(0);
    var e=new mod.Engine(), loaded=e.loadModel(dir+'/model.json');
    try { mod.FS.unlink(dir+'/'+name); } catch(_) {}
    if(!loaded.ok) throw new Error(loaded.error||'load failed');
    engines[x.role]=e; if(!first) first=e;
  }
  async function init(m){
    var list=m.models||(m.model?[{role:'default',onnx:m.model.onnx,manifest:m.model.manifest}]:[]);
    if(!list.length) throw new Error('no models');
    var js=await get(m.engine.js), wasm=await get(m.engine.wasm), ready=[];
    try {
      for(var i=0;i<list.length;i++) ready.push(await prepareRole(list[i]));
      await loadEngine(m,js,wasm);
      for(var j=0;j<ready.length;j++) loadRole(ready[j]);
    } finally {
      for(var k=0;k<ready.length;k++) ready[k].onnx.fill(0);
    }
  }
  async function cropBytes(bytes,c){
    var bmp=await createImageBitmap(new Blob([bytes]));
    var mx=c.w*(c.margin||0), my=c.h*(c.margin||0);
    var x0=Math.max(0,Math.floor(c.x-mx)), y0=Math.max(0,Math.floor(c.y-my));
    var x1=Math.min(bmp.width,Math.ceil(c.x+c.w+mx)), y1=Math.min(bmp.height,Math.ceil(c.y+c.h+my));
    if(x1-x0<2||y1-y0<2) throw new Error('crop too small');
    var cv=document.createElement('canvas'); cv.width=x1-x0; cv.height=y1-y0;
    cv.getContext('2d').drawImage(bmp,x0,y0,x1-x0,y1-y0,0,0,x1-x0,y1-y0);
    bmp.close&&bmp.close();
    var blob=await new Promise(function(ok){ cv.toBlob(ok,'image/png'); });
    return new Uint8Array(await blob.arrayBuffer());
  }
  async function analyze(m){
    var e=m.role?engines[m.role]:(engines['default']||first);
    if(!e) throw new Error(m.role?'role not loaded':'not ready');
    var bytes=b64bytes(m.image_b64);
    if(m.crop) bytes=await cropBytes(bytes,m.crop);
    var out=e.predictImageBytes(bytes,m.options||{},false);
    if(!out.ok) throw new Error(out.error||'predict failed');
    return JSON.parse(out.resultJson);
  }
  window.__ourroadBridge={handle:function(m){
    Promise.resolve().then(function(){ return m.type==='init'?init(m).then(function(){return {id:m.id,ok:true,ready:true};}):analyze(m).then(function(r){return {id:m.id,ok:true,result:r};}); })
      .then(post,function(e){ post({id:m.id,ok:false,error:String(e&&e.message||e)}); });
  }};
  post({id:0,ok:true,ready:true,page:true});
})();`;

export function bridgeHtml(): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>ourroad-vision</title></head><body><script>${SCRIPT}</script></body></html>`;
}
