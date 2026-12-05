// Creates a user or resets its password. Usage: npm run set-password -- <email> [--remote] [--random]
// A new user gets the starter template (scripts/lib/template.ts). --random generates a strong password and prints it once.
// Local uses AUTH_PEPPER from .dev.vars; --remote needs AUTH_PEPPER in the environment (same value as the Worker secret).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { hashPassword, newSessionToken, PBKDF2_ITERATIONS, randomB64 } from "../src/worker/auth/password.ts";
import { templateSql } from "./lib/template.ts";

const args = process.argv.slice(2);
const remote = args.includes("--remote");
const random = args.includes("--random");
const email = args.find((a) => !a.startsWith("--"))?.trim().toLowerCase();
if (!email || !/^[^\s@']+@[^\s@']+\.[^\s@']+$/.test(email)) {
  console.error("Uso: npm run set-password -- <email> [--remote] [--random]");
  process.exit(1);
}

function localPepper(): string | undefined {
  try {
    const line = readFileSync(".dev.vars", "utf8").split("\n").find((l) => l.startsWith("AUTH_PEPPER="));
    return line?.slice("AUTH_PEPPER=".length).trim();
  } catch {
    return undefined;
  }
}
const pepper = process.env.AUTH_PEPPER || (remote ? undefined : localPepper());
if (!pepper) {
  console.error(remote ? "Definí AUTH_PEPPER en el entorno (el mismo valor que el secret del Worker)." : "Falta AUTH_PEPPER en .dev.vars");
  process.exit(1);
}

async function prompted(): Promise<string> {
  // One readline for both questions, so piped input (two lines) works too. Typed characters are not echoed.
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => {};
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (prompt: string) => {
    process.stdout.write(prompt);
    const { value } = await lines.next();
    process.stdout.write("\n");
    return value ?? "";
  };
  const password = await ask("Contraseña (mín. 12 caracteres): ");
  const again = await ask("Repetila: ");
  rl.close();
  if (password.length < 12) {
    console.error("Muy corta: usá al menos 12 caracteres.");
    process.exit(1);
  }
  if (password !== again) {
    console.error("No coinciden.");
    process.exit(1);
  }
  return password;
}

// 24 base64url characters of a 32-byte random token: about 144 bits.
const password = random ? newSessionToken().slice(0, 24) : await prompted();

const salt = randomB64();
const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS, pepper);
const q = (s: string) => `'${s.replaceAll("'", "''")}'`;
const command =
  `INSERT INTO users (email, password_hash, salt, iterations) VALUES (${q(email)}, ${q(hash)}, ${q(salt)}, ${PBKDF2_ITERATIONS}) ` +
  `ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, salt = excluded.salt, iterations = excluded.iterations; ` +
  `DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = ${q(email)}); ` +
  templateSql(email).join(" ");

execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", remote ? "--remote" : "--local", "--command", command], {
  stdio: ["ignore", "ignore", "inherit"],
});
console.log(`Listo: ${email} ${remote ? "(remoto)" : "(local)"}. Sesiones anteriores cerradas; si era nuevo, tiene la plantilla inicial.`);
if (random) console.log(`Contraseña generada (se muestra una sola vez): ${password}`);
