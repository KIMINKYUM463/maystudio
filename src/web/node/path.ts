// 웹사이트판: node:path 대신(항상 "/" 구분자). 서버 코드가 쓰는 함수만.
function normalize(p: string): string {
  const abs = p.startsWith("/");
  const out: string[] = [];
  for (const s of p.split("/")) {
    if (!s || s === ".") continue;
    if (s === "..") out.pop();
    else out.push(s);
  }
  return (abs ? "/" : "") + out.join("/") || (abs ? "/" : ".");
}

export const sep = "/";
export const join = (...ps: string[]) => normalize(ps.filter(Boolean).join("/"));
export const resolve = (...ps: string[]) => {
  let r = "";
  for (const p of ps) r = p.startsWith("/") ? p : `${r}/${p}`;
  return normalize(r.startsWith("/") ? r : `/${r}`);
};
export const dirname = (p: string) => {
  const n = normalize(p);
  const i = n.lastIndexOf("/");
  return i <= 0 ? (n.startsWith("/") ? "/" : ".") : n.slice(0, i);
};
export const basename = (p: string, ext?: string) => {
  const b = normalize(p).split("/").pop() ?? "";
  return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
};
export const extname = (p: string) => {
  const b = basename(p);
  const i = b.lastIndexOf(".");
  return i > 0 ? b.slice(i) : "";
};
export const relative = (from: string, to: string) => {
  const a = resolve(from).split("/").filter(Boolean);
  const b = resolve(to).split("/").filter(Boolean);
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
};
export const isAbsolute = (p: string) => p.startsWith("/");
export const parse = (p: string) => {
  const base = basename(p);
  const ext = extname(p);
  const dir = p.includes("/") ? dirname(p) : "";
  return { root: p.startsWith("/") ? "/" : "", dir, base, ext, name: ext ? base.slice(0, -ext.length) : base };
};

const path = { sep, join, resolve, dirname, basename, extname, relative, isAbsolute, normalize, parse } as const;
export const posix = path;
const pathShim = { ...path, posix };
export default pathShim;
