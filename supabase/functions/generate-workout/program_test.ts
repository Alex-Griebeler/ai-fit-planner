import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { PROGRAM_MESSAGES, programInputRecord, programMessage } from "./program.ts";

const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("cada trava tem uma mensagem própria e a desconhecida tem saída", () => {
  for (const code of ["COMPRA_NAO_LIBERADA", "COMPRA_CANCELADA", "ACESSO_ENCERRADO", "TERMO_PENDENTE",
    "TRIAGEM_PENDENTE", "TRIAGEM_BLOQUEADA", "TREINO_JA_ENTREGUE", "LIMITE_RASCUNHOS"]) {
    assert(PROGRAM_MESSAGES[code], code);
    assertEquals(programMessage(code), PROGRAM_MESSAGES[code]);
  }
  assert(programMessage("OUTRA").length > 10);
  assert(programMessage(null).length > 10);
});

Deno.test("o registro das respostas não leva o nome", () => {
  const out = programInputRecord({ name: "Fulana", age: 40, goal: "hypertrophy" });
  assertEquals(out, { age: 40, goal: "hypertrophy" });
});

Deno.test("o texto enviado à IA não usa o nome da aluna", () => {
  assert(!/sanitizeName\(userData\.name\)/.test(source));
  assert(!/\$\{[^}]*userData\.(name|email)\b/.test(source));
});

Deno.test("a conferência da compra vem antes da IA e falha fechada", () => {
  const check = source.indexOf('rpc("program_generation_check"');
  const ai = source.indexOf("await callAlexModel(");
  const rate = source.indexOf("rpc('check_rate_limit'");
  assert(check > 0 && check < rate, "conferir antes do limite de uso");
  assert(ai < 0 || check < ai || source.indexOf("Calling Lovable AI for user") > check);
  assert(/programCheckError \|\| !programCheck/.test(source));
});

Deno.test("quem comprou não recebe o rascunho na resposta", () => {
  const save = source.indexOf('rpc("save_program_draft"');
  const reply = source.indexOf("plan: workoutPlan,\n        validationErrors");
  assert(save > 0 && save < reply);
  assert(source.slice(save, reply).includes("savedPlan"));
});
