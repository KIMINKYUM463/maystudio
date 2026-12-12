// 웹사이트판 개발 서버(포트 3002). Supabase 주소·공개키는 .env.web.local(git 제외)에서 읽는다.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const env = { ...process.env, NEXT_PUBLIC_MAYSTUDIO_WEB: "1", NEXT_PUBLIC_MAYSTUDIO_STUDENT: "1", MAYSTUDIO_DIST_DIR: ".next-web" };
if (existsSync(".env.web.local")) {
  for (const line of readFileSync(".env.web.local", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }
}
const port = process.argv[2] ?? "3002";
const cmd = process.argv[3] ?? "dev";
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", cmd, ...(cmd === "build" ? [] : ["-p", port])], { env, stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
