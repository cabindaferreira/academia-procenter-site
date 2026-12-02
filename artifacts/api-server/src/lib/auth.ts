import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { NextFunction, Request, Response } from "express";
import { and, eq, gt, ilike, inArray, or, sql } from "drizzle-orm";
import { academySessionsTable, academyUsersTable, db, type AcademyUserRecord } from "@workspace/db";

// Autenticação local (sessão em cookie HttpOnly). Expõe `getAuth` e
// `clerkClient.users.*` com a mesma forma que o código herdado do Clerk usa.

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export const SESSION_COOKIE = "academia_session";
const SESSION_DAYS = 30;
export const MIN_PASSWORD_LENGTH = 8;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, keyHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(expected, actual);
}

// Hash fixo para igualar o tempo de resposta quando o e-mail não existe.
let dummyHash: Promise<string> | null = null;
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword("academia-dummy-password");
  await verifyPassword(password, await dummyHash);
}

export function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(14);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

function cookieOptions(maxAgeSeconds: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export async function createSession(req: Request, res: Response, userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  await db.insert(academySessionsTable).values({
    tokenHash: hashToken(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000),
    userAgent: String(req.headers["user-agent"] ?? "").slice(0, 300) || null,
    ip: req.ip ?? null,
  });
  await db.update(academyUsersTable).set({ lastSignInAt: new Date() }).where(eq(academyUsersTable.id, userId));
  res.append("Set-Cookie", `${SESSION_COOKIE}=${token}; ${cookieOptions(SESSION_DAYS * 86_400)}`);
}

export async function destroySession(req: Request, res: Response): Promise<void> {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) await db.delete(academySessionsTable).where(eq(academySessionsTable.tokenHash, hashToken(token)));
  res.append("Set-Cookie", `${SESSION_COOKIE}=; ${cookieOptions(0)}`);
}

export async function destroyUserSessions(userId: string): Promise<void> {
  await db.delete(academySessionsTable).where(eq(academySessionsTable.userId, userId));
}

type AuthState = { userId: string | null };
type RequestWithAuth = Request & { academyAuth?: AuthState };

export async function sessionMiddleware(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const state: AuthState = { userId: null };
  (req as RequestWithAuth).academyAuth = state;
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return next();
  try {
    const [row] = await db
      .select({ userId: academySessionsTable.userId, disabledAt: academyUsersTable.disabledAt })
      .from(academySessionsTable)
      .innerJoin(academyUsersTable, eq(academyUsersTable.id, academySessionsTable.userId))
      .where(and(eq(academySessionsTable.tokenHash, hashToken(token)), gt(academySessionsTable.expiresAt, new Date())))
      .limit(1);
    if (row && !row.disabledAt) state.userId = row.userId;
    next();
  } catch (error) {
    next(error);
  }
}

export function getAuth(req: Request): AuthState {
  return (req as RequestWithAuth).academyAuth ?? { userId: null };
}

// ---- Forma "Clerk" dos utilizadores --------------------------------------

export type AcademyUser = {
  id: string;
  emailAddresses: { id: string; emailAddress: string; verification: { status: "verified" | "unverified" } }[];
  primaryEmailAddressId: string;
  primaryEmailAddress: { emailAddress: string } | null;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  username: string | null;
  privateMetadata: Record<string, unknown>;
  createdAt: number;
  disabled: boolean;
  lastSignInAt: number | null;
};

export function toAcademyUser(row: AcademyUserRecord): AcademyUser {
  const emailId = `email_${row.id}`;
  const fullName = [row.firstName, row.lastName].filter(Boolean).join(" ") || null;
  return {
    id: row.id,
    emailAddresses: [{ id: emailId, emailAddress: row.email, verification: { status: row.emailVerified ? "verified" : "unverified" } }],
    primaryEmailAddressId: emailId,
    primaryEmailAddress: { emailAddress: row.email },
    firstName: row.firstName,
    lastName: row.lastName,
    fullName,
    username: null,
    privateMetadata: row.privateMetadata ?? {},
    createdAt: row.createdAt.getTime(),
    disabled: row.disabledAt !== null,
    lastSignInAt: row.lastSignInAt ? row.lastSignInAt.getTime() : null,
  };
}

class UserNotFoundError extends Error {}

export const clerkClient = {
  users: {
    async getUser(userId: string): Promise<AcademyUser> {
      const [row] = await db.select().from(academyUsersTable).where(eq(academyUsersTable.id, userId)).limit(1);
      if (!row) throw new UserNotFoundError("User not found.");
      return toAcademyUser(row);
    },
    async getUserList(params: { limit?: number; emailAddress?: string[]; query?: string }): Promise<{ data: AcademyUser[] }> {
      const conditions = [];
      if (params.emailAddress?.length) conditions.push(inArray(academyUsersTable.email, params.emailAddress.map(normalizeEmail)));
      if (params.query?.trim()) {
        const q = `%${params.query.trim().replace(/[%_\\]/g, "\\$&")}%`;
        conditions.push(or(
          ilike(academyUsersTable.email, q),
          ilike(academyUsersTable.firstName, q),
          ilike(academyUsersTable.lastName, q),
          ilike(sql`coalesce(${academyUsersTable.firstName}, '') || ' ' || coalesce(${academyUsersTable.lastName}, '')`, q),
        ));
      }
      const rows = await db.select().from(academyUsersTable)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(academyUsersTable.createdAt)
        .limit(params.limit ?? 500);
      return { data: rows.map(toAcademyUser) };
    },
    async updateUserMetadata(userId: string, update: { privateMetadata: Record<string, unknown> }): Promise<AcademyUser> {
      const [row] = await db.update(academyUsersTable)
        .set({ privateMetadata: update.privateMetadata })
        .where(eq(academyUsersTable.id, userId))
        .returning();
      if (!row) throw new UserNotFoundError("User not found.");
      return toAcademyUser(row);
    },
  },
};

export async function createAcademyUser(input: {
  email: string;
  password: string;
  firstName?: string | null;
  lastName?: string | null;
  emailVerified?: boolean;
  privateMetadata?: Record<string, unknown>;
}): Promise<AcademyUserRecord> {
  const [row] = await db.insert(academyUsersTable).values({
    id: `user_${randomUUID().replaceAll("-", "")}`,
    email: normalizeEmail(input.email),
    passwordHash: await hashPassword(input.password),
    firstName: input.firstName?.trim() || null,
    lastName: input.lastName?.trim() || null,
    emailVerified: input.emailVerified ?? false,
    privateMetadata: input.privateMetadata ?? {},
  }).returning();
  return row!;
}

// Limite simples de tentativas de login por IP+e-mail (memória do processo).
const attempts = new Map<string, { count: number; resetAt: number }>();
export function tooManyAttempts(key: string): boolean {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) return false;
  return entry.count >= 8;
}
export function recordFailedAttempt(key: string): void {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) attempts.set(key, { count: 1, resetAt: now + 15 * 60_000 });
  else entry.count += 1;
  if (attempts.size > 10_000) for (const [k, v] of attempts) if (v.resetAt < now) attempts.delete(k);
}
export function clearAttempts(key: string): void {
  attempts.delete(key);
}
