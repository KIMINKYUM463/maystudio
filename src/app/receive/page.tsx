import type { Metadata } from "next";
import { Suspense } from "react";
import { ReceiveView } from "./ReceiveView";

export const metadata: Metadata = { title: "휴대폰으로 받기" };

/** 메이 12/26: PC 완성 화면의 QR을 휴대폰으로 찍으면 열리는 곳 — 비밀번호 없이 열린다(src/proxy.ts PUBLIC). */
export default function ReceivePage() {
  return (
    <div className="mx-auto min-h-screen max-w-md px-5 py-10">
      <Suspense fallback={<p className="py-20 text-center text-muted">불러오는 중…</p>}>
        <ReceiveView />
      </Suspense>
    </div>
  );
}
