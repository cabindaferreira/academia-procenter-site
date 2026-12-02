// Ferramenta de linha de comando (dentro do contentor):
//   node dist/cli.mjs create-owner <email> <nome> <apelido>
//   node dist/cli.mjs reset-password <email>
import { eq } from "drizzle-orm";
import { academyUsersTable, db, pool } from "@workspace/db";
import { createAcademyUser, destroyUserSessions, generatePassword, hashPassword, normalizeEmail } from "./lib/auth";

async function main(): Promise<void> {
  const [command, rawEmail, firstName, lastName] = process.argv.slice(2);
  if (!command || !rawEmail) throw new Error("uso: create-owner <email> <nome> <apelido> | reset-password <email>");
  const email = normalizeEmail(rawEmail);
  const password = generatePassword();
  const [existing] = await db.select().from(academyUsersTable).where(eq(academyUsersTable.email, email)).limit(1);

  if (command === "create-owner") {
    const metadata = { ...(existing?.privateMetadata ?? {}), academyOwner: true, academyRoles: ["academy_admin"] };
    if (existing) {
      await db.update(academyUsersTable)
        .set({ passwordHash: await hashPassword(password), emailVerified: true, disabledAt: null, privateMetadata: metadata })
        .where(eq(academyUsersTable.id, existing.id));
      await destroyUserSessions(existing.id);
    } else {
      await createAcademyUser({ email, password, firstName, lastName, emailVerified: true, privateMetadata: metadata });
    }
  } else if (command === "reset-password") {
    if (!existing) throw new Error(`conta não encontrada: ${email}`);
    await db.update(academyUsersTable).set({ passwordHash: await hashPassword(password) }).where(eq(academyUsersTable.id, existing.id));
    await destroyUserSessions(existing.id);
  } else {
    throw new Error(`comando desconhecido: ${command}`);
  }
  console.log(`${email}\t${password}`);
}

main().then(() => pool.end(), async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await pool.end();
  process.exit(1);
});
