import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/web/api";

describe("api() revalidation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("runs the caller's handler again when a cached GET changed", async () => {
    const store = new Map<string, string>([["sharvis:cache:1:/summary", `{"t":${Date.now()},"v":{"n":1}}`]]);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() { return store.size; },
    });
    vi.stubGlobal("location", { pathname: "/", search: "" });
    vi.stubGlobal("document", { activeElement: null, querySelector: () => null });
    vi.stubGlobal("fetch", async (url: string) => new Response(url === "/api/me" ? '{"id":1}' : '{"n":2}'));
    await api("/me");
    const seen: number[] = [];
    api<{ n: number }>("/summary").then((r) => seen.push(r.n));
    await vi.waitFor(() => expect(seen).toEqual([1, 2]));
  });
});
