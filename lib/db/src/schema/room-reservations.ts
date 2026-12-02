import {
  boolean,
  date,
  index,
  integer,
  pgTable,
  serial,
  text,
  time,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const roomReservationsTable = pgTable(
  "room_reservations",
  {
    id: serial("id").primaryKey(),
    roomId: text("room_id").notNull(),
    bookingDate: date("booking_date", { mode: "string" }).notNull(),
    startTime: time("start_time").notNull(),
    endTime: time("end_time").notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    priceKz: integer("price_kz").notNull(),
    name: text("name").notNull(),
    company: text("company"),
    nif: text("nif").notNull(),
    phone: text("phone"),
    email: text("email"),
    period: text("period"),
    endsNextDay: boolean("ends_next_day").notNull().default(false),
    deskcommAppointmentId: text("deskcomm_appointment_id"),
    status: text("status").notNull().default("confirmed"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledByUserId: text("cancelled_by_user_id"),
    cancelledByName: text("cancelled_by_name"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    // Sinal de 50% por Referência Multicaixa (migração 004). `paymentId` é o id público da
    // página de estado (o `id` serial seria enumerável).
    paymentId: uuid("payment_id"),
    paymentEntity: text("payment_entity"),
    paymentReference: text("payment_reference"),
    paymentAmountKz: integer("payment_amount_kz"),
    paymentStatus: text("payment_status"),
    paymentExpiresAt: timestamp("payment_expires_at", { withTimezone: true }),
    paymentTransactionId: text("payment_transaction_id"),
    paidAmountKz: integer("paid_amount_kz"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    // As notas exatas que a Agenda gravou ("Pedido pelo site: …"); a confirmação acrescenta o pagamento.
    agendaNotes: text("agenda_notes"),
    agendaConfirmError: text("agenda_confirm_error"),
  },
  (table) => [index("room_reservations_room_date_idx").on(table.roomId, table.bookingDate)],
);

export type RoomReservationRecord = typeof roomReservationsTable.$inferSelect;
