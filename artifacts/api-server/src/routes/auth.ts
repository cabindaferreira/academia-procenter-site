import { eq } from "drizzle-orm";
import { Router, type IRouter, type Request } from "express";
import {
  ChangePasswordBody,
  GetAuthProfileResponse,
  GetAuthSessionResponse,
  SignInBody,
  SignUpBody,
  SyncAuthProfileResponse,
} from "@workspace/api-zod";
import { academyUsersTable, appUsersTable, db } from "@workspace/db";
import {
  burnPasswordCheck,
  clearAttempts,
  clerkClient,
  createAcademyUser,
  createSession,
  destroySession,
  destroyUserSessions,
  getAuth,
  hashPassword,
  normalizeEmail,
  recordFailedAttempt,
  tooManyAttempts,
  toAcademyUser,
  verifyPassword,
  type AcademyUser,
} from "../lib/auth";
import { bootstrapConfiguredOwner, hasAcademyRole, rolesFor } from "../lib/admin-auth";

const router: IRouter = Router();
const KNOWN_ROLES = new Set(["academy_admin", "course_staff", "room_staff"]);

function sessionUser(user: AcademyUser) {
  const metadata = user.privateMetadata;
  const isOwner = metadata.academyOwner === true;
  return {
    id: user.id,
    email: user.primaryEmailAddress?.emailAddress ?? "",
    firstName: user.firstName,
    lastName: user.lastName,
    emailVerified: user.emailAddresses[0]?.verification.status === "verified",
    isOwner,
    isAdmin: isOwner || hasAcademyRole(user, "academy_admin"),
    roles: rolesFor(user).filter((role) => KNOWN_ROLES.has(role)),
  };
}

function attemptKey(req: Request, email: string): string {
  return `${req.ip ?? "?"}|${email}`;
}

router.get("/auth/session", async (req, res): Promise<void> => {
  const { userId } = getAuth(req);
  if (!userId) {
    res.json(GetAuthSessionResponse.parse({ user: null }));
    return;
  }
  const user = await bootstrapConfiguredOwner(await clerkClient.users.getUser(userId));
  res.json(GetAuthSessionResponse.parse({ user: sessionUser(user) }));
});

router.post("/auth/sign-in", async (req, res): Promise<void> => {
  const parsed = SignInBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Indique um e-mail e uma palavra-passe válidos." });
    return;
  }
  const email = normalizeEmail(parsed.data.email);
  const key = attemptKey(req, email);
  if (tooManyAttempts(key)) {
    res.status(429).json({ error: "Demasiadas tentativas. Aguarde 15 minutos e tente novamente." });
    return;
  }
  const [row] = await db.select().from(academyUsersTable).where(eq(academyUsersTable.email, email)).limit(1);
  const valid = row ? await verifyPassword(parsed.data.password, row.passwordHash) : (await burnPasswordCheck(parsed.data.password), false);
  if (!row || !valid) {
    recordFailedAttempt(key);
    res.status(401).json({ error: "E-mail ou palavra-passe incorrectos." });
    return;
  }
  if (row.disabledAt) {
    res.status(401).json({ error: "Esta conta está desactivada. Contacte a Academia Procenter." });
    return;
  }
  clearAttempts(key);
  await createSession(req, res, row.id);
  const user = await bootstrapConfiguredOwner(toAcademyUser(row));
  res.json(GetAuthSessionResponse.parse({ user: sessionUser(user) }));
});

router.post("/auth/sign-up", async (req, res): Promise<void> => {
  const parsed = SignUpBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Preencha nome, apelido, e-mail e uma palavra-passe com pelo menos 8 caracteres." });
    return;
  }
  const email = normalizeEmail(parsed.data.email);
  const [existing] = await db.select({ id: academyUsersTable.id }).from(academyUsersTable).where(eq(academyUsersTable.email, email)).limit(1);
  if (existing) {
    res.status(409).json({ error: "Já existe uma conta com este e-mail. Inicie sessão." });
    return;
  }
  let row;
  try {
    row = await createAcademyUser({ email, password: parsed.data.password, firstName: parsed.data.firstName, lastName: parsed.data.lastName });
  } catch {
    res.status(409).json({ error: "Já existe uma conta com este e-mail. Inicie sessão." });
    return;
  }
  await createSession(req, res, row.id);
  res.status(201).json(GetAuthSessionResponse.parse({ user: sessionUser(toAcademyUser(row)) }));
});

router.post("/auth/sign-out", async (req, res): Promise<void> => {
  await destroySession(req, res);
  res.status(204).end();
});

router.post("/auth/password", async (req, res): Promise<void> => {
  const { userId } = getAuth(req);
  if (!userId) {
    res.status(401).json({ error: "Inicie sessão para continuar." });
    return;
  }
  const parsed = ChangePasswordBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "A nova palavra-passe deve ter pelo menos 8 caracteres." });
    return;
  }
  const [row] = await db.select().from(academyUsersTable).where(eq(academyUsersTable.id, userId)).limit(1);
  if (!row || !(await verifyPassword(parsed.data.currentPassword, row.passwordHash))) {
    res.status(400).json({ error: "A palavra-passe actual está incorrecta." });
    return;
  }
  await db.update(academyUsersTable).set({ passwordHash: await hashPassword(parsed.data.newPassword) }).where(eq(academyUsersTable.id, userId));
  await destroyUserSessions(userId);
  await createSession(req, res, userId);
  res.status(204).end();
});

router.post("/auth/profile", async (req, res): Promise<void> => {
  const { userId } = getAuth(req);
  if (!userId) {
    res.status(401).json({ error: "Inicie sessão para continuar." });
    return;
  }

  const user = await clerkClient.users.getUser(userId);
  const values = {
    clerkUserId: userId,
    email: user.primaryEmailAddress?.emailAddress ?? null,
    firstName: user.firstName,
    lastName: user.lastName,
  };

  const [profile] = await db
    .insert(appUsersTable)
    .values(values)
    .onConflictDoUpdate({
      target: appUsersTable.clerkUserId,
      set: {
        email: values.email,
        firstName: values.firstName,
        lastName: values.lastName,
        updatedAt: new Date(),
      },
    })
    .returning({
      id: appUsersTable.clerkUserId,
      email: appUsersTable.email,
      firstName: appUsersTable.firstName,
      lastName: appUsersTable.lastName,
      createdAt: appUsersTable.createdAt,
      updatedAt: appUsersTable.updatedAt,
    });

  if (!profile) {
    res.status(500).json({ error: "Não foi possível guardar o perfil." });
    return;
  }

  res.json(GetAuthProfileResponse.parse(profile));
});

router.get("/auth/profile", async (req, res): Promise<void> => {
  const { userId } = getAuth(req);
  if (!userId) {
    res.status(401).json({ error: "Inicie sessão para continuar." });
    return;
  }

  const [profile] = await db
    .select({
      id: appUsersTable.clerkUserId,
      email: appUsersTable.email,
      firstName: appUsersTable.firstName,
      lastName: appUsersTable.lastName,
      createdAt: appUsersTable.createdAt,
      updatedAt: appUsersTable.updatedAt,
    })
    .from(appUsersTable)
    .where(eq(appUsersTable.clerkUserId, userId));

  if (!profile) {
    res.status(404).json({ error: "Perfil ainda não sincronizado." });
    return;
  }

  res.json(SyncAuthProfileResponse.parse(profile));
});

export default router;
