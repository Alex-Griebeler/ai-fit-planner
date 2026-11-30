import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { groupLoads, parQStateLabel, programErrorMessage, sessionBlockedMessage } from "../../src/lib/program.ts";

Deno.test("painel: mostra todas as cargas, em ordem, sem misturar dias ou exercícios iguais", () => {
  const e = (workout_day: string, exercise_name: string, load_value: string, load_date: string) =>
    ({ workout_day, exercise_name, load_value, load_date });
  const groups = groupLoads([
    e("Segunda", "Supino", "20", "2026-12-01"), e("Segunda", "Supino", "22", "2026-12-08"),
    e("Segunda", "Supino", "20", "2026-12-08"), e("Quinta", "Supino", "18", "2026-12-04"),
  ]);
  assertEquals(groups.map((g) => [g.day, g.exercise, g.entries.map((x) => x.load_value)]), [
    ["Segunda", "Supino", ["20", "22", "20"]], ["Quinta", "Supino", ["18"]],
  ]);
});

Deno.test("painel: triagem desconhecida nunca aparece como em dia", () => {
  assertEquals(parQStateLabel("missing"), "falta responder");
  assertEquals(parQStateLabel("blocked"), "aguarda liberação médica");
  assertEquals(parQStateLabel("ok"), "em dia");
  assertEquals(parQStateLabel(null), "não foi possível conferir");
  assertEquals(parQStateLabel("OUTRO"), "não foi possível conferir");
});

Deno.test("aluna: código vira frase; recusa do treino tem motivo; erro técnico não vira recusa", () => {
  assertEquals(programErrorMessage({ message: "TRIAGEM_BLOQUEADA" }), "O treino aguarda a liberação médica.");
  for (const m of ["As semanas 5 a 8 abrem depois do ajuste do treinador", "O prazo deste treino terminou",
    "Seu acesso a este treino terminou"]) assertEquals(sessionBlockedMessage(m), m);
  assertEquals(sessionBlockedMessage("TERMO_PENDENTE"), "Falta aceitar o termo.");
  assertEquals(sessionBlockedMessage("duplicate key"), null);
});
