import { and, desc, eq, ilike, isNotNull, isNull } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CreateAdminSubscriberBody,
  CreateAdminSubscriberResponse,
  DeleteAdminSubscriberParams,
  ListAdminSubscribersQueryParams,
  ListAdminSubscribersResponse,
  UpdateAdminSubscriberBody,
  UpdateAdminSubscriberParams,
  UpdateAdminSubscriberResponse,
} from "@workspace/api-zod";
import { db, newsletterSignupsTable, type NewsletterSignup } from "@workspace/db";
import { getAcademyAdmin } from "../lib/admin-auth";

const router: IRouter = Router();

function subscriberResult(row: NewsletterSignup) {
  return {
    id: row.id,
    email: row.email,
    active: row.unsubscribedAt === null,
    confirmationSentAt: row.confirmationSentAt,
    unsubscribedAt: row.unsubscribedAt,
    createdAt: row.createdAt,
  };
}

router.get("/admin/newsletter", async (req, res): Promise<void> => {
  if (!(await getAcademyAdmin(req, res))) return;
  const parsed = ListAdminSubscribersQueryParams.safeParse(req.query);
  const search = parsed.success ? parsed.data.search?.trim() : undefined;
  const status = parsed.success ? parsed.data.status ?? "all" : "all";
  const conditions = [];
  if (search) conditions.push(ilike(newsletterSignupsTable.email, `%${search.replace(/[%_\\]/g, "\\$&")}%`));
  if (status === "active") conditions.push(isNull(newsletterSignupsTable.unsubscribedAt));
  if (status === "unsubscribed") conditions.push(isNotNull(newsletterSignupsTable.unsubscribedAt));
  const rows = await db.select().from(newsletterSignupsTable)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(newsletterSignupsTable.createdAt))
    .limit(5000);
  res.json(ListAdminSubscribersResponse.parse(rows.map(subscriberResult)));
});

router.post("/admin/newsletter", async (req, res): Promise<void> => {
  if (!(await getAcademyAdmin(req, res))) return;
  const parsed = CreateAdminSubscriberBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Indique um endereço de e-mail válido." });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const [existing] = await db.select().from(newsletterSignupsTable).where(eq(newsletterSignupsTable.email, email)).limit(1);
  if (existing && existing.unsubscribedAt === null) {
    res.status(409).json({ error: "Este e-mail já está subscrito." });
    return;
  }
  const [row] = existing
    ? await db.update(newsletterSignupsTable).set({ unsubscribedAt: null }).where(eq(newsletterSignupsTable.id, existing.id)).returning()
    : await db.insert(newsletterSignupsTable).values({ email }).returning();
  res.status(201).json(CreateAdminSubscriberResponse.parse(subscriberResult(row!)));
});

router.patch("/admin/newsletter/:id", async (req, res): Promise<void> => {
  if (!(await getAcademyAdmin(req, res))) return;
  const params = UpdateAdminSubscriberParams.safeParse(req.params);
  const parsed = UpdateAdminSubscriberBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Dados inválidos." });
    return;
  }
  const [row] = await db.update(newsletterSignupsTable)
    .set({ unsubscribedAt: parsed.data.active ? null : new Date() })
    .where(eq(newsletterSignupsTable.id, params.data.id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Subscritor não encontrado." });
    return;
  }
  res.json(UpdateAdminSubscriberResponse.parse(subscriberResult(row)));
});

router.delete("/admin/newsletter/:id", async (req, res): Promise<void> => {
  if (!(await getAcademyAdmin(req, res))) return;
  const params = DeleteAdminSubscriberParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Identificador inválido." });
    return;
  }
  const deleted = await db.delete(newsletterSignupsTable).where(eq(newsletterSignupsTable.id, params.data.id)).returning({ id: newsletterSignupsTable.id });
  if (!deleted.length) {
    res.status(404).json({ error: "Subscritor não encontrado." });
    return;
  }
  res.status(204).end();
});

export default router;
