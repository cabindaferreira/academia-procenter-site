import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { Router, type IRouter, type Response } from "express";
import { clerkClient, getAuth } from "../lib/auth";
import {
  CancelRoomReservationParams,
  CancelRoomReservationResponse,
  CheckRoomAvailabilityBody,
  CheckRoomAvailabilityResponse,
  CreateRoomReservationBody,
  CreateRoomReservationResponse,
  GetRoomBookingSettingsResponse,
  GetRoomReservationPaymentResponse,
  ListRoomReservationsQueryParams,
  ListRoomReservationsResponse,
  ListRoomPhotosResponse,
  ListRoomsResponse,
  UpdateRoomBookingSettingsBody,
  UpdateRoomBookingSettingsResponse,
} from "@workspace/api-zod";
import { academyMediaTable, db, roomBookingSettingsTable, roomReservationsTable } from "@workspace/db";
import { bootstrapConfiguredOwner } from "../lib/admin-auth";
import {
  PROXYPAY_ENTITY,
  ProxyPayNotConfiguredError,
  ProxyPayRequestError,
  createProxyPayReference,
  proxyPayConfigured,
} from "../lib/proxypay";
import { valorDoSinal, validadeDaReferencia } from "../lib/sinal-de-sala";
import { AgendaError, escolhasDoPedido, horariosLivres, lerSlotId, marcarNaAgenda, tarifasDaSala, tiposDaAgenda } from "../lib/deskcomm-agenda";
import {
  defaultRoomBookingSettings,
  filterRoomReservationsForStaff,
  getRoom,
  getRooms,
  hasRoom,
  hasRoomStaffAccess,
  isTodayOrFuture,
  isValidBookingDate,
  roomStaffReservationResponse,
  type RoomBookingRules,
  type RoomBookingSettings,
} from "../lib/rooms";

const router: IRouter = Router();
const bookingSettingsId = 1;

async function loadRoomBookingSettings(): Promise<RoomBookingSettings> {
  let [record] = await db
    .select({ settings: roomBookingSettingsTable.settings })
    .from(roomBookingSettingsTable)
    .where(eq(roomBookingSettingsTable.id, bookingSettingsId));

  if (!record) {
    await db
      .insert(roomBookingSettingsTable)
      .values({ id: bookingSettingsId, settings: defaultRoomBookingSettings })
      .onConflictDoNothing();
    [record] = await db
      .select({ settings: roomBookingSettingsTable.settings })
      .from(roomBookingSettingsTable)
      .where(eq(roomBookingSettingsTable.id, bookingSettingsId));
  }

  if (!record) throw new Error("Não foi possível carregar as regras de reserva das salas.");
  return comSalasNovas(record.settings as RoomBookingSettings);
}

// Regras gravadas antes de uma sala existir (ex.: Kardia) não a têm: completa com o padrão.
function comSalasNovas(settings: RoomBookingSettings): RoomBookingSettings {
  return { ...settings, roomRules: { ...defaultRoomBookingSettings.roomRules, ...settings.roomRules } };
}

function timeMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function isValidTime(value: string): boolean {
  return /^\d{2}:\d{2}$/.test(value)
    && Number(value.slice(0, 2)) < 24
    && Number(value.slice(3, 5)) < 60;
}

function validateSettings(settings: RoomBookingSettings): string | null {
  if (new Set(settings.holidayDates).size !== settings.holidayDates.length
    || settings.holidayDates.some((date) => !isValidBookingDate(date))) {
    return "A lista de feriados contém datas inválidas ou repetidas.";
  }

  for (const roomId of ["sala-soba", "sala-kilamba", "sala-kudi", "sala-ondjango", "sala-kardia"] as const) {
    const rules: RoomBookingRules = settings.roomRules[roomId];
    const times = [
      rules.standardStartTime, rules.standardEndTime,
      rules.afterHoursStartTime, rules.afterHoursEndTime,
      rules.sessionMorningStartTime, rules.sessionMorningEndTime,
      rules.sessionAfternoonStartTime, rules.sessionAfternoonEndTime,
    ];
    if (times.some((time) => !isValidTime(time))) return "Indique horários válidos no formato HH:MM.";

    const standardStart = timeMinutes(rules.standardStartTime);
    const standardEnd = timeMinutes(rules.standardEndTime);
    const afterStart = timeMinutes(rules.afterHoursStartTime);
    const afterEnd = timeMinutes(rules.afterHoursEndTime);
    const morningStart = timeMinutes(rules.sessionMorningStartTime);
    const morningEnd = timeMinutes(rules.sessionMorningEndTime);
    const afternoonStart = timeMinutes(rules.sessionAfternoonStartTime);
    const afternoonEnd = timeMinutes(rules.sessionAfternoonEndTime);

    if (standardStart >= standardEnd
      || standardEnd - standardStart < rules.standardMinimumHours * 60
      || afterStart < standardEnd
      || afterStart >= afterEnd
      || afterEnd > 24 * 60
      || morningStart >= morningEnd
      || morningEnd > afternoonStart
      || afternoonStart >= afternoonEnd) {
      return "Os horários de cada sala têm de estar ordenados e sem períodos sobrepostos.";
    }
  }
  return null;
}

async function requireRoomStaff(
  req: Parameters<typeof getAuth>[0],
  res: import("express").Response,
): Promise<{ userId: string; displayName: string } | null> {
  const { userId } = getAuth(req);
  if (!userId) {
    res.status(401).json({ error: "Inicie sessão para continuar." });
    return null;
  }

  const user = await bootstrapConfiguredOwner(await clerkClient.users.getUser(userId));
  const metadata = user.privateMetadata as Record<string, unknown>;
  if (!hasRoomStaffAccess(metadata)) {
    res.status(403).json({ error: "Esta área está reservada à equipa da Academia." });
    return null;
  }

  return {
    userId,
    displayName: user.fullName || user.username || user.primaryEmailAddress?.emailAddress || userId,
  };
}

router.get("/rooms", async (_req, res): Promise<void> => {
  const rooms = getRooms(tarifasDaSala);
  // Sala sem foto no tema (Kardia): a capa é a 1.ª foto que a equipa carregou no painel.
  const [capaKardia] = await db
    .select({ objectPath: academyMediaTable.objectPath })
    .from(academyMediaTable)
    .where(and(
      eq(academyMediaTable.roomId, "sala-kardia"),
      isNull(academyMediaTable.archivedAt),
      // A capa tem de ser imagem (é usada num <img>); vídeos entram só na galeria.
      sql`${academyMediaTable.contentType} like 'image/%'`,
    ))
    .orderBy(academyMediaTable.sortOrder, academyMediaTable.createdAt, academyMediaTable.id)
    .limit(1);
  res.json(ListRoomsResponse.parse(rooms.map((room) =>
    room.id === "sala-kardia" && capaKardia ? { ...room, image: `/api/storage${capaKardia.objectPath}` } : room,
  )));
});

router.get("/rooms/:roomId/photos", async (req, res): Promise<void> => {
  const roomId = String(req.params.roomId);
  if (!hasRoom(roomId)) {
    res.status(404).json({ error: "A sala não foi encontrada." });
    return;
  }
  const photos = await db
    .select({
      id: academyMediaTable.id,
      title: academyMediaTable.title,
      altText: academyMediaTable.altText,
      objectPath: academyMediaTable.objectPath,
      sortOrder: academyMediaTable.sortOrder,
      contentType: academyMediaTable.contentType,
    })
    .from(academyMediaTable)
    .where(and(eq(academyMediaTable.roomId, roomId), isNull(academyMediaTable.archivedAt)))
    .orderBy(academyMediaTable.sortOrder, academyMediaTable.createdAt, academyMediaTable.id);
  res.json(ListRoomPhotosResponse.parse(photos.map((photo) => ({
    ...photo,
    url: `/api/storage${photo.objectPath}`,
  }))));
});

router.get("/room-booking-settings", async (req, res): Promise<void> => {
  if (!(await requireRoomStaff(req, res))) return;
  const settings = await loadRoomBookingSettings();
  res.json(GetRoomBookingSettingsResponse.parse(settings));
});

router.put("/room-booking-settings", async (req, res): Promise<void> => {
  if (!(await requireRoomStaff(req, res))) return;
  const parsed = UpdateRoomBookingSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Verifique os preços, horários e datas de feriado." });
    return;
  }
  const settings = comSalasNovas(parsed.data as RoomBookingSettings);
  const validationError = validateSettings(settings);
  if (validationError) {
    res.status(400).json({ error: validationError });
    return;
  }

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('room-booking-settings'))`);
    await tx
      .insert(roomBookingSettingsTable)
      .values({ id: bookingSettingsId, settings })
      .onConflictDoUpdate({
        target: roomBookingSettingsTable.id,
        set: { settings },
      });
  });

  res.json(UpdateRoomBookingSettingsResponse.parse(settings));
});

router.get("/room-reservations", async (req, res): Promise<void> => {
  if (!(await requireRoomStaff(req, res))) return;

  const parsed = ListRoomReservationsQueryParams.safeParse(req.query);
  if (!parsed.success || !isValidBookingDate(parsed.data.date)) {
    res.status(400).json({ error: "Indique uma sala e uma data válidas." });
    return;
  }

  const reservations = await db
    .select({
      id: roomReservationsTable.id,
      roomId: roomReservationsTable.roomId,
      bookingDate: roomReservationsTable.bookingDate,
      startTime: roomReservationsTable.startTime,
      endTime: roomReservationsTable.endTime,
      durationMinutes: roomReservationsTable.durationMinutes,
      priceKz: roomReservationsTable.priceKz,
      status: roomReservationsTable.status,
      name: roomReservationsTable.name,
      company: roomReservationsTable.company,
      cancelledByName: roomReservationsTable.cancelledByName,
      cancelledAt: roomReservationsTable.cancelledAt,
    })
    .from(roomReservationsTable)
    .where(and(
      eq(roomReservationsTable.roomId, parsed.data.roomId),
      eq(roomReservationsTable.bookingDate, parsed.data.date),
    ))
    .orderBy(roomReservationsTable.startTime);

  res.json(ListRoomReservationsResponse.parse(
    filterRoomReservationsForStaff(reservations, parsed.data.roomId, parsed.data.date)
      .map(roomStaffReservationResponse),
  ));
});

router.patch("/room-reservations/:id/cancel", async (req, res): Promise<void> => {
  const staff = await requireRoomStaff(req, res);
  if (!staff) return;

  const parsed = CancelRoomReservationParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Identificador de reserva inválido." });
    return;
  }

  const [ligada] = await db
    .select({ deskcomm: roomReservationsTable.deskcommAppointmentId })
    .from(roomReservationsTable)
    .where(eq(roomReservationsTable.id, parsed.data.id));
  if (ligada?.deskcomm) {
    res.status(409).json({ error: "Esta reserva está na Agenda do DeskComm. Cancele-a lá, para a sala abrir nos dois lados." });
    return;
  }

  const [updated] = await db
    .update(roomReservationsTable)
    .set({
      status: "cancelled",
      cancelledByUserId: staff.userId,
      cancelledByName: staff.displayName,
      cancelledAt: new Date(),
    })
    .where(and(
      eq(roomReservationsTable.id, parsed.data.id),
      eq(roomReservationsTable.status, "confirmed"),
    ))
    .returning({
      id: roomReservationsTable.id,
      roomId: roomReservationsTable.roomId,
      bookingDate: roomReservationsTable.bookingDate,
      startTime: roomReservationsTable.startTime,
      endTime: roomReservationsTable.endTime,
      durationMinutes: roomReservationsTable.durationMinutes,
      priceKz: roomReservationsTable.priceKz,
      status: roomReservationsTable.status,
      name: roomReservationsTable.name,
      company: roomReservationsTable.company,
      cancelledByName: roomReservationsTable.cancelledByName,
      cancelledAt: roomReservationsTable.cancelledAt,
    });

  if (updated) {
    res.json(CancelRoomReservationResponse.parse(roomStaffReservationResponse(updated)));
    return;
  }

  const [existing] = await db
    .select({
      id: roomReservationsTable.id,
      roomId: roomReservationsTable.roomId,
      bookingDate: roomReservationsTable.bookingDate,
      startTime: roomReservationsTable.startTime,
      endTime: roomReservationsTable.endTime,
      durationMinutes: roomReservationsTable.durationMinutes,
      priceKz: roomReservationsTable.priceKz,
      status: roomReservationsTable.status,
      name: roomReservationsTable.name,
      company: roomReservationsTable.company,
      cancelledByName: roomReservationsTable.cancelledByName,
      cancelledAt: roomReservationsTable.cancelledAt,
    })
    .from(roomReservationsTable)
    .where(eq(roomReservationsTable.id, parsed.data.id));

  if (!existing) {
    res.status(404).json({ error: "A reserva não foi encontrada." });
    return;
  }

  res.json(CancelRoomReservationResponse.parse(roomStaffReservationResponse(existing)));
});

function responderErroDaAgenda(res: Response, error: unknown): void {
  if (error instanceof AgendaError) {
    const status = error.status === 429 ? 429 : error.status === 409 ? 409 : error.status >= 500 ? 503 : 400;
    res.status(status).json({ error: error.message });
    return;
  }
  throw error;
}

// Os horários vêm da Agenda do DeskComm — a mesma que a equipa e a Luana usam.
router.post("/room-availability", async (req, res): Promise<void> => {
  const parsed = CheckRoomAvailabilityBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados de disponibilidade inválidos." });
    return;
  }

  const input = parsed.data;
  if (!isTodayOrFuture(input.date)) {
    res.status(400).json({ error: "Escolha uma data de hoje em diante." });
    return;
  }
  const settings = await loadRoomBookingSettings();
  const escolhas = escolhasDoPedido(input.roomId, input.period, input.durationHours, input.date, settings.holidayDates);
  if (!escolhas.length) {
    res.status(400).json({ error: "A duração ou o período não corresponde às condições desta sala." });
    return;
  }

  try {
    const slots = await horariosLivres(escolhas, input.date, req.ip);
    res.json(CheckRoomAvailabilityResponse.parse({
      roomId: input.roomId,
      date: input.date,
      slots: slots.map(({ id, startTime, endTime, durationMinutes, priceKz, endsNextDay }) => ({
        id, startTime, endTime, durationMinutes, priceKz, endsNextDay, period: input.period,
      })),
    }));
  } catch (error) {
    responderErroDaAgenda(res, error);
  }
});

// O pedido é marcado na Agenda do DeskComm como PENDENTE: pela regra da Academia
// não segura a vaga — a sala fecha nos dois lados quando a equipa confirma (50%).
router.post("/room-reservations", async (req, res): Promise<void> => {
  const parsed = CreateRoomReservationBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Preencha corretamente os dados da reserva." });
    return;
  }

  const input = parsed.data;
  const name = input.name.trim();
  const nif = input.nif.trim();
  const phone = input.phone.trim();
  const email = input.email?.trim() || null;
  const company = input.company?.trim() || null;
  if (name.length < 2 || nif.length < 3 || phone.replace(/\D/g, "").length < 6 || company && company.length > 160) {
    res.status(400).json({ error: "Verifique o nome, o telefone, o NIF e a empresa." });
    return;
  }
  if (!isTodayOrFuture(input.date)) {
    res.status(400).json({ error: "Escolha uma data de hoje em diante." });
    return;
  }

  const settings = await loadRoomBookingSettings();
  const escolhas = escolhasDoPedido(input.roomId, input.period, input.durationHours, input.date, settings.holidayDates);
  const slot = lerSlotId(input.slotId);
  if (!escolhas.length || !slot) {
    res.status(400).json({ error: "O horário selecionado não corresponde a uma opção válida." });
    return;
  }

  try {
    const tipos = await tiposDaAgenda();
    const escolha = escolhas.find((item) => tipos.get(item.slug)?.id === slot.tipoId);
    if (!escolha || (escolha.duracaoMin !== null && escolha.duracaoMin !== slot.duracaoMin)) {
      res.status(400).json({ error: "O horário selecionado não corresponde a uma opção válida." });
      return;
    }
    // Refaz a consulta: o horário tem de continuar livre na agenda neste instante.
    const livres = await horariosLivres([escolha], input.date, req.ip);
    const livre = livres.find((item) => item.id === input.slotId);
    if (!livre) {
      res.status(409).json({ error: "Este horário acabou de ser ocupado. Escolha outra vaga." });
      return;
    }

    const room = getRoom(input.roomId);
    const observacoes = [
      `${room.name}, ${input.date} ${livre.startTime}–${livre.endTime}${livre.endsNextDay ? " (+1)" : ""}`,
      `Valor indicativo: ${new Intl.NumberFormat("pt-AO").format(livre.priceKz)} Kz`,
      company ? `Empresa: ${company}` : null,
      `NIF/BI: ${nif}`,
      email ? `E-mail: ${email}` : null,
      "Feito em academia.procenter.co.ao",
    ].filter(Boolean).join(" · ");

    const marcado = await marcarNaAgenda({
      tipoId: slot.tipoId,
      inicio: livre.inicio,
      duracaoMin: escolha.duracaoMin,
      nome: company ? `${name} (${company})` : name,
      telefone: phone,
      email: email ?? undefined,
      observacoes,
      clientIp: req.ip,
    });

    const [existing] = marcado.jaExistia
      ? await db.select({ id: roomReservationsTable.id }).from(roomReservationsTable)
        .where(eq(roomReservationsTable.deskcommAppointmentId, marcado.id))
      : [];
    const values = {
      roomId: input.roomId,
      bookingDate: input.date,
      startTime: livre.startTime,
      endTime: livre.endTime,
      durationMinutes: livre.durationMinutes,
      priceKz: livre.priceKz,
      name,
      company,
      nif,
      phone,
      email,
      period: input.period,
      endsNextDay: livre.endsNextDay,
      deskcommAppointmentId: marcado.id,
      status: marcado.status === "confirmed" ? "confirmed" : "pending",
    };
    const [saved] = existing
      ? await db.update(roomReservationsTable).set(values).where(eq(roomReservationsTable.id, existing.id)).returning()
      : await db.insert(roomReservationsTable).values({ ...values, agendaNotes: notasDaAgenda(observacoes) }).returning();
    // Sem ProxyPay, ou se a referência falhar, o pedido fica registado como antes e a equipa contacta.
    const reservation = await comReferenciaDoSinal(saved, livre.inicio, req.log);

    res.status(201).json(CreateRoomReservationResponse.parse({
      id: reservation.id,
      roomId: input.roomId,
      roomName: room.name,
      date: reservation.bookingDate,
      startTime: reservation.startTime.slice(0, 5),
      endTime: reservation.endTime.slice(0, 5),
      durationMinutes: reservation.durationMinutes,
      priceKz: reservation.priceKz,
      status: reservation.status,
      endsNextDay: reservation.endsNextDay,
      ...(reservation.paymentId ? { payment: pagamentoDaReserva(reservation) } : {}),
    }));
  } catch (error) {
    responderErroDaAgenda(res, error);
  }
});

// Estado público do pagamento (a página de reserva consulta até ficar pago).
router.get("/room-reservations/payment/:paymentId", async (req, res): Promise<void> => {
  const paymentId = String(req.params.paymentId);
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) {
    res.status(404).json({ error: "Pagamento não encontrado." });
    return;
  }
  const [reservation] = await db.select().from(roomReservationsTable).where(eq(roomReservationsTable.paymentId, paymentId)).limit(1);
  if (!reservation) {
    res.status(404).json({ error: "Pagamento não encontrado." });
    return;
  }
  res.json(GetRoomReservationPaymentResponse.parse(pagamentoDaReserva(reservation)));
});

// O DeskComm grava as observações do site como "Pedido pelo site: …" (mesmo trim e limite).
function notasDaAgenda(observacoes: string): string {
  return `Pedido pelo site: ${observacoes.trim().slice(0, 1000).trim()}`;
}

type Reserva = typeof roomReservationsTable.$inferSelect;

function pagamentoDaReserva(reservation: Reserva) {
  const vencida = reservation.paymentStatus === "pending" && reservation.paymentExpiresAt !== null
    && reservation.paymentExpiresAt.getTime() < Date.now();
  return {
    paymentId: reservation.paymentId!,
    entity: reservation.paymentEntity ?? PROXYPAY_ENTITY,
    reference: reservation.paymentReference ?? "",
    amountKz: reservation.paymentAmountKz ?? 0,
    totalKz: reservation.priceKz,
    status: (vencida ? "expired" : reservation.paymentStatus ?? "pending") as "pending" | "paid" | "review_required" | "expired",
    expiresAt: (reservation.paymentExpiresAt ?? new Date()).toISOString(),
    reservationStatus: (reservation.status === "confirmed" ? "confirmed"
      : reservation.status === "review_required" ? "review_required" : "pending") as "pending" | "confirmed" | "review_required",
  };
}

async function comReferenciaDoSinal(reservation: Reserva, inicio: string, log: { warn: (o: object, m: string) => void; error: (o: object, m: string) => void }): Promise<Reserva> {
  if (reservation.status === "confirmed") return reservation;
  const ativa = reservation.paymentStatus === "pending" && reservation.paymentReference
    && reservation.paymentExpiresAt && reservation.paymentExpiresAt.getTime() > Date.now() + 10 * 60_000;
  if (ativa || reservation.paymentStatus === "paid" || reservation.paymentStatus === "review_required") return reservation;
  if (!proxyPayConfigured()) return reservation;
  const expiresAt = validadeDaReferencia(inicio);
  if (!expiresAt) {
    log.warn({ reservationId: reservation.id }, "Room reservation too close to start for a payment reference");
    return reservation;
  }
  const amountKz = valorDoSinal(reservation.priceKz);
  const paymentId = reservation.paymentId ?? randomUUID();
  try {
    const reference = await createProxyPayReference(amountKz, {
      room_reservation_id: String(reservation.id),
      room_id: reservation.roomId,
    }, expiresAt);
    const [updated] = await db.update(roomReservationsTable).set({
      paymentId,
      paymentEntity: PROXYPAY_ENTITY,
      paymentReference: reference,
      paymentAmountKz: amountKz,
      paymentStatus: "pending",
      paymentExpiresAt: expiresAt,
    }).where(eq(roomReservationsTable.id, reservation.id)).returning();
    return updated ?? reservation;
  } catch (error) {
    log.error({
      reservationId: reservation.id,
      providerStatus: error instanceof ProxyPayRequestError ? error.status : undefined,
      notConfigured: error instanceof ProxyPayNotConfiguredError,
    }, "Room payment reference creation failed");
    return reservation;
  }
}

export default router;
