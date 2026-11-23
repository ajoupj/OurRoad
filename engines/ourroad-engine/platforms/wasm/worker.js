/* One synchronous C++ Engine on a browser worker; no pthreads or RN/JNI. */
importScripts('./ourroadengine.js');
const ready = createOurRoadEngine({ locateFile: name => new URL(name, self.location.href).href });
let engine;
let files = [];
function leaf(name) {
  if (!name || /[\\/]/.test(name) || name === '.' || name === '..') throw new Error('Use plain model filenames.');
  return name;
}
self.onmessage = async ({data}) => {
  const {id, type} = data;
  try {
    const module = await ready;
    engine ??= new module.Engine();
    let result;
    if (type === 'load') {
      engine.releaseModel();
      for (const name of files) module.FS.unlink('/model/' + name);
      files = [];
      module.FS.mkdirTree('/model');
      for (const file of data.files) {
        const name = leaf(file.name);
        module.FS.writeFile('/model/' + name, new Uint8Array(file.bytes));
        files.push(name);
      }
      result = engine.loadModel('/model/' + leaf(data.manifestName));
    } else if (type === 'predict') {
      result = engine.predictImageBytes(new Uint8Array(data.bytes), data.options ?? {}, Boolean(data.includeMasks));
    } else if (type === 'release') {
      result = {ok: true, released: engine.releaseModel()};
      for (const name of files) module.FS.unlink('/model/' + name);
      files = [];
    } else if (type === 'info') {
      result = {ok: true, build: module.buildInfo(), model: engine.loaded() ? engine.info() : null};
    } else throw new Error('Unknown worker request.');
    self.postMessage({id, ...result});
  } catch (error) {
    self.postMessage({id, ok: false, error: error?.message ?? String(error)});
  }
};
