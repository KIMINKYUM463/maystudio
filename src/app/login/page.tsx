"use client";

import { useState, type FormEvent } from "react";
import { BrandMark } from "@/components/BrandMark";
import { Button } from "@/components/ui";

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    }).catch(() => null);
    if (res?.ok) {
      const next = new URLSearchParams(location.search).get("next");
      location.replace(next?.startsWith("/") && !next.startsWith("//") ? next : "/");
      return;
    }
    setBusy(false);
    setPassword("");
    setError(res?.status === 401 ? "비밀번호가 맞지 않아요." : "연결이 안 돼요. 잠시 뒤 다시 해 주세요.");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg px-6">
      <form onSubmit={submit} className="flex w-full max-w-xs flex-col items-center gap-5">
        <div className="flex flex-col items-center gap-2">
          <BrandMark size={44} />
          <h1 className="text-lg font-bold">메이스튜디오</h1>
        </div>
        <div className="w-full">
          <label htmlFor="password" className="sr-only">
            비밀번호
          </label>
          <input
            id="password"
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            autoFocus
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="비밀번호"
            aria-invalid={!!error}
            aria-describedby={error ? "password-error" : undefined}
            className="w-full rounded-xl border border-line bg-surface px-4 py-3 text-center text-lg tracking-widest outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
          />
          {error ? (
            <p id="password-error" role="alert" className="mt-2 text-center text-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
        <Button type="submit" variant="primary" loading={busy} disabled={!password} className="w-full">
          들어가기
        </Button>
      </form>
    </div>
  );
}
