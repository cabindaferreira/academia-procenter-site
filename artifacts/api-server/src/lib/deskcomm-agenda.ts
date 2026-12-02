// Ligação à Agenda do DeskComm (organização Academia Procenter).
//
// A Agenda do DeskComm é a ÚNICA fonte da verdade das salas: horários abertos,
// regras por tipo (por hora, pacote 6h, pós-laboral, vigília, sessões da
// Ondjango) e reservas. O site não guarda disponibilidade própria — pergunta ao
// DeskComm e marca lá. Assim uma reserva fechada num lado fecha o outro.
//
// Regra da organização, que o site respeita: o pedido nasce PENDENTE e não segura
// a vaga; a sala só fecha quando a reserva é CONFIRMADA (pagamento de 50%).
import type { ReservationPeriod, RoomId } from "@workspace/api-zod";

const baseUrl = (process.env.DESKCOMM_AGENDA_URL ?? "http://deskcommcrm-app-1:3000").replace(/\/+$/, "");
const orgSlug = process.env.DESKCOMM_AGENDA_ORG ?? "academia-procenter";
const luandaOffset = "+01:00";
const tiposTtlMs = 5 * 60_000;

export class AgendaError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = "agenda_error") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Tipo = { id: string; slug: string; nome: string; duracaoMin: number };

let tiposCache: { at: number; porSlug: Map<string, Tipo> } | null = null;

async function chamar<T>(path: string, init: RequestInit & { clientIp?: string } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  // O DeskComm limita por IP; sem isto todos os visitantes do site partilhariam um balde.
  if (init.clientIp) headers.set("x-forwarded-for", init.clientIp);
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, { ...init, headers, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new AgendaError(503, "A agenda das salas está temporariamente indisponível. Tente novamente dentro de instantes.", "agenda_indisponivel");
  }
  const body = await res.json().catch(() => null) as { data?: T; error?: { code?: string; message?: string } } | null;
  if (!res.ok || !body || body.data === undefined) {
    const message = body?.error?.message || "A agenda das salas não respondeu como esperado.";
    throw new AgendaError(res.status >= 400 ? res.status : 502, message, body?.error?.code);
  }
  return body.data;
}

export async function tiposDaAgenda(): Promise<Map<string, Tipo>> {
  if (tiposCache && Date.now() - tiposCache.at < tiposTtlMs) return tiposCache.porSlug;
  const data = await chamar<{ tipos: Tipo[] }>(`/api/v1/public/agenda/tipos?org=${encodeURIComponent(orgSlug)}`);
  const porSlug = new Map(data.tipos.map((tipo) => [tipo.slug, tipo]));
  tiposCache = { at: Date.now(), porSlug };
  return porSlug;
}

// ---------------------------------------------------------------------------
// Tabela de preços (a mesma que a Luana usa no DeskComm). A agenda não guarda
// preços; o valor mostrado no site é indicativo e confirmado pela equipa.
// ---------------------------------------------------------------------------

// `horaDiaUtil: null` = de segunda a sexta (sem feriado) a sala não se aluga à hora
// abaixo do pacote (Kardia: a tabela só tem o pacote a partir de 5 horas nesses dias).
type PrecoSala = {
  hora: number;
  horaDiaUtil?: number | null;
  pacote: { aPartirDe: number; hora: number } | null;
  posLaboral: { semana: number; fimDeSemana: number };
  vigilia: number;
};

export const precosPorHora: Record<Exclude<RoomId, "sala-ondjango">, PrecoSala> = {
  "sala-kilamba": { hora: 7_000, pacote: { aPartirDe: 6, hora: 4_500 }, posLaboral: { semana: 10_500, fimDeSemana: 10_500 }, vigilia: 52_500 },
  "sala-kudi": { hora: 5_000, pacote: { aPartirDe: 6, hora: 3_500 }, posLaboral: { semana: 7_500, fimDeSemana: 7_500 }, vigilia: 37_500 },
  "sala-soba": { hora: 5_000, pacote: null, posLaboral: { semana: 7_500, fimDeSemana: 7_500 }, vigilia: 37_500 },
  "sala-kardia": { hora: 10_000, horaDiaUtil: null, pacote: { aPartirDe: 5, hora: 7_500 }, posLaboral: { semana: 15_000, fimDeSemana: 30_000 }, vigilia: 37_500 },
};

export const precosOndjango = { sessaoSemana: 35_000, sessaoFimDeSemana: 60_000, posLaboral: 35_000, vigilia: 60_000 };

export const maxHorasPorHora = 10;

function kz(value: number): string {
  return new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 0 }).format(value);
}

// Texto de tarifas de cada sala no site.
export function tarifasDaSala(roomId: RoomId): string[] {
  if (roomId === "sala-ondjango") {
    const p = precosOndjango;
    return [
      `Manhã (07h00–12h00) ou tarde (12h30–17h00): ${kz(p.sessaoSemana)} Kz por sessão de segunda a sexta; ${kz(p.sessaoFimDeSemana)} Kz aos fins de semana e feriados.`,
      `Pós-laboral (17h30–20h00), todos os dias: ${kz(p.posLaboral)} Kz.`,
      `Vigília (21h30–05h00), todos os dias: ${kz(p.vigilia)} Kz.`,
    ];
  }
  const p = precosPorHora[roomId];
  const posLaboral = p.posLaboral.semana === p.posLaboral.fimDeSemana
    ? `Pós-laboral (17h00–20h00), todos os dias: ${kz(p.posLaboral.semana)} Kz (3 horas).`
    : `Pós-laboral (17h00–20h00): ${kz(p.posLaboral.semana)} Kz de segunda a sexta; ${kz(p.posLaboral.fimDeSemana)} Kz aos fins de semana e feriados (3 horas).`;
  return [
    p.horaDiaUtil === null
      ? `Por hora (07h00–17h00), fins de semana e feriados: ${kz(p.hora)} Kz/h.`
      : `Por hora (07h00–17h00), todos os dias: ${kz(p.hora)} Kz/h.`,
    ...(p.pacote !== null ? [`${p.pacote.aPartirDe} horas ou mais, de segunda a sexta (exceto feriados): ${kz(p.pacote.hora)} Kz/h.`] : []),
    posLaboral,
    `Vigília (21h30–05h00), todos os dias: ${kz(p.vigilia)} Kz.`,
  ];
}

// ---------------------------------------------------------------------------
// Do pedido do site (sala + período + duração + data) ao tipo do DeskComm.
// ---------------------------------------------------------------------------

export type Escolha = { slug: string; duracaoMin: number | null; precoKz: number };

function diaUtil(date: string, feriados: string[]): boolean {
  const dia = new Date(`${date}T12:00:00Z`).getUTCDay();
  return dia !== 0 && dia !== 6 && !feriados.includes(date);
}

export function escolhasDoPedido(
  roomId: RoomId,
  period: ReservationPeriod,
  durationHours: number | undefined,
  date: string,
  feriados: string[],
): Escolha[] {
  const sufixo = roomId.replace(/^sala-/, "");
  if (roomId === "sala-ondjango") {
    const p = precosOndjango;
    if (period === "session") {
      const preco = diaUtil(date, feriados) ? p.sessaoSemana : p.sessaoFimDeSemana;
      return [
        { slug: "sala-ondjango-manha", duracaoMin: null, precoKz: preco },
        { slug: "sala-ondjango-tarde", duracaoMin: null, precoKz: preco },
      ];
    }
    if (period === "after_hours") return [{ slug: "sala-ondjango-pos-laboral", duracaoMin: null, precoKz: p.posLaboral }];
    if (period === "vigil") return [{ slug: "sala-ondjango-vigilia", duracaoMin: null, precoKz: p.vigilia }];
    return [];
  }

  const p = precosPorHora[roomId];
  const util = diaUtil(date, feriados);
  if (period === "after_hours") {
    return [{ slug: `sala-${sufixo}-pos-laboral`, duracaoMin: null, precoKz: util ? p.posLaboral.semana : p.posLaboral.fimDeSemana }];
  }
  if (period === "vigil") return [{ slug: `sala-${sufixo}-vigilia`, duracaoMin: null, precoKz: p.vigilia }];
  if (period !== "standard") return [];
  if (!Number.isInteger(durationHours) || !durationHours || durationHours < 1 || durationHours > maxHorasPorHora) return [];

  // Seg–sex sem feriado, a partir do mínimo do pacote: o pacote (onde a sala o tem).
  if (util && p.pacote !== null && durationHours >= p.pacote.aPartirDe) {
    return [{ slug: `sala-${sufixo}-${p.pacote.aPartirDe}-horas`, duracaoMin: durationHours * 60, precoKz: p.pacote.hora * durationHours }];
  }
  if (util && p.horaDiaUtil === null) return [];
  return [{ slug: `sala-${sufixo}-hora`, duracaoMin: durationHours * 60, precoKz: p.hora * durationHours }];
}

export function periodosDaSala(roomId: RoomId): ReservationPeriod[] {
  return roomId === "sala-ondjango" ? ["session", "after_hours", "vigil"] : ["standard", "after_hours", "vigil"];
}

// ---------------------------------------------------------------------------
// Horários e marcação.
// ---------------------------------------------------------------------------

export type SlotDaAgenda = {
  id: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  priceKz: number;
  endsNextDay: boolean;
  slug: string;
  inicio: string;
};

function proximoDia(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function horaLuanda(iso: string): { date: string; time: string } {
  const d = new Date(new Date(iso).getTime() + 60 * 60_000);
  return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) };
}

// O id leva tipo, início e duração: a marcação refaz a conta a partir dele.
export function slotId(tipoId: string, inicio: string, duracaoMin: number): string {
  return `${tipoId}~${inicio}~${duracaoMin}`;
}

export function lerSlotId(id: string): { tipoId: string; inicio: string; duracaoMin: number } | null {
  const [tipoId, inicio, duracao] = id.split("~");
  const duracaoMin = Number(duracao);
  if (!tipoId || !inicio || !Number.isInteger(duracaoMin) || duracaoMin <= 0 || Number.isNaN(Date.parse(inicio))) return null;
  return { tipoId, inicio, duracaoMin };
}

export async function horariosLivres(
  escolhas: Escolha[],
  date: string,
  clientIp?: string,
): Promise<SlotDaAgenda[]> {
  const tipos = await tiposDaAgenda();
  const de = `${date}T00:00:00${luandaOffset}`;
  const ate = `${proximoDia(date)}T00:00:00${luandaOffset}`;
  const listas = await Promise.all(escolhas.map(async (escolha) => {
    const tipo = tipos.get(escolha.slug);
    if (!tipo) return [];
    const params = new URLSearchParams({ org: orgSlug, event_type_id: tipo.id, de, ate });
    if (escolha.duracaoMin !== null) params.set("duracao_min", String(escolha.duracaoMin));
    const data = await chamar<{ slots: Array<{ inicio: string; fim: string }> }>(
      `/api/v1/public/agenda/horarios-livres?${params}`,
      { clientIp },
    );
    // Agenda antiga ignora `duracao_min` e devolve a duração base: oferecer isso
    // venderia 1h a quem pediu 3h. Melhor recusar com mensagem clara.
    if (escolha.duracaoMin !== null && data.slots.some((slot) => Date.parse(slot.fim) - Date.parse(slot.inicio) !== escolha.duracaoMin! * 60_000)) {
      throw new AgendaError(503, "A reserva por horas está temporariamente indisponível no site. Contacte a Academia pelo WhatsApp.", "agenda_sem_duracao");
    }
    return data.slots.map((slot): SlotDaAgenda => {
      const inicio = horaLuanda(slot.inicio);
      const fim = horaLuanda(slot.fim);
      const duracaoMin = Math.round((Date.parse(slot.fim) - Date.parse(slot.inicio)) / 60_000);
      return {
        id: slotId(tipo.id, slot.inicio, duracaoMin),
        startTime: inicio.time,
        endTime: fim.time,
        durationMinutes: duracaoMin,
        priceKz: escolha.precoKz,
        endsNextDay: fim.date !== date,
        slug: escolha.slug,
        inicio: slot.inicio,
      };
    }).filter((slot) => horaLuanda(slot.inicio).date === date);
  }));
  return listas.flat().sort((a, b) => a.inicio.localeCompare(b.inicio));
}

export type PedidoDeReserva = {
  tipoId: string;
  inicio: string;
  duracaoMin: number | null;
  nome: string;
  telefone: string;
  email?: string;
  observacoes: string;
  clientIp?: string;
};

export async function marcarNaAgenda(pedido: PedidoDeReserva): Promise<{ id: string; status: string; jaExistia: boolean }> {
  const data = await chamar<{ id: string; status: string; ja_existia?: boolean }>("/api/v1/public/agenda/agendamentos", {
    method: "POST",
    clientIp: pedido.clientIp,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      org: orgSlug,
      event_type_id: pedido.tipoId,
      starts_at: pedido.inicio,
      nome: pedido.nome,
      telefone: pedido.telefone,
      ...(pedido.email ? { email: pedido.email } : {}),
      ...(pedido.duracaoMin !== null ? { duracao_min: pedido.duracaoMin } : {}),
      observacoes: pedido.observacoes,
    }),
  });
  return { id: data.id, status: data.status, jaExistia: data.ja_existia === true };
}

// ---------------------------------------------------------------------------
// Confirmação da reserva paga (sinal de 50% por Referência Multicaixa).
// ---------------------------------------------------------------------------
//
// A API pública não confirma (não tem autenticação). A confirmação passa pelo MCP do
// DeskComm com o token da Academia (DESKCOMM_MCP_TOKEN), pela mesma ferramenta que a
// Luana usa ao receber um comprovativo: `crm_confirm_appointment`. A Agenda recusa se
// outra reserva CONFIRMADA já ocupa a sala nesse horário (pendente não segura vaga).

const mcpUrl = (process.env.DESKCOMM_MCP_URL ?? `${baseUrl}/api/mcp`).replace(/\/+$/, "");

export type ResultadoDaConfirmacao =
  | { ok: true }
  | { ok: false; definitivo: boolean; mensagem: string };

export function agendaConfirmaPagamentos(): boolean {
  return Boolean(process.env.DESKCOMM_MCP_TOKEN);
}

export async function confirmarNaAgenda(appointmentId: string, notas: string): Promise<ResultadoDaConfirmacao> {
  const token = process.env.DESKCOMM_MCP_TOKEN;
  if (!token) return { ok: false, definitivo: false, mensagem: "DESKCOMM_MCP_TOKEN não configurado" };
  let texto: string;
  let status: number;
  try {
    const res = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: { name: "crm_confirm_appointment", arguments: { appointment_id: appointmentId, notes: notas } },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    status = res.status;
    texto = await res.text();
  } catch {
    return { ok: false, definitivo: false, mensagem: "a Agenda não respondeu" };
  }
  // O transporte responde JSON puro ou SSE; a linha `data:` existe nos dois.
  const linha = texto.split("\n").find((l) => l.startsWith("data:"));
  let json: { error?: { message?: string }; result?: { content?: Array<{ text?: string }>; isError?: boolean } };
  try {
    json = JSON.parse(linha ? linha.slice(5).trim() : texto);
  } catch {
    return { ok: false, definitivo: false, mensagem: `resposta inválida da Agenda (HTTP ${status})` };
  }
  if (json.error) return { ok: false, definitivo: false, mensagem: json.error.message ?? `erro do MCP (HTTP ${status})` };
  let saida: { confirmado?: boolean; motivo?: string; mensagem?: string } = {};
  try {
    saida = JSON.parse(json.result?.content?.[0]?.text ?? "{}");
  } catch {
    // Texto livre: trata como erro transitório.
  }
  if (saida.confirmado === true) return { ok: true };
  if (saida.confirmado === false) {
    return { ok: false, definitivo: true, mensagem: `${saida.motivo ?? "recusado"}: ${saida.mensagem ?? ""}`.trim() };
  }
  return { ok: false, definitivo: false, mensagem: json.result?.content?.[0]?.text?.slice(0, 300) ?? "resposta sem conteúdo" };
}
