import { describe, expect, it } from "vitest";
import { constantTimeEqual, hashPassword, newSessionToken, randomB64, verifyPassword } from "../src/worker/auth/password";

describe("password", () => {
  const salt = randomB64();

  it("hashes deterministically for the same salt and pepper", async () => {
    const a = await hashPassword("correct horse battery", salt, 1000, "pep");
    expect(await hashPassword("correct horse battery", salt, 1000, "pep")).toBe(a);
    expect(await hashPassword("correct horse battery", salt, 1000, "other")).not.toBe(a);
    expect(await hashPassword("correct horse battery", randomB64(), 1000, "pep")).not.toBe(a);
  });

  it("verifies the right password only", async () => {
    const stored = { passwordHash: await hashPassword("s3cret-pass-phrase", salt, 1000, "pep"), salt, iterations: 1000 };
    expect(await verifyPassword("s3cret-pass-phrase", stored, "pep")).toBe(true);
    expect(await verifyPassword("s3cret-pass-phrasE", stored, "pep")).toBe(false);
    expect(await verifyPassword("s3cret-pass-phrase", stored, "nope")).toBe(false);
  });

  it("compares strings in constant time, including different lengths", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(true);
  });

  it("makes url-safe session tokens", () => {
    const t = newSessionToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newSessionToken()).not.toBe(t);
  });
});
