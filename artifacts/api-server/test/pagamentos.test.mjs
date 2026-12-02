import assert from "node:assert/strict";
import test from "node:test";

import { notasDaReservaPaga, validadeDaReferencia, valorDoSinal } from "../src/lib/sinal-de-sala.ts";

test("notas da reserva paga: mantém as do site e acrescenta Pago/A pagar que a exportação lê", () => {
  const notas = notasDaReservaPaga({
    agendaNotes: "Pedido pelo site: Sala Kardia, 2026-10-27 07:00–12:00 · NIF/BI: 123",
    paidAmountKz: 18_750, priceKz: 37_500, paymentReference: "568080152", paymentTransactionId: "991",
  }, "27/10/2026, 10:00");
  assert.match(notas, /^Pedido pelo site: Sala Kardia/);
  assert.match(notas, /Pago: 18[\s .]750 Kz; A pagar: 18[\s .]750 Kz/);
  assert.match(notas, /Referência Multicaixa 568080152 \(ProxyPay, transação 991\)/);
});

test("validade da referência: até 72 h, nunca depois de 30 min antes do início", () => {
  const agora = Date.parse("2026-10-25T10:00:00Z");
  assert.equal(validadeDaReferencia("2026-11-30T08:00:00Z", agora).toISOString(), "2026-10-28T10:00:00.000Z");
  assert.equal(validadeDaReferencia("2026-10-26T08:00:00Z", agora).toISOString(), "2026-10-26T07:30:00.000Z");
  assert.equal(validadeDaReferencia("2026-10-25T10:50:00Z", agora), null);
});

test("sinal de 50% arredonda para cima", () => {
  assert.equal(valorDoSinal(37_500), 18_750);
  assert.equal(valorDoSinal(7_501), 3_751);
});
