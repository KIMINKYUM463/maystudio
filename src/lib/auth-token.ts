/** 로그인 쿠키 값: 비밀번호 자체가 아니라 해시만 쿠키에 둔다(proxy 와 /auth/login 이 함께 씀). */
export const AUTH_COOKIE = "may_auth";

export async function authToken(password: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`maystudio:${password}`));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
