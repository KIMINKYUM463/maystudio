"use client";

import { useState } from "react";
import { toast } from "@/components/toast";
import { Button, Card, SectionTitle } from "@/components/ui";
import { api, errorMessage } from "@/lib/client/api";
import { SHOP_LOOK_KEYS, type Project, type Style } from "@/lib/types";

/** 자막·썸네일 설정 저장 (메이 12/28 「썸네일도 설정 저장하고 싶어」): 새 쇼핑 프로젝트가 이 모양으로 시작한다. */
export function ShopLookSaveCard({ project, compact = false }: { project: Project; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const look = Object.fromEntries(Object.keys(SHOP_LOOK_KEYS).flatMap((k) => (project.style[k as keyof Style] !== undefined ? [[k, project.style[k as keyof Style]]] : [])));
      await api("/api/settings", { method: "PUT", json: { shopDefaults: look } });
      toast.success("저장했어요. 새 쇼핑숏폼은 이 자막·썸네일 설정으로 시작해요.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  if (compact)
    return (
      <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2">
        <Button size="sm" loading={busy} onClick={() => void save()}>
          자막·썸네일 설정 저장
        </Button>
        <span className="text-xs text-muted">새 쇼핑숏폼이 이 디자인·글꼴·색으로 시작해요.</span>
      </div>
    );
  return (
    <Card>
      <SectionTitle title="자막·썸네일 설정 저장" description="자막 모양·크기·위치·글꼴, 워터마크, 썸네일 디자인·글꼴·색을 저장해요. 새 쇼핑숏폼이 이 설정으로 시작해요." />
      <Button loading={busy} onClick={() => void save()}>
        지금 설정 저장
      </Button>
    </Card>
  );
}
