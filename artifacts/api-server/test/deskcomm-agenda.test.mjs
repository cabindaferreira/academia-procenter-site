import assert from "node:assert/strict";
import test from "node:test";
import { escolhasDoPedido, lerSlotId, slotId } from "../src/lib/deskcomm-agenda.ts";

const feriados = ["2026-11-11"];

test("Ondjango: sessão pede manhã e tarde; preço de fim de semana ao sábado e feriado", () => {
  const semana = escolhasDoPedido("sala-ondjango", "session", undefined, "2026-10-20", feriados);
  assert.deepEqual(semana.map((e) => e.slug), ["sala-ondjango-manha", "sala-ondjango-tarde"]);
  assert.equal(semana[0].precoKz, 35_000);
  assert.equal(escolhasDoPedido("sala-ondjango", "session", undefined, "2026-10-24", feriados)[0].precoKz, 60_000);
  assert.equal(escolhasDoPedido("sala-ondjango", "session", undefined, "2026-11-11", feriados)[0].precoKz, 60_000);
  assert.deepEqual(escolhasDoPedido("sala-ondjango", "vigil", undefined, "2026-10-20", feriados), [{ slug: "sala-ondjango-vigilia", duracaoMin: null, precoKz: 60_000 }]);
  assert.deepEqual(escolhasDoPedido("sala-ondjango", "standard", 3, "2026-10-20", feriados), []);
});

test("Kilamba/Kudi: 6h+ em dia útil usa o pacote; fim de semana e feriado usam a hora", () => {
  assert.deepEqual(escolhasDoPedido("sala-kilamba", "standard", 7, "2026-10-20", feriados), [{ slug: "sala-kilamba-6-horas", duracaoMin: 420, precoKz: 31_500 }]);
  assert.deepEqual(escolhasDoPedido("sala-kilamba", "standard", 7, "2026-10-24", feriados), [{ slug: "sala-kilamba-hora", duracaoMin: 420, precoKz: 49_000 }]);
  assert.deepEqual(escolhasDoPedido("sala-kudi", "standard", 6, "2026-11-11", feriados), [{ slug: "sala-kudi-hora", duracaoMin: 360, precoKz: 30_000 }]);
  assert.deepEqual(escolhasDoPedido("sala-kudi", "standard", 2, "2026-10-20", feriados), [{ slug: "sala-kudi-hora", duracaoMin: 120, precoKz: 10_000 }]);
});

test("Soba não tem pacote de 6 horas", () => {
  assert.deepEqual(escolhasDoPedido("sala-soba", "standard", 8, "2026-10-20", feriados), [{ slug: "sala-soba-hora", duracaoMin: 480, precoKz: 40_000 }]);
});

test("pós-laboral e vigília das salas por hora", () => {
  assert.deepEqual(escolhasDoPedido("sala-kilamba", "after_hours", undefined, "2026-10-20", feriados), [{ slug: "sala-kilamba-pos-laboral", duracaoMin: null, precoKz: 10_500 }]);
  assert.deepEqual(escolhasDoPedido("sala-kudi", "vigil", undefined, "2026-10-20", feriados), [{ slug: "sala-kudi-vigilia", duracaoMin: null, precoKz: 37_500 }]);
});

test("durações fora de 1–10 horas são recusadas", () => {
  assert.deepEqual(escolhasDoPedido("sala-kudi", "standard", 0, "2026-10-20", feriados), []);
  assert.deepEqual(escolhasDoPedido("sala-kudi", "standard", 11, "2026-10-20", feriados), []);
});

test("o id do horário guarda tipo, início e duração", () => {
  const id = slotId("2b5059cd-110f-451e-a954-a735b77392a6", "2026-10-20T08:00:00.000Z", 420);
  assert.deepEqual(lerSlotId(id), { tipoId: "2b5059cd-110f-451e-a954-a735b77392a6", inicio: "2026-10-20T08:00:00.000Z", duracaoMin: 420 });
  assert.equal(lerSlotId("lixo"), null);
});

test("Kardia: pacote a partir de 5h em dia útil; à hora só fim de semana e feriado", () => {
  assert.deepEqual(escolhasDoPedido("sala-kardia", "standard", 5, "2026-10-20", feriados), [{ slug: "sala-kardia-5-horas", duracaoMin: 300, precoKz: 37_500 }]);
  assert.deepEqual(escolhasDoPedido("sala-kardia", "standard", 4, "2026-10-20", feriados), []);
  assert.deepEqual(escolhasDoPedido("sala-kardia", "standard", 2, "2026-10-24", feriados), [{ slug: "sala-kardia-hora", duracaoMin: 120, precoKz: 20_000 }]);
  assert.deepEqual(escolhasDoPedido("sala-kardia", "standard", 6, "2026-11-11", feriados), [{ slug: "sala-kardia-hora", duracaoMin: 360, precoKz: 60_000 }]);
});

test("Kardia: pós-laboral muda de preço ao fim de semana; vigília 37.500", () => {
  assert.deepEqual(escolhasDoPedido("sala-kardia", "after_hours", undefined, "2026-10-20", feriados), [{ slug: "sala-kardia-pos-laboral", duracaoMin: null, precoKz: 15_000 }]);
  assert.deepEqual(escolhasDoPedido("sala-kardia", "after_hours", undefined, "2026-10-25", feriados), [{ slug: "sala-kardia-pos-laboral", duracaoMin: null, precoKz: 30_000 }]);
  assert.deepEqual(escolhasDoPedido("sala-kardia", "vigil", undefined, "2026-10-20", feriados), [{ slug: "sala-kardia-vigilia", duracaoMin: null, precoKz: 37_500 }]);
});
