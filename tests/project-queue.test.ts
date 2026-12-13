import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("updateProject takes turns", () => {
  it("keeps every change when many photos update the project at once", async () => {
    process.env.MAYSTUDIO_DATA_DIR = await mkdtemp(path.join(os.tmpdir(), "may-q-"));
    const store = await import("@/lib/server/store");
    const project = await store.createProject();
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        store.updateProject(project.id, async (p) => {
          await new Promise((r) => setTimeout(r, Math.random() * 10));
          return { ...p, product: { ...p.product, notes: `${p.product.notes ?? ""}${i}` } };
        }),
      ),
    );
    const done = await store.getProject(project.id);
    expect([...(done.product.notes ?? "")].sort().join("")).toBe("01234567");
  });
});
