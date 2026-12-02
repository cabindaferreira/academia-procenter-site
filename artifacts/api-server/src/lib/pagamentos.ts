// Um pagamento de Referência Multicaixa chega por dois caminhos: o webhook (se a ProxyPay
// o enviar para este site) e a fila GET /payments, lida pelo poller. Os dois passam por
// `processarPagamento`, que é idempotente: o mesmo pagamento processado duas vezes não
// confirma nem envia nada em dobro.
//
// A referência pode ser de uma inscrição em curso (paga 100%) ou de uma reserva de sala
// (sinal de 50%; paga, confirma a reserva na Agenda do DeskComm). Referência que não é
// deste site devolve `null` e NÃO é confirmada na fila — pode ser do Vendure.
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { courseEnrollmentsTable, db, roomReservationsTable } from "@workspace/db";
import { sendCoursePaymentConfirmation } from "./course-payment-email";
import { confirmarNaAgenda } from "./deskcomm-agenda";
import { acknowledgePayment, listPendingPayments, proxyPayConfigured } from "./proxypay";
import { logger } from "./logger";
import { notasDaReservaPaga } from "./sinal-de-sala";

export type EventoDePagamento = { referenceId: string; transactionId: string; amount: number };

type Log = Pick<typeof logger, "info" | "warn" | "error">;

export async function processarPagamento(evento: EventoDePagamento, log: Log = logger): Promise<"curso" | "sala" | null> {
  if (await pagamentoDeCurso(evento, log)) return "curso";
  if (await pagamentoDeSala(evento, log)) return "sala";
  return null;
}

async function pagamentoDeCurso(evento: EventoDePagamento, log: Log): Promise<boolean> {
  const { referenceId, transactionId, amount } = evento;
  const [existing] = await db
    .select()
    .from(courseEnrollmentsTable)
    .where(eq(courseEnrollmentsTable.paymentReference, referenceId))
    .limit(1);
  if (!existing) return false;

  if (!Number.isFinite(amount) || amount !== existing.amountKz) {
    if (existing.paymentStatus === "pending") {
      await db
        .update(courseEnrollmentsTable)
        .set({
          paymentStatus: "review_required",
          paymentTransactionId: transactionId,
          paymentAmountKz: Number.isFinite(amount) ? Math.round(amount) : null,
          updatedAt: new Date(),
        })
        .where(and(eq(courseEnrollmentsTable.id, existing.id), eq(courseEnrollmentsTable.paymentStatus, "pending")));
    }
    log.warn({ enrollmentId: existing.id }, "ProxyPay payment amount requires manual review");
    return true;
  }

  let enrollment = existing;
  if (existing.paymentStatus === "pending") {
    const [updated] = await db
      .update(courseEnrollmentsTable)
      .set({
        paymentStatus: "paid",
        paymentTransactionId: transactionId,
        paymentAmountKz: Math.round(amount),
        paidAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(courseEnrollmentsTable.id, existing.id), eq(courseEnrollmentsTable.paymentStatus, "pending")))
      .returning();
    if (updated) {
      enrollment = updated;
    } else {
      const [latest] = await db.select().from(courseEnrollmentsTable).where(eq(courseEnrollmentsTable.id, existing.id)).limit(1);
      if (latest) enrollment = latest;
    }
  }

  if (enrollment.paymentStatus !== "paid" || enrollment.paymentTransactionId !== transactionId) {
    log.warn({ enrollmentId: enrollment.id }, "Ignored duplicate or non-payable ProxyPay event");
    return true;
  }

  const [emailClaim] = await db
    .update(courseEnrollmentsTable)
    .set({ confirmationEmailStatus: "sending", updatedAt: new Date() })
    .where(and(
      eq(courseEnrollmentsTable.id, enrollment.id),
      inArray(courseEnrollmentsTable.confirmationEmailStatus, ["pending", "failed"]),
    ))
    .returning({ id: courseEnrollmentsTable.id });

  if (emailClaim) {
    try {
      await sendCoursePaymentConfirmation({
        enrollmentId: enrollment.id,
        name: enrollment.fullName,
        email: enrollment.email,
        courseTitle: enrollment.courseTitle,
        amountKz: enrollment.amountKz,
        paymentReference: enrollment.paymentReference,
      });
      await db
        .update(courseEnrollmentsTable)
        .set({ confirmationEmailStatus: "sent", confirmationEmailSentAt: new Date(), updatedAt: new Date() })
        .where(eq(courseEnrollmentsTable.id, enrollment.id));
    } catch (error) {
      // O pagamento já ficou registado; o e-mail reenvia-se pelo painel ("Reenviar confirmação").
      await db
        .update(courseEnrollmentsTable)
        .set({ confirmationEmailStatus: "failed", updatedAt: new Date() })
        .where(eq(courseEnrollmentsTable.id, enrollment.id));
      log.error(
        { enrollmentId: enrollment.id, errorName: error instanceof Error ? error.name : "UnknownError" },
        "Payment was recorded but confirmation email failed",
      );
    }
  }
  return true;
}

function agoraEmLuanda(): string {
  return new Intl.DateTimeFormat("pt-PT", {
    timeZone: "Africa/Luanda", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date());
}

async function pagamentoDeSala(evento: EventoDePagamento, log: Log): Promise<boolean> {
  const { referenceId, transactionId, amount } = evento;
  const [reserva] = await db
    .select()
    .from(roomReservationsTable)
    .where(eq(roomReservationsTable.paymentReference, referenceId))
    .limit(1);
  if (!reserva) return false;

  if (reserva.paymentStatus === "paid" || reserva.paymentStatus === "review_required") {
    if (reserva.paymentTransactionId !== transactionId) {
      log.warn({ reservationId: reserva.id }, "Second payment for an already paid room reference");
    }
    return true;
  }

  const devido = reserva.paymentAmountKz ?? 0;
  const valorCerto = Number.isFinite(amount) && Math.round(amount) === devido;
  const [paga] = await db
    .update(roomReservationsTable)
    .set({
      paymentStatus: valorCerto ? "paid" : "review_required",
      paymentTransactionId: transactionId,
      paidAmountKz: Number.isFinite(amount) ? Math.round(amount) : null,
      paidAt: new Date(),
    })
    .where(and(eq(roomReservationsTable.id, reserva.id), inArray(roomReservationsTable.paymentStatus, ["pending", "expired"])))
    .returning();
  if (!paga) return true;
  if (!valorCerto) {
    log.warn({ reservationId: reserva.id }, "Room payment amount requires manual review");
    return true;
  }
  if (paga.cancelledAt) {
    // Pago depois de cancelado no painel: não ressuscita a reserva; a equipa devolve ou remarca.
    await db.update(roomReservationsTable)
      .set({ paymentStatus: "review_required", agendaConfirmError: "pago depois de cancelado no painel do site" })
      .where(eq(roomReservationsTable.id, paga.id));
    log.warn({ reservationId: paga.id }, "Room payment arrived after cancellation");
    return true;
  }
  await confirmarReservaPaga(paga, log);
  return true;
}

type ReservaPaga = typeof roomReservationsTable.$inferSelect;

async function confirmarReservaPaga(reserva: ReservaPaga, log: Log): Promise<void> {
  if (!reserva.deskcommAppointmentId) {
    await db.update(roomReservationsTable)
      .set({ status: "review_required", agendaConfirmError: "reserva sem agendamento no DeskComm" })
      .where(eq(roomReservationsTable.id, reserva.id));
    return;
  }
  const resultado = await confirmarNaAgenda(reserva.deskcommAppointmentId, notasDaReservaPaga(reserva, agoraEmLuanda()));
  if (resultado.ok) {
    await db.update(roomReservationsTable)
      .set({ status: "confirmed", agendaConfirmError: null })
      .where(eq(roomReservationsTable.id, reserva.id));
    log.info({ reservationId: reserva.id }, "Room reservation paid and confirmed in the agenda");
    return;
  }
  // Definitivo (ex.: outra reserva já fechou a sala): pagamento recebido, a equipa resolve
  // (outra data/sala ou devolução). Transitório: o poller tenta de novo.
  await db.update(roomReservationsTable)
    .set({ status: resultado.definitivo ? "review_required" : "pending", agendaConfirmError: resultado.mensagem })
    .where(eq(roomReservationsTable.id, reserva.id));
  log.error({ reservationId: reserva.id, definitivo: resultado.definitivo, motivo: resultado.mensagem }, "Paid room reservation could not be confirmed in the agenda");
}

// Reservas pagas cuja confirmação na Agenda falhou por erro transitório.
async function reconfirmarPendentes(log: Log): Promise<void> {
  const pendentes = await db
    .select()
    .from(roomReservationsTable)
    .where(and(
      eq(roomReservationsTable.paymentStatus, "paid"),
      eq(roomReservationsTable.status, "pending"),
      isNotNull(roomReservationsTable.agendaConfirmError),
      isNull(roomReservationsTable.cancelledAt),
    ))
    .limit(20);
  for (const reserva of pendentes) await confirmarReservaPaga(reserva, log);
}

// ---------------------------------------------------------------------------
// Poller da fila da ProxyPay.
// ---------------------------------------------------------------------------

let emCurso = false;

export async function lerFilaDePagamentos(log: Log = logger): Promise<void> {
  if (emCurso || !proxyPayConfigured()) return;
  emCurso = true;
  try {
    const pagamentos = await listPendingPayments();
    for (const pagamento of pagamentos) {
      const evento: EventoDePagamento = {
        referenceId: String(pagamento.reference_id),
        transactionId: String(pagamento.transaction_id),
        amount: Number(pagamento.amount),
      };
      const dono = await processarPagamento(evento, log);
      // Só confirma na fila o que é deste site: o resto é do Vendure (mesma entidade).
      if (dono) await acknowledgePayment(pagamento.id);
    }
    await reconfirmarPendentes(log);
  } catch (error) {
    log.error({ errorName: error instanceof Error ? error.name : "UnknownError", message: error instanceof Error ? error.message : undefined }, "ProxyPay queue poll failed");
  } finally {
    emCurso = false;
  }
}

export function iniciarLeituraDaFila(): void {
  const segundos = Number(process.env.PROXYPAY_POLL_SECONDS ?? 120);
  if (!proxyPayConfigured() || !Number.isFinite(segundos) || segundos <= 0) {
    logger.warn("ProxyPay queue poller disabled (no key or PROXYPAY_POLL_SECONDS<=0)");
    return;
  }
  setTimeout(() => void lerFilaDePagamentos(), 15_000);
  setInterval(() => void lerFilaDePagamentos(), Math.max(60, segundos) * 1000).unref();
}
