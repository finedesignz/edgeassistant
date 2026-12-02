const fs = require("fs");
const { PassThrough, Readable } = require("stream");
const { pipeline } = require("stream/promises");

// node-tar 8 takes its input as an argument (a web stream), not as a writable
// stream you pipe into, so the bzip2 output is bridged through a PassThrough.
async function extractTarBz2WithJs(archivePath, destDir) {
  const unbzip2 = require("unbzip2-stream");
  const tar = require("tar");
  const decoded = new PassThrough();
  const decoding = pipeline(fs.createReadStream(archivePath), unbzip2(), decoded);
  const extracting = tar.x({ cwd: destDir, input: Readable.toWeb(decoded) });
  const results = await Promise.allSettled([decoding, extracting]);
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
}

module.exports = { extractTarBz2WithJs };
