import { describe, expect, it } from "vitest";
import { cacheKey, fitsCache, foreignKeys, isCacheable, isEditing, isFresh, MAX_AGE_MS, MAX_ENTRY_CHARS } from "../src/shared/clientCache";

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
