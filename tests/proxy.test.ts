import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { POST as login } from "@/app/auth/login/route";
import { AUTH_COOKIE, authToken } from "@/lib/auth-token";
import { proxy } from "@/proxy";

const req = (url: string, headers: Record<string, string> = {}, method = "GET") =>
  new NextRequest(url, { method, headers: new Headers(headers) });
const cookie = async (pw: string) => ({ cookie: `${AUTH_COOKIE}=${await authToken(pw)}` });
const page = { accept: "text/html,application/xhtml+xml" };

describe("password lock", () => {
  afterEach(() => {
    delete process.env.MAYSTUDIO_PASSWORD;
  });

  it("is off without a password set", async () => {
    expect((await proxy(req("https://www.mayaistudio.com/"))).status).toBe(200);
  });

  it("sends pages to /login, lets the right cookie in, keeps followers' pages public", async () => {
    process.env.MAYSTUDIO_PASSWORD = "비밀1234";
    const tunnel = { host: "www.mayaistudio.com", "cf-connecting-ip": "1.2.3.4" };
    const toLogin = await proxy(req("https://www.mayaistudio.com/projects/x", { ...tunnel, ...page }));
    expect(toLogin.status).toBe(307);
    expect(toLogin.headers.get("location")).toBe("https://www.mayaistudio.com/login?next=%2Fprojects%2Fx");
    expect((await proxy(req("https://www.mayaistudio.com/login", { ...tunnel, ...page }))).status).toBe(200);
    expect((await proxy(req("https://www.mayaistudio.com/api/settings", tunnel))).status).toBe(401);
    expect((await proxy(req("https://www.mayaistudio.com/api/settings", { ...tunnel, ...(await cookie("wrong")) }))).status).toBe(401);
    expect((await proxy(req("https://www.mayaistudio.com/api/settings", { ...tunnel, ...(await cookie("비밀1234")) }))).status).toBe(200);
    expect((await proxy(req("https://www.mayaistudio.com/links", tunnel))).status).toBe(200);
    expect((await proxy(req("https://www.mayaistudio.com/go/abc", tunnel))).status).toBe(200);
    // Writes are never public, even on public paths.
    expect((await proxy(req("https://www.mayaistudio.com/api/files/projects/x/a.jpg", tunnel, "POST"))).status).toBe(401);
  });

  it("never asks on this computer, but a spoofed localhost through the tunnel still must log in", async () => {
    process.env.MAYSTUDIO_PASSWORD = "pw";
    expect((await proxy(req("http://localhost:3000/", { host: "localhost:3000" }))).status).toBe(200);
    expect((await proxy(req("http://localhost:3000/api/x", { host: "localhost:3000", "cf-connecting-ip": "1.2.3.4" }))).status).toBe(401);
  });

  it("/auth/login sets the cookie only for the right password", async () => {
    process.env.MAYSTUDIO_PASSWORD = "test-pw";
    const post = (password: string) =>
      login(new Request("https://maystudio-web.vercel.app/auth/login", { method: "POST", body: JSON.stringify({ password }) }));
    expect((await post("1234")).status).toBe(401);
    const ok = await post("test-pw");
    expect(ok.status).toBe(204);
    expect(ok.headers.get("set-cookie")).toContain(`${AUTH_COOKIE}=${await authToken("test-pw")}`);
    expect(ok.headers.get("set-cookie")).toContain("HttpOnly");
  });
});
