// Regras puras do sinal de reserva de sala (sem dependências, para os testes as importarem).

function kz(value: number): string {
  return new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 0 }).format(value);
}

// Sinal = 50% do valor (regra da Academia), arredondado para cima ao kwanza.
export function valorDoSinal(totalKz: number): number {
  return Math.ceil(totalKz / 2);
}

// Sinal = 50% do valor (regra da Academia). A referência vale até 72 h, mas nunca para lá
// de 30 min antes do início — depois disso a sala já não pode ser paga pelo site.
export function validadeDaReferencia(inicio: string, agora = Date.now()): Date | null {
  const limite = Math.min(agora + 72 * 3600_000, Date.parse(inicio) - 30 * 60_000);
  return limite - agora >= 30 * 60_000 ? new Date(limite) : null;
}

// Notas = as que a Agenda gravou + o pagamento no formato que a exportação e a gestão leem
// ("Pago: X Kz; A pagar: Y Kz").
export function notasDaReservaPaga(
  reserva: { agendaNotes: string | null; paidAmountKz: number | null; priceKz: number; paymentReference: string | null; paymentTransactionId: string | null },
  quando: string,
): string {
  const pago = reserva.paidAmountKz ?? 0;
  const falta = Math.max(0, reserva.priceKz - pago);
  return [
    reserva.agendaNotes?.trim(),
    `Pago: ${kz(pago)} Kz; A pagar: ${kz(falta)} Kz`,
    `Sinal de 50% pago por Referência Multicaixa ${reserva.paymentReference} (ProxyPay, transação ${reserva.paymentTransactionId}) em ${quando} — confirmada automaticamente pelo site.`,
  ].filter(Boolean).join("; ");
}
