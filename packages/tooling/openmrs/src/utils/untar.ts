import { TarReader } from 'tar';
import { posix } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

export interface PackageFiles {
  [file: string]: Buffer;
}

/**
 * The decompressed size we refuse to read past, which is orders of magnitude above any real
 * frontend module. A small tarball can expand to an arbitrarily large one, and every entry we read
 * is held in memory.
 */
const maxUncompressedSize = 512 * 1024 * 1024;

/**
 * Entry names come straight from the archive headers, i.e. from whoever built the tarball, and
 * node-tar hands them back verbatim.
 *
 * @param rawPath The entry name as recorded in the tar header
 * @returns The normalised, root-relative path to key the entry under
 */
function normalizeEntryPath(rawPath: string): string {
  // tar records paths with forward slashes, but a Windows-style name (`C:\evil`, `\\host\share`)
  // would still be absolute once a caller passes it to `resolve()`.
  const path = rawPath.replace(/\\/g, '/');

  if (path.startsWith('/') || /^[a-zA-Z]:\//.test(path)) {
    throw new Error(`Refusing to read tar entry with an absolute path: ${rawPath}`);
  }

  const normalized = posix.normalize(path);

  if (normalized === '..' || normalized.startsWith('../')) {
    throw new Error(`Refusing to read tar entry that escapes the archive root: ${rawPath}`);
  }

  return normalized;
}

/**
 * Fails the stream once more than `limit` bytes have passed through it. zlib's `maxOutputLength`
 * only applies to the one-shot convenience methods, so a streamed gunzip has no size limit of its
 * own.
 *
 * @param limit The maximum number of bytes to let through
 */
function limitSize(limit: number): Transform {
  let total = 0;

  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      total += chunk.length;

      if (total > limit) {
        callback(new Error(`Refusing to read an archive that expands to more than ${limit} bytes.`));
        return;
      }

      callback(null, chunk);
    },
  });
}

/**
 * Reads a gzipped tarball into a map of its file contents, keyed by the path of each entry relative
 * to the root of the archive. Rejects if the archive is damaged, if it expands to more than
 * `maxSize` bytes, or if any entry is named in a way that would place it outside the archive root.
 *
 * Note that directory entries appear in the map too, keyed with a trailing slash and holding no
 * content.
 *
 * @param input The gzipped tarball to read
 * @param maxSize The decompressed size to stop reading at
 * @returns The contents of the archive, keyed by path
 */
export async function untar(
  input: AsyncIterable<Uint8Array>,
  maxSize: number = maxUncompressedSize,
): Promise<PackageFiles> {
  const files: PackageFiles = {};

  // tar stops decompressing at the end-of-archive marker, before the gzip trailer, so we gunzip
  // ourselves to have the checksum verified and every decompressed byte counted
  await pipeline(input, createGunzip(), limitSize(maxSize), async (tarData: AsyncIterable<Buffer>) => {
    const chunks = tarData[Symbol.asyncIterator]();
    let read = 0;
    let head = Buffer.alloc(0);
    let lastChunk = Buffer.alloc(0);
    // tar also releases its input at that marker, which would destroy the stream before the
    // trailer is read, so tar gets an iterator it cannot close
    const tarInput = {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          const result = await chunks.next();
          if (!result.done) {
            read += result.value.length;
            lastChunk = result.value;

            // tar decompresses gzip it finds inside the tarball itself, skipping our size limit and
            // trailer check; npm pack never produces it, so refuse it
            if (head.length < 2) {
              head = Buffer.concat([head, result.value]).subarray(0, 2);

              if (head[0] === 0x1f && head[1] === 0x8b) {
                throw new Error('Refusing to read a tarball that is compressed more than once.');
              }
            }
          }
          return result;
        },
      }),
    };

    // every warning the parser raises means the archive is malformed or damaged; without strict a
    // tarball truncated mid-entry reads as a short file with no error at all
    const reader = new TarReader(tarInput, { strict: true });

    for await (const entry of reader) {
      const path = normalizeEntryPath(entry.path);
      const content = await entry.bytes();
      files[path] = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
    }

    // tar ends the archive at the first zero block, but a real end-of-archive marker is two, so a
    // second block that isn't zero means entries were hidden behind a lone one. tar stops as soon
    // as it reads that zero block, so the bytes after it start in the last chunk it was given.
    let unchecked = 512;
    const checkAfterEnd = (chunk: Buffer) => {
      const block = chunk.subarray(0, unchecked);
      unchecked -= block.length;

      if (block.some((byte) => byte !== 0)) {
        throw new Error('Refusing to read an archive with entries after a lone zero block.');
      }
    };

    checkAfterEnd(lastChunk.subarray(lastChunk.length - (read - reader.parser.offset)));

    // read to the end so that gunzip checks the trailer
    for (let result = await chunks.next(); !result.done; result = await chunks.next()) {
      if (unchecked > 0) {
        checkAfterEnd(result.value);
      }
    }
  });

  return files;
}
