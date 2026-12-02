import { boolean, index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Contas locais da Academia (substituem o Clerk na hospedagem própria).
export const academyUsersTable = pgTable(
  "academy_users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    emailVerified: boolean("email_verified").notNull().default(false),
    privateMetadata: jsonb("private_metadata").$type<Record<string, unknown>>().notNull().default({}),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
);

export const academySessionsTable = pgTable(
  "academy_sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id").notNull().references(() => academyUsersTable.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    userAgent: text("user_agent"),
    ip: text("ip"),
  },
  (table) => [index("academy_sessions_user_idx").on(table.userId)],
);

export type AcademyUserRecord = typeof academyUsersTable.$inferSelect;
