import { describe, expect, it } from "vitest";
import { cacheKey, fitsCache, foreignKeys, isCacheable, isEditing, isFresh, MAX_AGE_MS, MAX_ENTRY_CHARS, staleThenable, trackLatest } from "../src/shared/clientCache";

describe("client cache rules", () => {
  it("keys are per user and keep the query", () => {
    expect(cacheKey(7, "/summary?month=2026-12")).toBe("sharvis:cache:7:/summary?month=2026-12");
  });
  it("never caches auth endpoints or non-GET", () => {
    for (const p of ["/login", "/logout", "/password", "/me", "/me?x=1"]) expect(isCacheable("GET", p)).toBe(false);
    expect(isCacheable("POST", "/movements")).toBe(false);
    expect(isCacheable("GET", "/summary?month=2026-12")).toBe(true);
  });
  it("freshness: within 7 days, not from the future, numeric", () => {
    const now = 10 * MAX_AGE_MS;
    expect(isFresh(now - 1000, now)).toBe(true);
    expect(isFresh(now - MAX_AGE_MS, now)).toBe(false);
    expect(isFresh(now + 1, now)).toBe(false);
    expect(isFresh("x", now)).toBe(false);
  });
  it("size guard", () => {
    expect(fitsCache("x".repeat(MAX_ENTRY_CHARS))).toBe(true);
    expect(fitsCache("x".repeat(MAX_ENTRY_CHARS + 1))).toBe(false);
  });
  it("foreignKeys selects only cache keys of other users", () => {
    const keys = ["sharvis:cache:1:/a", "sharvis:cache:2:/a", "sharvis:cache:12:/a", "other", "sharvis:first-steps:1"];
    expect(foreignKeys(keys, 1)).toEqual(["sharvis:cache:2:/a", "sharvis:cache:12:/a"]);
  });
  it("isEditing: form route, focused field or open sheet", () => {
    expect(isEditing("/cargar", undefined, false)).toBe(true);
    expect(isEditing("/cargar/12", "BODY", false)).toBe(true);
    expect(isEditing("/agenda", "INPUT", false)).toBe(true);
    expect(isEditing("/agenda", "SELECT", false)).toBe(true);
    expect(isEditing("/agenda", "BODY", true)).toBe(true);
    expect(isEditing("/agenda", "BUTTON", false)).toBe(false);
  });
});

describe("staleThenable (revalidation in place)", () => {
  const run = async (fresh: unknown) => {
    const calls: unknown[] = [];
    const t = staleThenable({ a: 1 }, Promise.resolve(fresh), () => true, (f) => f(), new WeakMap());
    await t.then((d) => void calls.push(d));
    await new Promise((r) => setTimeout(r, 0));
    return calls;
  };
  it("unchanged data: the handler runs once, with the cached value", async () => {
    expect(await run({ a: 1 })).toEqual([{ a: 1 }]);
  });
  it("changed data: exactly one extra run, with the fresh value", async () => {
    expect(await run({ a: 2 })).toEqual([{ a: 1 }, { a: 2 }]);
  });
  it("failed refresh or canNotify=false: no extra run", async () => {
    const calls: unknown[] = [];
    const t = staleThenable(1, Promise.reject(new Error("x")), () => true, (f) => f(), new WeakMap());
    await t.then((d) => void calls.push(d));
    const u = staleThenable(1, Promise.resolve(2), () => false, (f) => f(), new WeakMap());
    await u.then((d) => void calls.push(d));
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([1, 1]);
  });
  it("a late refresh of an older request is ignored when the same handler asked again", async () => {
    const latest = new WeakMap();
    const seen: unknown[] = [];
    const set = (d: unknown) => void seen.push(d); // the screen's stable setter
    const old = staleThenable("mar", new Promise((r) => setTimeout(() => r("mar2"), 20)), () => true, (f) => f(), latest);
    await old.then(set);
    await trackLatest(Promise.resolve("abr"), latest).then(set); // the user switched month; this response is newer
    await new Promise((r) => setTimeout(r, 40));
    expect(seen).toEqual(["mar", "abr"]);
  });
});
