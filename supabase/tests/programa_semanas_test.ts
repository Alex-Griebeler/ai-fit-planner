// Uso: deno test --no-lock supabase/tests/programa_semanas_test.ts
import { assertEquals, assert } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { getProgramWeek, getWeekInstruction, getWeekPhase, getWeekReserve, hasEightWeeks, programWeekStart } from "../../src/lib/programWeek.ts";

const weeks = (from: number, to: number) => Object.fromEntries(
  Array.from({ length: to - from + 1 }, (_, i) => [`week${from + i}`, `Ciclo ${from + i < 5 ? 1 : 2}, semana ${from + i} (fase ${from + i}): texto ${from + i}`]));
const day = (n: number) => new Date(2026, 11, 1 + n, 10);
const start = day(0).toISOString();

Deno.test("plano antigo: 8 semanas, como antes", () => {
  assertEquals(getProgramWeek(null), { started: false, week: 1, finished: false });
  assertEquals(getProgramWeek(start, day(28)), { started: true, week: 5, finished: false });
  assertEquals(getProgramWeek(start, day(56)), { started: true, week: 8, finished: true });
  assert(hasEightWeeks(weeks(1, 8)));
  assertEquals(getWeekInstruction(weeks(1, 4), 1), null);
  assertEquals(getWeekReserve(weeks(1, 4), 1, {}), null);
});

Deno.test("semanas 1 a 4: conta até a 4 e não promete as 8", () => {
  assertEquals(getProgramWeek(null, day(0), 1), { started: false, week: 1, finished: false });
  assertEquals(getProgramWeek(start, day(21), 1), { started: true, week: 4, finished: false });
  assertEquals(getProgramWeek(start, day(28), 1), { started: true, week: 4, finished: true });
  assertEquals(getWeekInstruction(weeks(1, 4), 4, 1), "Texto 4");
  assertEquals(getWeekPhase(weeks(1, 4), 2, 1), "fase 2");
  assertEquals(getWeekReserve(weeks(1, 4), 2, {}, 1), "2 RR");
});

Deno.test("semanas 5 a 8: começa na 5 e termina na 8", () => {
  assertEquals(getProgramWeek(null, day(0), 2), { started: false, week: 5, finished: false });
  assertEquals(getProgramWeek(start, day(0), 2), { started: true, week: 5, finished: false });
  assertEquals(getProgramWeek(start, day(27), 2), { started: true, week: 8, finished: false });
  assertEquals(getProgramWeek(start, day(28), 2), { started: true, week: 8, finished: true });
  assertEquals(getWeekInstruction(weeks(1, 8), 5, 2), "Texto 5");
  assertEquals(getWeekInstruction(weeks(1, 4), 5, 2), null);
});

Deno.test("treino vendido: as semanas contam da entrega, não do primeiro treino", () => {
  const delivered = day(0).toISOString();
  const lateFirst = day(10).toISOString();
  assertEquals(programWeekStart({ block: 1, block_started_at: delivered }, lateFirst), delivered);
  assertEquals(programWeekStart({ block: 1, block_started_at: delivered }, null), delivered);
  assertEquals(programWeekStart({ block: 2, block_started_at: day(28).toISOString() }, null), day(28).toISOString());
  assertEquals(programWeekStart(null, lateFirst), lateFirst); // plano antigo: do primeiro treino, como antes
  assertEquals(getProgramWeek(programWeekStart({ block: 1, block_started_at: delivered }, lateFirst), day(12), 1),
    { started: true, week: 2, finished: false });
});

Deno.test("treino vendido conta os dias no horário de Brasília, como o servidor, qualquer que seja o fuso do celular", () => {
  const delivered = "2026-11-30T00:30:00Z"; // 29/11, 21h30 em Brasília
  assertEquals(getProgramWeek(delivered, new Date("2026-12-27T02:59:00Z"), 1), { started: true, week: 4, finished: false }); // 26/12, 23h59
  assertEquals(getProgramWeek(delivered, new Date("2026-12-27T03:30:00Z"), 1), { started: true, week: 4, finished: true }); // 27/12, 0h30: 28º dia
  assertEquals(getProgramWeek(delivered, new Date("2026-12-06T03:00:00Z"), 1).week, 2); // 6/12, 0h: começa a semana 2
});
