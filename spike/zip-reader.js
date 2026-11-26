// Spike prototype of the scanner's zip reader (web/src/scanner/zip.js in the product).
// Reads the central directory first and refuses before any entry is inflated if the zip breaks a
// limit. No zip64 (in any of its three forms), no encryption, no names that escape the repo.
// Symlink entries are reported and never read. Inflating streams the compressed bytes through
// fflate's Inflate (v0.8.3) in 16 KB slices and stops as soon as the output passes the entry's
// declared size, so a lying entry can neither grow memory nor keep the decoder busy.
// Format reference: PKWARE APPNOTE.TXT, sections 4.3.7 (local header), 4.3.12 (central directory),
// 4.3.16 (end of central directory).

export const LIMITS = { maxEntries: 20_000, maxUncompressed: 200 * 1024 * 1024, maxZipBytes: 100 * 1024 * 1024 };
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export class ZipRefused extends Error {}

export function readCentralDirectory(buf, limits = LIMITS) {
  if (buf.length > limits.maxZipBytes) throw new ZipRefused(`zip is ${buf.length} bytes, over ${limits.maxZipBytes}`);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipRefused("not a zip file (no end of central directory)");
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  const commentLen = dv.getUint16(eocd + 20, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipRefused("zip64 archives are not supported");
  if (eocd >= 20 && dv.getUint32(eocd - 20, true) === 0x07064b50) throw new ZipRefused("zip64 archives are not supported");
  if (count > limits.maxEntries) throw new ZipRefused(`${count} entries, over ${limits.maxEntries}`);
  if (cdOffset + cdSize > eocd || eocd + 22 + commentLen > buf.length) throw new ZipRefused("corrupt central directory");
  const comment = new TextDecoder("latin1").decode(buf.subarray(eocd + 22, eocd + 22 + commentLen)).trim();
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  const entries = [];
  let p = cdOffset, total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cdOffset + cdSize || dv.getUint32(p, true) !== 0x02014b50) throw new ZipRefused("corrupt central directory entry");
    const madeBy = dv.getUint16(p + 4, true);
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const cmtLen = dv.getUint16(p + 32, true);
    const extAttr = dv.getUint32(p + 38, true);
    const localOffset = dv.getUint32(p + 42, true);
    if (p + 46 + nameLen + extraLen + cmtLen > cdOffset + cdSize) throw new ZipRefused("corrupt central directory entry");
    if (compSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) throw new ZipRefused("zip64 entries are not supported");
    for (let x = p + 46 + nameLen; x + 4 <= p + 46 + nameLen + extraLen; ) {   // extra fields: id, length, data
      const id = dv.getUint16(x, true), len = dv.getUint16(x + 2, true);
      if (id === 0x0001) throw new ZipRefused("zip64 entries are not supported");
      x += 4 + len;
    }
    if (localOffset + 30 + compSize > cdOffset) throw new ZipRefused("entry data overlaps the central directory");
    let name;
    try { name = utf8.decode(buf.subarray(p + 46, p + 46 + nameLen)); }
    catch { throw new ZipRefused("an entry name is not valid UTF-8"); }
    if (flags & 0x1) throw new ZipRefused(`encrypted entry: ${name}`);
    if (method !== 0 && method !== 8) throw new ZipRefused(`unsupported compression ${method}: ${name}`);
    const mode = (extAttr >>> 16) & 0xffff;
    const unix = (madeBy >> 8) === 3;
    const isDir = name.endsWith("/");
    const isLink = unix && (mode & 0o170000) === 0o120000;
    total += size;
    if (total > limits.maxUncompressed) throw new ZipRefused(`over ${limits.maxUncompressed} bytes uncompressed`);
    entries.push({ name, method, compSize, size, localOffset, isDir, isLink, mode });
    p += 46 + nameLen + extraLen + cmtLen;
  }
  return { comment, commit: SHA_RE.test(comment) ? comment : null, entries, total };
}

// Repo path of an entry, without GitHub's single top folder ("owner-repo-sha7/").
// Refuses backslashes, absolute paths, NUL, "." and ".." segments, and entries outside the top folder.
export function repoPath(name, top) {
  if (name.includes("\\") || name.startsWith("/") || name.includes("\0")) throw new ZipRefused(`refused path: ${name}`);
  if (!name.startsWith(top)) throw new ZipRefused(`entry outside the top folder: ${name}`);
  const rel = name.slice(top.length).replace(/\/$/, "");
  if (rel && rel.split("/").some(s => s === "" || s === "." || s === "..")) throw new ZipRefused(`refused path: ${name}`);
  return rel;
}

export function topFolder(entries) {
  const first = entries[0]?.name || "";
  if (!/^[^/]+\/$/.test(first)) throw new ZipRefused("the zip has no single top folder");
  return first;
}

// fflate: the module itself, or any object with fflate's Inflate class.
export function entryBytes(buf, e, fflate) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const o = e.localOffset;
  if (o + 30 > buf.length || dv.getUint32(o, true) !== 0x04034b50) throw new ZipRefused(`bad local header: ${e.name}`);
  const start = o + 30 + dv.getUint16(o + 26, true) + dv.getUint16(o + 28, true);
  if (start + e.compSize > buf.length) throw new ZipRefused(`entry data past the end: ${e.name}`);
  const raw = buf.subarray(start, start + e.compSize);
  if (e.method === 0) {
    if (e.compSize !== e.size) throw new ZipRefused(`stored entry with two sizes: ${e.name}`);
    return raw.slice();
  }
  const out = new Uint8Array(e.size);
  let n = 0, ended = false;
  const inf = new fflate.Inflate((chunk, final) => {
    if (n + chunk.length > e.size) throw new ZipRefused(`entry inflates past its declared size: ${e.name}`);
    out.set(chunk, n); n += chunk.length;
    if (final) ended = true;
  });
  const SLICE = 16 * 1024;
  for (let i = 0; i < raw.length; i += SLICE) inf.push(raw.subarray(i, i + SLICE), i + SLICE >= raw.length);
  if (raw.length === 0) inf.push(raw, true);
  if (!ended || n !== e.size) throw new ZipRefused(`entry size does not match: ${e.name}`);
  return out;
}
