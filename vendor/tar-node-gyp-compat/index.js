"use strict";
// node-gyp (a build-time dependency) pipes a download into `tar.extract(opts)`
// and awaits `tar.extract({ file })`. tar 8 no longer returns a writable
// stream; it reads the archive from an `input` or `file` option. This adapter
// keeps node-gyp working on the patched tar 8 without tar 7's advisories.
const { PassThrough, Readable, Writable } = require("stream");
const tar = require("tar");

class ExtractStream extends Writable {
  constructor(options) {
    super();
    this._input = new PassThrough();
    this._done = tar.x({ ...options, input: Readable.toWeb(this._input) });
    this._done.catch((error) => this.destroy(error));
  }

  _write(chunk, encoding, callback) {
    if (this._input.write(chunk)) callback();
    else this._input.once("drain", callback);
  }

  _final(callback) {
    this._input.end();
    this._done.then(() => callback(), callback);
  }
}

function extract(options = {}, ...rest) {
  if (options.file || options.input) return tar.x(options, ...rest);
  return new ExtractStream(options);
}

module.exports = { ...tar, extract, x: extract };
