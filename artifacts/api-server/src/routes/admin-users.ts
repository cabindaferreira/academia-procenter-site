import { eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CreateAdminUserBody,
  CreateAdminUserResponse,
  DeleteAdminUserParams,
  ListAdminUsersQueryParams,
  ListAdminUsersResponse,
  ResetAdminUserPasswordParams,
  ResetAdminUserPasswordResponse,
  UpdateAdminUserBody,
  UpdateAdminUserParams,
  UpdateAdminUserResponse,
} from "@workspace/api-zod";
import { academyUsersTable, db } from "@workspace/db";
import { getAcademyAdmin, hasAcademyRole, rolesFor } from "../lib/admin-auth";
import {
  clerkClient,
  createAcademyUser,
  destroyUserSessions,
  generatePassword,
  hashPassword,
  normalizeEmail,
  toAcademyUser,
  type AcademyUser,
} from "../lib/auth";

// Gestão de contas: administradores gerem alunos e equipa; só o proprietário
// concede/retira o papel de administrador ou mexe em contas de administradores.

const router: IRouter = Router();
const KNOWN_ROLES = ["academy_admin", "course_staff", "room_staff"] as const;

function isOwner(user: AcademyUser): boolean {
  return user.privateMetadata.academyOwner === true;
}

function isAdminUser(user: AcademyUser): boolean {
  return isOwner(user) || hasAcademyRole(user, "academy_admin");
}

function userResult(user: AcademyUser) {
  return {
    id: user.id,
    email: user.primaryEmailAddress?.emailAddress ?? "",
    firstName: user.firstName,
    lastName: user.lastName,
    emailVerified: user.emailAddresses[0]?.verification.status === "verified",
    disabled: user.disabled,
    isOwner: isOwner(user),
    roles: rolesFor(user).filter((role): role is (typeof KNOWN_ROLES)[number] => (KNOWN_ROLES as readonly string[]).includes(role)),
    createdAt: new Date(user.createdAt).toISOString(),
    lastSignInAt: user.lastSignInAt ? new Date(user.lastSignInAt).toISOString() : null,
  };
}

function metadataWithRoles(user: AcademyUser, roles: readonly string[]): Record<string, unknown> {
  const metadata = { ...user.privateMetadata };
  const others = rolesFor(user).filter((role) => !(KNOWN_ROLES as readonly string[]).includes(role) && role !== "admin");
  metadata.academyRoles = [...new Set([...others, ...roles])];
  if (metadata.academyRole === "admin" && !roles.includes("academy_admin")) metadata.academyRole = null;
  return metadata;
}

async function loadTarget(userId: string): Promise<AcademyUser | null> {
  try {
    return await clerkClient.users.getUser(userId);
  } catch {
    return null;
  }
}

router.get("/admin/users", async (req, res): Promise<void> => {
  if (!(await getAcademyAdmin(req, res))) return;
  const parsed = ListAdminUsersQueryParams.safeParse(req.query);
  const search = parsed.success ? parsed.data.search?.trim() : undefined;
  const result = await clerkClient.users.getUserList({ query: search, limit: 1000 });
  const users = result.data.sort((a, b) => b.createdAt - a.createdAt).map(userResult);
  res.json(ListAdminUsersResponse.parse(users));
});

router.post("/admin/users", async (req, res): Promise<void> => {
  const admin = await getAcademyAdmin(req, res);
  if (!admin) return;
  const parsed = CreateAdminUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Indique nome, apelido e um e-mail válido." });
    return;
  }
  if (parsed.data.roles.includes("academy_admin") && !admin.isOwner) {
    res.status(403).json({ error: "Só o proprietário pode criar administradores." });
    return;
  }
  const email = normalizeEmail(parsed.data.email);
  const [existing] = await db.select({ id: academyUsersTable.id }).from(academyUsersTable).where(eq(academyUsersTable.email, email)).limit(1);
  if (existing) {
    res.status(409).json({ error: "Já existe uma conta com este e-mail." });
    return;
  }
  const temporaryPassword = generatePassword();
  const row = await createAcademyUser({
    email,
    password: temporaryPassword,
    firstName: parsed.data.firstName,
    lastName: parsed.data.lastName,
    emailVerified: true,
    privateMetadata: { academyRoles: [...new Set(parsed.data.roles)] },
  });
  res.status(201).json(CreateAdminUserResponse.parse({ user: userResult(toAcademyUser(row)), temporaryPassword }));
});

router.patch("/admin/users/:userId", async (req, res): Promise<void> => {
  const admin = await getAcademyAdmin(req, res);
  if (!admin) return;
  const params = UpdateAdminUserParams.safeParse(req.params);
  const parsed = UpdateAdminUserBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Dados inválidos." });
    return;
  }
  const target = await loadTarget(params.data.userId);
  if (!target) {
    res.status(404).json({ error: "O utilizador não foi encontrado." });
    return;
  }
  const self = target.id === admin.userId;
  const changesAdminRole = parsed.data.roles.includes("academy_admin") !== hasAcademyRole(target, "academy_admin");
  if (!admin.isOwner && (isAdminUser(target) && !self || changesAdminRole)) {
    res.status(403).json({ error: "Só o proprietário pode alterar contas de administradores." });
    return;
  }
  if (isOwner(target) && (parsed.data.disabled || !parsed.data.roles.includes("academy_admin"))) {
    res.status(400).json({ error: "A conta proprietária não pode ser desactivada nem perder o acesso de administrador." });
    return;
  }
  if (self && parsed.data.disabled) {
    res.status(400).json({ error: "Não pode desactivar a sua própria conta." });
    return;
  }
  if (self && changesAdminRole) {
    res.status(400).json({ error: "Não pode alterar o seu próprio acesso de administrador." });
    return;
  }
  const [row] = await db.update(academyUsersTable).set({
    firstName: parsed.data.firstName.trim(),
    lastName: parsed.data.lastName.trim(),
    emailVerified: parsed.data.emailVerified,
    disabledAt: parsed.data.disabled ? (target.disabled ? undefined : new Date()) : null,
    privateMetadata: metadataWithRoles(target, parsed.data.roles),
  }).where(eq(academyUsersTable.id, target.id)).returning();
  if (parsed.data.disabled) await destroyUserSessions(target.id);
  res.json(UpdateAdminUserResponse.parse(userResult(toAcademyUser(row!))));
});

router.post("/admin/users/:userId/reset-password", async (req, res): Promise<void> => {
  const admin = await getAcademyAdmin(req, res);
  if (!admin) return;
  const params = ResetAdminUserPasswordParams.safeParse(req.params);
  const target = params.success ? await loadTarget(params.data.userId) : null;
  if (!target) {
    res.status(404).json({ error: "O utilizador não foi encontrado." });
    return;
  }
  if (!admin.isOwner && isAdminUser(target) && target.id !== admin.userId) {
    res.status(403).json({ error: "Só o proprietário pode redefinir a palavra-passe de administradores." });
    return;
  }
  const temporaryPassword = generatePassword();
  const [row] = await db.update(academyUsersTable)
    .set({ passwordHash: await hashPassword(temporaryPassword) })
    .where(eq(academyUsersTable.id, target.id))
    .returning();
  await destroyUserSessions(target.id);
  res.json(ResetAdminUserPasswordResponse.parse({ user: userResult(toAcademyUser(row!)), temporaryPassword }));
});

router.delete("/admin/users/:userId", async (req, res): Promise<void> => {
  const admin = await getAcademyAdmin(req, res);
  if (!admin) return;
  const params = DeleteAdminUserParams.safeParse(req.params);
  const target = params.success ? await loadTarget(params.data.userId) : null;
  if (!target) {
    res.status(404).json({ error: "O utilizador não foi encontrado." });
    return;
  }
  if (isOwner(target) || target.id === admin.userId) {
    res.status(400).json({ error: "A conta proprietária e a sua própria conta não podem ser apagadas." });
    return;
  }
  if (!admin.isOwner && isAdminUser(target)) {
    res.status(403).json({ error: "Só o proprietário pode apagar administradores." });
    return;
  }
  await db.delete(academyUsersTable).where(eq(academyUsersTable.id, target.id));
  res.status(204).end();
});

export default router;
