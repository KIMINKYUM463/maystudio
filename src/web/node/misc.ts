// 웹사이트판: node:crypto·stream·os·util·child_process 와 sharp 대신. 서버 코드가 쓰는 만큼만.
import { Buffer } from "buffer";

/** buffer@6 has no "base64url" (store.newId uses it), so that one encoding is added here. */
export function randomBytes(n: number): Buffer {
  const buf = Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
  const toString = buf.toString.bind(buf);
  buf.toString = ((enc?: string, ...rest: number[]) =>
    enc === "base64url"
      ? toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
      : toString(enc as BufferEncoding, ...rest)) as Buffer["toString"];
  return buf;
}

export function randomUUID(): string {
  return crypto.randomUUID();
}

export function createHash(): never {
  throw new Error("웹사이트판에서는 지원하지 않는 기능이에요.");
}

/** fs shim's createReadStream already returns a web stream. */
export const Readable = { toWeb: <T>(s: T) => s };

export const tmpdir = () => "/data/.tmp";
export const promisify =
  <A extends unknown[], R>(fn: (...args: A) => R) =>
  (...args: A) =>
    Promise.resolve(fn(...args));

function unsupported(): never {
  throw new Error("웹사이트판에서는 지원하지 않는 기능이에요.");
}
export const execFile = unsupported;
export const spawn = unsupported;

export default Object.assign(unsupported, { randomBytes, randomUUID, createHash, Readable, tmpdir, promisify, execFile, spawn });
