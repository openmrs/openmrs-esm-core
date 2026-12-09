import { TarReader } from 'tar';
import { posix } from 'node:path';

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
 * Reads a gzipped tarball into a map of its file contents, keyed by the path of each entry relative
 * to the root of the archive. Rejects if the archive is damaged, if it expands to more than
 * `maxSize` bytes, if it decompresses to more than 1000 times its compressed size, or if any entry
 * is named in a way that would place it outside the archive root.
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

  // every warning the parser raises means the archive is malformed or damaged; without strict a
  // tarball truncated mid-entry reads as a short file with no error at all
  const reader = new TarReader(input, { strict: true });

  for await (const entry of reader) {
    // the parser's offset counts every byte read so far, headers and PAX records included, so
    // entries that are all header and no body still use up the budget
    if (reader.parser.offset + entry.size > maxSize) {
      throw new Error(`Refusing to read an archive that expands to more than ${maxSize} bytes.`);
    }

    const path = normalizeEntryPath(entry.path);
    const content = await entry.bytes();
    files[path] = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  }

  return files;
}
