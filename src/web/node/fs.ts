// 웹사이트판: node:fs 대신 수강생이 고른 폴더(File System Access API)에 읽고 쓴다.
// 서버 코드가 쓰는 함수만 구현한다. 경로는 "/data/..."(store.ts 의 DATA_DIR) 기준.
import { Buffer } from "buffer";

let root: FileSystemDirectoryHandle | null = null;

export function setRoot(handle: FileSystemDirectoryHandle) {
  root = handle;
}

function fsError(code: string, p: string): Error {
  return Object.assign(new Error(`${code}: ${p}`), { code });
}

/** "/data/projects/x" → ["projects", "x"] (store.ts puts DATA_DIR at <cwd>/data). */
function parts(p: string): string[] {
  const segs = String(p).replace(/\\/g, "/").split("/").filter((s) => s && s !== ".");
  const at = segs.indexOf("data");
  return at >= 0 ? segs.slice(at + 1) : segs;
}

async function dirAt(segs: string[], create = false): Promise<FileSystemDirectoryHandle> {
  if (!root) throw new Error("저장 폴더가 아직 연결되지 않았어요.");
  let dir = root;
  for (const s of segs) {
    try {
      dir = await dir.getDirectoryHandle(s, { create });
    } catch (e) {
      if ((e as DOMException).name === "TypeMismatchError") throw fsError("ENOTDIR", segs.join("/"));
      throw fsError("ENOENT", segs.join("/"));
    }
  }
  return dir;
}

async function entry(p: string): Promise<{ parent: FileSystemDirectoryHandle; name: string }> {
  const segs = parts(p);
  const name = segs.pop();
  if (!name) throw fsError("EISDIR", p);
  return { parent: await dirAt(segs), name };
}

async function fileAt(p: string): Promise<File> {
  const { parent, name } = await entry(p);
  try {
    return await (await parent.getFileHandle(name)).getFile();
  } catch {
    throw fsError("ENOENT", p);
  }
}

type Data = string | Uint8Array | ArrayBuffer | Blob;

/**
 * 메이 12/13 수강생 「The requested file could not be read …」: a File taken from the folder dies when another job
 * rewrites that file before it is read. Reads and writes of one file now take turns, and a read that still hits a
 * just-replaced file takes a fresh copy and tries again.
 */
const fileQueue = new Map<string, Promise<unknown>>();

function inTurn<T>(p: string, job: () => Promise<T>): Promise<T> {
  const key = parts(p).join("/");
  const run = (fileQueue.get(key) ?? Promise.resolve()).catch(() => undefined).then(job);
  const tail = run.catch(() => undefined);
  fileQueue.set(key, tail);
  void tail.then(() => {
    if (fileQueue.get(key) === tail) fileQueue.delete(key);
  });
  return run;
}

async function readFresh<T>(p: string, read: (file: File) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read(await fileAt(p));
    } catch (e) {
      if ((e as DOMException).name !== "NotReadableError" || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, 60 * (attempt + 1)));
    }
  }
}

async function readFile(p: string, enc?: string | { encoding?: string }): Promise<string | Buffer> {
  const encoding = typeof enc === "string" ? enc : enc?.encoding;
  return inTurn(p, () => readFresh(p, async (file) => (encoding ? file.text() : Buffer.from(await file.arrayBuffer()))));
}

function writeFile(p: string, data: Data): Promise<void> {
  return inTurn(p, () => writeNow(p, data));
}

async function writeNow(p: string, data: Data): Promise<void> {
  const segs = parts(p);
  const name = segs.pop()!;
  const dir = await dirAt(segs, true);
  const handle = await dir.getFileHandle(name, { create: true });
  const w = await handle.createWritable();
  await w.write(data as FileSystemWriteChunkType);
  await w.close();
}

async function mkdir(p: string): Promise<void> {
  await dirAt(parts(p), true);
}

type Dirent = { name: string; isFile(): boolean; isDirectory(): boolean };

async function readdir(p: string, opts?: { withFileTypes?: boolean }): Promise<string[] | Dirent[]> {
  const dir = await dirAt(parts(p));
  const out: Dirent[] = [];
  for await (const [name, h] of dir as unknown as AsyncIterable<[string, FileSystemHandle]>) {
    out.push({ name, isFile: () => h.kind === "file", isDirectory: () => h.kind === "directory" });
  }
  return opts?.withFileTypes ? out : out.map((d) => d.name);
}

async function rm(p: string, opts?: { recursive?: boolean; force?: boolean }): Promise<void> {
  try {
    const { parent, name } = await entry(p);
    await parent.removeEntry(name, { recursive: !!opts?.recursive });
  } catch (e) {
    const missing = (e as { code?: string }).code === "ENOENT" || (e as DOMException).name === "NotFoundError";
    if (!(missing && opts?.force)) throw missing ? fsError("ENOENT", p) : e;
  }
}

async function stat(p: string) {
  const segs = parts(p);
  try {
    const file = await fileAt(p);
    return { size: file.size, mtimeMs: file.lastModified, isFile: () => true, isDirectory: () => false };
  } catch {
    await dirAt(segs);
    return { size: 0, mtimeMs: 0, isFile: () => false, isDirectory: () => true };
  }
}

async function copyFile(from: string, to: string): Promise<void> {
  const bytes = await inTurn(from, () => readFresh(from, async (file) => new Uint8Array(await file.arrayBuffer())));
  await writeFile(to, bytes);
}

async function rename(from: string, to: string): Promise<void> {
  await copyFile(from, to);
  await rm(from, { force: true });
}

async function cp(from: string, to: string, opts?: { filter?: (src: string) => boolean }): Promise<void> {
  const walk = async (src: string, dst: string) => {
    for (const d of (await readdir(src, { withFileTypes: true })) as Dirent[]) {
      const s = `${src}/${d.name}`;
      if (opts?.filter && !opts.filter(s)) continue;
      if (d.isDirectory()) await walk(s, `${dst}/${d.name}`);
      else await copyFile(s, `${dst}/${d.name}`);
    }
  };
  await mkdir(to);
  await walk(from, to);
}

async function access(p: string): Promise<void> {
  await stat(p);
}

async function unlink(p: string): Promise<void> {
  await rm(p);
}

async function mkdtemp(prefix: string): Promise<string> {
  const p = `${prefix}${Math.random().toString(36).slice(2, 8)}`;
  await mkdir(p);
  return p;
}

/** Returns a web ReadableStream (Readable.toWeb in the stream shim passes it through). */
export function createReadStream(p: string, opts?: { start?: number; end?: number }): ReadableStream<Uint8Array> {
  return new ReadableStream({
    async start(controller) {
      try {
        const bytes = await inTurn(p, () =>
          readFresh(p, async (file) => {
            const blob = file.slice(opts?.start ?? 0, opts?.end === undefined ? undefined : opts.end + 1);
            return new Uint8Array(await blob.arrayBuffer());
          }),
        );
        controller.enqueue(bytes);
        controller.close();
      } catch (e) {
        controller.error(e);
      }
    },
  });
}

export function existsSync(): boolean {
  return false;
}

/** No synchronous disk in the browser: callers (ffmpeg lookup) treat this like an empty folder. */
export function readdirSync(): string[] {
  throw new Error("readdirSync is not available in the browser");
}

export const promises = { readFile, writeFile, mkdir, readdir, rm, stat, copyFile, rename, cp, access, unlink, mkdtemp };
export { readFile, writeFile, mkdir, readdir, rm, stat, copyFile, rename, cp, access, unlink, mkdtemp };
// "import fs from \"node:fs/promises\"" gets this same default, so the promise functions sit on it too.
const fsShim = { ...promises, promises, createReadStream, existsSync, readdirSync };
export default fsShim;
