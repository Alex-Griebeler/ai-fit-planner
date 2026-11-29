import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import {
  repairAlexPlan,
  applyAlexGoalRule,
  buildAlexProgressionPlan,
  checkAlexRules,
  coreMinimumFor,
  countVolumeWithCredits,
  minReserve,
} from "./alex_rules.ts";

const ex = (name: string, muscleGroup: string, sets: number, reps = "8-12") => ({ name, muscleGroup, sets, reps });

Deno.test("2 dias de hipertrofia vira força em 2 dias", () => {
  const r = applyAlexGoalRule("hypertrophy", 2);
  assertEquals(r.effectiveGoal, "health");
  assert(r.notice);
  assertEquals(applyAlexGoalRule("hypertrophy", 3).effectiveGoal, "hypertrophy");
});

Deno.test("créditos da tabela A9", () => {
  const v = countVolumeWithCredits({
    workouts: [{
      exercises: [
        ex("Remada Curvada com Halteres", "Costas", 3),
        ex("Puxada Frontal", "Costas", 3),
        ex("Supino Reto com Halteres", "Peito", 3),
        ex("Agachamento Búlgaro", "Quadríceps", 3),
        ex("Agachamento Livre", "Quadríceps", 3),
        ex("Stiff com Halteres", "Posterior de coxa", 3),
      ],
    }],
  });
  assertEquals(v.direct.back, 6);
  assertEquals(v.credited.biceps, 6);
  assertEquals(v.credited.scapular_belt, 3);
  assertEquals(v.rowSets, 3);
  assertEquals(v.credited.triceps, 3);
  assertEquals(v.credited.shoulders, 3);
  assertEquals(v.credited.glutes, 6); // búlgaro + stiff; agachamento bilateral não dá crédito
  assertEquals(v.direct.glutes, 0);
});

const ctxBase = {
  goal: "hypertrophy",
  experienceLevel: "intermediate",
  maxSetsPerSession: 20,
  chestIsPriority: false,
  trainingDaysCount: 3,
};

function okPlan() {
  const w = [
    ex("Supino Reto com Halteres", "Peito", 4), ex("Remada Curvada", "Costas", 4), ex("Agachamento Búlgaro", "Quadríceps", 4),
    ex("Stiff", "Posterior de coxa", 4), ex("Prancha", "Core", 4, "30-45s"),
  ];
  // 3 dias × 20 séries
  return { workouts: [1, 2, 3].map((i) => ({ name: `T${i}`, exercises: [...w] })) };
}

Deno.test("plano que cumpre os mínimos só falha na panturrilha e na proporção", () => {
  const plan = okPlan();
  const names = new Set(plan.workouts[0].exercises.map((e) => e.name.toLowerCase()));
  const r = checkAlexRules(plan, { ...ctxBase, catalogNames: names });
  // costas 12 = 1.0 × peito 12 → barra; panturrilha 0 → barra
  assert(r.blocking.some((b) => b.startsWith("Costas")));
  assert(r.blocking.some((b) => b.startsWith("calves")));
  assertEquals(r.blocking.length, 2, r.blocking.join("\n"));
});

Deno.test("fora do catálogo, séries por sessão e repetição acima de 15 barram", () => {
  const plan = { workouts: [{ name: "A", exercises: [ex("Inventado", "Peito", 22, "15-20")] }] };
  const r = checkAlexRules(plan, { ...ctxBase, catalogNames: new Set() });
  assert(r.blocking.some((b) => b.includes("fora do catálogo")));
  assert(r.blocking.some((b) => b.includes("22 séries")));
  assert(r.blocking.some((b) => b.includes("acima de 15")));
});

Deno.test("30 min × 3 dias: mínimos viram aviso, não trava", () => {
  const plan = { workouts: [{ name: "A", exercises: [ex("Supino", "Peito", 3), ex("Remada", "Costas", 4)] }] };
  const r = checkAlexRules(plan, { ...ctxBase, maxSetsPerSession: 14, catalogNames: new Set(["supino", "remada"]) });
  assertEquals(r.blocking.length, 0, r.blocking.join("\n"));
  assert(r.notes.some((n) => n.includes("o treinador revisa")));
});

Deno.test("progressão tem 8 semanas e nenhum deload", () => {
  for (const lvl of ["beginner", "intermediate"]) {
    const p = buildAlexProgressionPlan(lvl);
    assertEquals(Object.keys(p).length, 8);
    assert(!JSON.stringify(p).toLowerCase().includes("deload"));
  }
});

Deno.test("nomes de grupo do catálogo real", () => {
  const v = countVolumeWithCredits({ workouts: [{ exercises: [
    ex("Mesa flexora", "Posteriores de Coxa", 3), ex("Puxada pegada aberta/Máquina/Cabos", "Grande Dorsal", 3),
    ex("Panturrilha", "Gastrocnêmios", 3), ex("Remada peg. aberta/Bco Alto/Barra", "Cintura Escapular", 3),
    ex("Bike", "Cardio", 1), ex("Abdominal", "Abdômen", 3), ex("Supino reto/Halter", "Peitoral", 3),
  ] }] });
  assertEquals(v.direct.hamstrings, 3);
  // Remada é puxar: conta como costas mesmo classificada em cintura escapular no catálogo (que recebe o crédito).
  assertEquals(v.direct.back, 6);
  assertEquals(v.credited.biceps, 6);
  assertEquals(v.direct.calves, 3);
  assertEquals(v.direct.scapular_belt, 0);
  assertEquals(v.credited.scapular_belt, 3);
  assertEquals(v.direct.core, 3);
  assertEquals(v.direct.chest, 3);
  assertEquals(v.unknownGroups.length, 0);
});

Deno.test("grupo vem do catálogo, não da IA", () => {
  const groups = new Map([["supino reto/halter", "Peitoral"]]);
  const v = countVolumeWithCredits({ workouts: [{ exercises: [ex("Supino reto/Halter", "Costas", 4)] }] }, groups);
  assertEquals(v.direct.chest, 4);
  assertEquals(v.direct.back, 0);
});

Deno.test("falha, drop set e reserva < 2 barram", () => {
  const plan = { workouts: [{ name: "A", exercises: [
    { name: "Supino", muscleGroup: "Peito", sets: 3, reps: "8-12", intensity: "1-2 RR" },
    { name: "Remada", muscleGroup: "Costas", sets: 3, reps: "8-12", intensity: "2-3 RR", notes: "drop set na última" },
    { name: "Leg", muscleGroup: "Quadríceps", sets: 3, reps: "8-12", intensity: "2-3 RR", notes: "pare 2 antes da falha" },
  ] }] };
  const r = checkAlexRules(plan, { ...ctxBase, goal: "health", catalogNames: new Set(["supino", "remada", "leg"]) });
  assert(r.blocking.some((b) => b.includes("Remada") && b.includes("proibidos")));
  assert(!r.blocking.some((b) => b.includes("proibidos") && b.includes("Leg")));
  assert(r.blocking.some((b) => b.includes("Supino (1-2 RR)")));
});

Deno.test("reserva em formatos RR e RIR", () => {
  assertEquals(minReserve("2-3 RR"), 2);
  assertEquals(minReserve("1 RIR"), 1);
  assertEquals(minReserve("RIR 1"), 1);
  assertEquals(minReserve("2-1 RR"), 1);
  assertEquals(minReserve("FC 50-65% máx"), null);
});

Deno.test("exceção do Alex: treinada, 30 min, máquina/cabo, drop set ou myo-reps", () => {
  const plan = { workouts: [{ name: "A", exercises: [
    { name: "Cadeira extensora", muscleGroup: "Quadríceps", sets: 3, reps: "10-12", intensity: "2-3 RR", notes: "Última série: drop set" },
    { name: "Supino reto/Halter", muscleGroup: "Peitoral", sets: 3, reps: "8-12", intensity: "2-3 RR", notes: "Última série: drop set" },
    { name: "Puxada", muscleGroup: "Grande Dorsal", sets: 3, reps: "8-12", intensity: "2-3 RR", notes: "rest-pause" },
  ] }] };
  const eq = new Map([["cadeira extensora", "Máquina/Placas"], ["supino reto/halter", "Halter"], ["puxada", "Cabos"]]);
  const names = new Set(eq.keys());
  const base = { ...ctxBase, goal: "health", catalogNames: names, catalogEquipment: eq };
  plan.workouts[0].exercises.push(
    { name: "Cadeira flexora", muscleGroup: "Posteriores de Coxa", sets: 3, reps: "10-12", intensity: "2-3 RR", notes: "drop set" },
    { name: "Cadeira abdutora", muscleGroup: "Glúteos", sets: 3, reps: "10-12", intensity: "2-3 RR", notes: "Última série até a falha" },
  );
  eq.set("cadeira flexora", "Máquina"); eq.set("cadeira abdutora", "Máquina"); names.add("cadeira flexora"); names.add("cadeira abdutora");
  const trained = checkAlexRules(plan, { ...base, experienceLevel: "intermediate", sessionDuration: "30min" });
  const msg = trained.blocking.find((b) => b.includes("proibidos")) ?? "";
  assert(!msg.includes("Cadeira extensora"));
  assert(msg.includes("Supino reto/Halter")); // peso livre
  assert(msg.includes("Puxada")); // rest-pause nunca
  assert(msg.includes("Cadeira flexora")); // sem "última série"
  assert(msg.includes("Cadeira abdutora")); // falha sem drop set/myo-reps
  const beginner = checkAlexRules(plan, { ...base, experienceLevel: "beginner", sessionDuration: "30min" });
  assert((beginner.blocking.find((b) => b.includes("proibidos")) ?? "").includes("Cadeira extensora"));
  const longer = checkAlexRules(plan, { ...base, experienceLevel: "advanced", sessionDuration: "60min" });
  assert((longer.blocking.find((b) => b.includes("proibidos")) ?? "").includes("Cadeira extensora"));
});

// 4 dias × 14 séries = 56: todos os mínimos valem; só o core cede para 8.
function fourDayPlan(opts: { quadSecond: string; warmup: string; core: [number, number] }) {
  const upper = () => ({
    name: "Superiores",
    warmup: { duration: opts.warmup },
    exercises: [
      ex("Puxada", "Costas", 3), ex("Remada", "Costas", 3), ex("Supino", "Peito", 3), ex("Supino 30", "Peito", 2),
      ex("Abdominal", "Core", opts.core[0], "12-15"),
    ],
  });
  const lower = () => ({
    name: "Inferiores",
    warmup: { duration: opts.warmup },
    exercises: [
      ex("Agachamento", "Quadríceps", 3), ex(opts.quadSecond, "Quadríceps", 2), ex("Stiff", "Posterior de coxa", 3),
      ex("Mesa flexora", "Posterior de coxa", 2), ex("Panturrilha", "Panturrilhas", 3, "12-15"),
      ex("Abdominal", "Core", opts.core[1], "12-15"),
    ],
  });
  return { workouts: [upper(), lower(), upper(), lower()] };
}
const ctx4x30 = {
  ...ctxBase,
  maxSetsPerSession: 14,
  trainingDaysCount: 4,
  sessionDuration: "30min",
  catalogNames: new Set(["puxada", "remada", "supino", "supino 30", "abdominal", "agachamento", "agachamento búlgaro",
    "leg press inclinado", "stiff", "mesa flexora", "panturrilha"]),
};

Deno.test("4 dias × 30 min: plano com búlgaro, core 8 e aquecimento de 3 min passa", () => {
  const r = checkAlexRules(fourDayPlan({ quadSecond: "Agachamento búlgaro", warmup: "3 min", core: [3, 1] }), ctx4x30);
  assertEquals(r.blocking.length, 0, r.blocking.join("\n"));
  assertEquals(r.volume.credited.glutes, 10);
  assert(r.notes.some((n) => n.includes("só o core fica em 8")));
});

Deno.test("4 dias × 30 min: glúteo abaixo de 10, core abaixo de 8 e aquecimento de 5 min barram", () => {
  const r = checkAlexRules(fourDayPlan({ quadSecond: "Leg press inclinado", warmup: "5 min", core: [3, 0] }), ctx4x30);
  assert(r.blocking.some((b) => b.startsWith("glutes")), r.blocking.join("\n"));
  assert(r.blocking.some((b) => b.startsWith("core")), r.blocking.join("\n"));
  assert(r.blocking.some((b) => b.startsWith("Aquecimento")), r.blocking.join("\n"));
  assertEquals(r.blocking.length, 3, r.blocking.join("\n"));
});

Deno.test("mínimo de core conforme a capacidade da semana", () => {
  assertEquals(coreMinimumFor(70), 10);
  assertEquals(coreMinimumFor(58), 10);
  assertEquals(coreMinimumFor(56), 8);
  assertEquals(coreMinimumFor(54), 6);
  assertEquals(coreMinimumFor(53), null);
  assertEquals(coreMinimumFor(42), null);
});

Deno.test("aquecimento de 30 min: no máximo 3 min", () => {
  for (const [d, passes] of [["3 min", true], ["2 min", true], ["2-3 min", true], ["4 min", false], ["5-10 min", false], ["", false]] as const) {
    const r = checkAlexRules(fourDayPlan({ quadSecond: "Agachamento búlgaro", warmup: d, core: [3, 1] }), ctx4x30);
    assertEquals(r.blocking.some((b) => b.startsWith("Aquecimento")), !passes, d);
  }
});

Deno.test("4 dias × 15 séries: core volta a 10 e o exemplo do prompt fecha tudo", () => {
  const ctx = { ...ctx4x30, maxSetsPerSession: 15 };
  const ok = checkAlexRules(fourDayPlan({ quadSecond: "Agachamento búlgaro", warmup: "3 min", core: [3, 2] }), ctx);
  assertEquals(ok.blocking.length, 0, ok.blocking.join("\n"));
  const short = checkAlexRules(fourDayPlan({ quadSecond: "Agachamento búlgaro", warmup: "3 min", core: [3, 1] }), ctx);
  assert(short.blocking.some((b) => b.startsWith("core")), short.blocking.join("\n"));
});

Deno.test("mais de 4 séries no exercício e conversa interna nas observações barram", () => {
  const plan = fourDayPlan({ quadSecond: "Agachamento búlgaro", warmup: "3 min", core: [3, 2] });
  const ctx = { ...ctx4x30, maxSetsPerSession: 16 };
  // deno-lint-ignore no-explicit-any
  const lower = plan.workouts[1].exercises as any[];
  lower[2].sets = 5; // stiff 5 séries
  lower[2].notes = "Cada série conta 1 crédito para glúteos.";
  const r = checkAlexRules({ ...plan, warnings: ["O volume indireto já cobre braços."] }, ctx);
  assert(r.blocking.some((b) => b.startsWith("Máximo de 4 séries")), r.blocking.join("\n"));
  assert(r.blocking.some((b) => b.includes("lidos pela aluna") && b.includes("warnings") && b.includes("Stiff")), r.blocking.join("\n"));
});

Deno.test("filtro de conversa interna não pega 'descrédito'", () => {
  const plan = fourDayPlan({ quadSecond: "Agachamento búlgaro", warmup: "3 min", core: [3, 2] });
  // deno-lint-ignore no-explicit-any
  (plan.workouts[0].exercises as any[])[0].notes = "Sem descrédito: execução controlada.";
  const r = checkAlexRules(plan, { ...ctx4x30, maxSetsPerSession: 15 });
  assertEquals(r.blocking.length, 0, r.blocking.join("\n"));
});

Deno.test("iniciante 4 × 15: glúteo com stiff + máquina, core cede para 8", () => {
  assertEquals(coreMinimumFor(60, 4), 8);
  const day = (name: string, exs: ReturnType<typeof ex>[]) => ({ name, warmup: { duration: "3 min" }, exercises: exs });
  const upper = () => day("Superiores", [ex("Puxada", "Costas", 3), ex("Remada", "Costas", 3), ex("Supino", "Peito", 3), ex("Supino 30", "Peito", 2), ex("Abdominal", "Core", 4, "12-15")]);
  const lower = () => day("Inferiores", [ex("Leg press inclinado", "Quadríceps", 3), ex("Agachamento", "Quadríceps", 2), ex("Stiff", "Posterior de coxa", 3),
    ex("Mesa flexora", "Posterior de coxa", 2), ex("Glúteo na máquina", "Glúteos", 2), ex("Panturrilha", "Panturrilhas", 3, "12-15")]);
  const names = new Set([...ctx4x30.catalogNames, "glúteo na máquina"]);
  const r = checkAlexRules({ workouts: [upper(), lower(), upper(), lower()] }, { ...ctx4x30, maxSetsPerSession: 15, experienceLevel: "beginner", catalogNames: names });
  assertEquals(r.blocking.length, 0, r.blocking.join("\n"));
  assertEquals(r.volume.credited.glutes, 10);
});

Deno.test("dia com dois exercícios de posteriores exige flexora; um só não exige", () => {
  const ctx = { ...ctx4x30, maxSetsPerSession: 15, catalogNames: new Set([...ctx4x30.catalogNames, "stiff com halter"]) };
  const plan = fourDayPlan({ quadSecond: "Agachamento búlgaro", warmup: "3 min", core: [3, 2] });
  // deno-lint-ignore no-explicit-any
  (plan.workouts[1].exercises as any[])[3].name = "Stiff com halter"; // dois stiffs no Inferiores
  const r = checkAlexRules(plan, ctx);
  assert(r.blocking.some((b) => b.includes("precisa de uma flexora")), r.blocking.join("\n"));
  // um único exercício de posteriores no dia não dispara a regra
  const single = fourDayPlan({ quadSecond: "Agachamento búlgaro", warmup: "3 min", core: [3, 2] });
  // deno-lint-ignore no-explicit-any
  for (const w of single.workouts as any[]) w.exercises = w.exercises.filter((e: { name: string }) => e.name !== "Mesa flexora");
  assert(!checkAlexRules(single, ctx).blocking.some((b) => b.includes("flexora")));
  // catálogo sem flexora (ex.: aluna sem máquinas): não exige
  const noMachine = { ...ctx, catalogNames: new Set([...ctx.catalogNames].filter((n) => !n.includes("flexora"))) };
  assert(!checkAlexRules(plan, noMachine).blocking.some((b) => b.includes("precisa de uma flexora")));
});

Deno.test("remada classificada como cintura escapular no catálogo conta como remada", () => {
  const plan = { workouts: [{ name: "Superiores", exercises: [ex("Remada", "Costas", 3), ex("Remada sentado peg. aberta", "Cintura Escapular", 4)] }] };
  assertEquals(countVolumeWithCredits(plan).rowSets, 7);
});

// ── Conserto determinístico ──────────────────────────────────────────────────
const repairCtx = {
  ...ctx4x30,
  maxSetsPerSession: 15,
  catalogNames: new Set([...ctx4x30.catalogNames, "stiff com halter", "cadeira flexora simultânea", "elevação pélvica na máquina"]),
  catalogGroups: new Map([
    ["puxada", "Costas"], ["remada", "Costas"], ["supino", "Peito"], ["supino 30", "Peito"], ["abdominal", "Core"],
    ["agachamento", "Quadríceps"], ["agachamento búlgaro", "Quadríceps"], ["leg press inclinado", "Quadríceps"],
    ["stiff", "Posteriores de Coxa"], ["stiff com halter", "Posteriores de Coxa"], ["mesa flexora", "Posteriores de Coxa"],
    ["cadeira flexora simultânea", "Posteriores de Coxa"], ["panturrilha", "Panturrilhas"], ["elevação pélvica na máquina", "Glúteos"],
  ]),
  catalogOriginalNames: new Map([["mesa flexora", "Mesa flexora"], ["cadeira flexora simultânea", "Cadeira flexora simultânea"], ["agachamento búlgaro", "Agachamento búlgaro"]]),
};

Deno.test("conserto: plano real de hoje (dois stiffs, sem búlgaro) passa sem nova geração", () => {
  const plan = fourDayPlan({ quadSecond: "Leg press inclinado", warmup: "5 min", core: [3, 2] });
  // deno-lint-ignore no-explicit-any
  for (const i of [1, 3]) (plan.workouts[i].exercises as any[])[3].name = "Stiff com halter";
  assert(checkAlexRules(plan, repairCtx).blocking.length >= 2);
  const fixed = repairAlexPlan(plan, repairCtx);
  const after = checkAlexRules(fixed.plan, repairCtx);
  assertEquals(after.blocking.length, 0, after.blocking.join("\n") + "\n" + fixed.changes.join("\n"));
  assert(fixed.changes.some((c) => c.includes("flexora")));
  assert(fixed.changes.some((c) => c.includes("búlgaro")));
  // não mexe no plano original
  // deno-lint-ignore no-explicit-any
  assertEquals((plan.workouts[1].exercises as any[])[3].name, "Stiff com halter");
});

Deno.test("conserto: costas abaixo de 1,2 × peito com sessões cheias", () => {
  const ctx = { ...repairCtx, maxSetsPerSession: 20, sessionDuration: "45min" };
  const upper = (rows: number) => ({ name: "Superiores", exercises: [ex("Puxada", "Costas", 3), ex("Remada", "Costas", rows), ex("Supino", "Peito", 3), ex("Supino 30", "Peito", 3), ex("Abdominal", "Core", 4, "12-15"), ex("Agachamento", "Quadríceps", 0)] });
  const lower = () => ({ name: "Inferiores", exercises: [ex("Agachamento", "Quadríceps", 3), ex("Agachamento búlgaro", "Quadríceps", 3), ex("Stiff", "Posterior de coxa", 3), ex("Mesa flexora", "Posterior de coxa", 3), ex("Panturrilha", "Panturrilhas", 3, "12-15"), ex("Abdominal", "Core", 2, "12-15")] });
  const plan = { workouts: [upper(3), lower(), upper(2), lower()] };
  const before = checkAlexRules(plan, ctx);
  assert(before.blocking.some((b) => b.startsWith("Costas")), before.blocking.join("\n"));
  const fixed = repairAlexPlan(plan, ctx);
  const after = checkAlexRules(fixed.plan, ctx);
  assertEquals(after.blocking.length, 0, after.blocking.join("\n") + "\n" + fixed.changes.join("\n"));
  assert(after.volume.pullSets >= Math.ceil(after.volume.pushSets * 1.2));
});

Deno.test("conserto: mais de 4 séries, reps acima de 15, reserva baixa e sessão estourada", () => {
  const plan = fourDayPlan({ quadSecond: "Agachamento búlgaro", warmup: "3 min", core: [3, 2] });
  // deno-lint-ignore no-explicit-any
  const up = plan.workouts[0].exercises as any[];
  up[0].sets = 6; up[0].reps = "15-20"; up[0].intensity = "1 RR";
  const fixed = repairAlexPlan(plan, repairCtx);
  const after = checkAlexRules(fixed.plan, repairCtx);
  assertEquals(after.blocking.length, 0, after.blocking.join("\n") + "\n" + fixed.changes.join("\n"));
});

Deno.test("conserto: plano já aprovado não muda", () => {
  const plan = fourDayPlan({ quadSecond: "Agachamento búlgaro", warmup: "3 min", core: [3, 2] });
  const fixed = repairAlexPlan(plan, repairCtx);
  assertEquals(fixed.changes.length, 0, fixed.changes.join("\n"));
});

Deno.test("conserto: iniciante não recebe búlgaro", () => {
  const plan = fourDayPlan({ quadSecond: "Leg press inclinado", warmup: "3 min", core: [3, 2] });
  const fixed = repairAlexPlan(plan, { ...repairCtx, experienceLevel: "beginner" });
  assert(!JSON.stringify(fixed.plan).toLowerCase().includes("búlgaro"));
});

Deno.test("conserto: quadríceps com um exercício só e glúteo direto vira búlgaro (caso real 3.8-flash)", () => {
  const upper = () => ({ name: "Superiores", warmup: { duration: "3 min" }, exercises: [ex("Puxada", "Costas", 3), ex("Remada", "Costas", 3), ex("Supino", "Peito", 3), ex("Supino 30", "Peito", 2), ex("Abdominal", "Core", 3, "12-15")] });
  const lower = () => ({ name: "Inferiores", warmup: { duration: "3 min" }, exercises: [ex("Leg press inclinado", "Quadríceps", 3), ex("Stiff", "Posterior de coxa", 3), ex("Mesa flexora", "Posterior de coxa", 2), ex("Elevação pélvica na máquina", "Glúteos", 2), ex("Panturrilha", "Panturrilhas", 3, "12-15"), ex("Abdominal", "Core", 2, "12-15")] });
  const plan = { workouts: [upper(), lower(), upper(), lower()] };
  const before = checkAlexRules(plan, repairCtx);
  assert(before.blocking.some((b) => b.startsWith("quadriceps")), before.blocking.join("\n"));
  const fixed = repairAlexPlan(plan, repairCtx);
  const after = checkAlexRules(fixed.plan, repairCtx);
  assertEquals(after.blocking.length, 0, after.blocking.join("\n") + "\n" + fixed.changes.join("\n"));
});

Deno.test("conserto: grupo sem espaço nos exercícios recebe a alternativa indicada pela IA", () => {
  const ctx = { ...repairCtx, maxSetsPerSession: 20, sessionDuration: "45min", experienceLevel: "beginner",
    catalogNames: new Set([...repairCtx.catalogNames, "leg press sentado"]),
    catalogGroups: new Map([...repairCtx.catalogGroups, ["leg press sentado", "Quadríceps"]]) };
  const upper = () => ({ name: "Superiores", exercises: [ex("Puxada", "Costas", 3), ex("Remada", "Costas", 3), ex("Supino", "Peito", 3), ex("Supino 30", "Peito", 2), ex("Abdominal", "Core", 3, "12-15")] });
  const lower = () => ({ name: "Inferiores", exercises: [{ ...ex("Leg press inclinado", "Quadríceps", 3), alternatives: ["Agachamento búlgaro", "Leg press sentado"] }, ex("Stiff", "Posterior de coxa", 3), ex("Mesa flexora", "Posterior de coxa", 2), ex("Elevação pélvica na máquina", "Glúteos", 2), ex("Panturrilha", "Panturrilhas", 3, "12-15"), ex("Abdominal", "Core", 2, "12-15")] });
  const fixed = repairAlexPlan({ workouts: [upper(), lower(), upper(), lower()] }, ctx);
  const after = checkAlexRules(fixed.plan, ctx);
  assertEquals(after.blocking.length, 0, after.blocking.join("\n") + "\n" + fixed.changes.join("\n"));
  assert(fixed.changes.some((c) => c.includes("entra Leg press sentado") || c.includes("entra leg press sentado")), fixed.changes.join("\n"));
  assert(!JSON.stringify(fixed.plan.workouts.map((w: { exercises: { name: string }[] }) => w.exercises.map((e) => e.name))).toLowerCase().includes("búlgaro"));
});

Deno.test("iniciante: búlgaro trava e o conserto troca por leg press", () => {
  const ctx = { ...repairCtx, experienceLevel: "beginner" };
  const day = () => ({ name: "Inferiores", warmup: { duration: "3 min" }, exercises: [ex("Agachamento", "Quadríceps", 3), ex("Agachamento búlgaro", "Quadríceps", 3), ex("Stiff", "Posterior de coxa", 3), ex("Mesa flexora", "Posterior de coxa", 2)] });
  const plan = { workouts: [day(), day()] };
  const before = checkAlexRules(plan, ctx);
  assert(before.blocking.some((b) => b.startsWith("Iniciante não faz búlgaro")), before.blocking.join("\n"));
  const fixed = repairAlexPlan(plan, ctx);
  const after = checkAlexRules(fixed.plan, ctx);
  assert(!after.blocking.some((b) => b.startsWith("Iniciante não faz búlgaro")), after.blocking.join("\n"));
  assert(fixed.changes.some((c) => c.toLowerCase().includes("leg press inclinado (iniciante)")), fixed.changes.join("\n"));
});

Deno.test("conserto: caso real 3.8-flash rápido (remada em cintura escapular, 1 exercício de quadríceps por dia, core 8)", () => {
  const groups: [string, string][] = [
    ["puxada", "Costas"], ["remada fechada", "Costas"], ["remada aberta", "Cintura Escapular"], ["supino", "Peito"], ["supino 30", "Peito"],
    ["abdominal", "Core"], ["agachamento", "Quadríceps"], ["leg press inclinado", "Quadríceps"], ["cadeira extensora", "Quadríceps"],
    ["agachamento búlgaro", "Quadríceps"], ["stiff", "Posteriores de Coxa"], ["stiff com halter", "Posteriores de Coxa"], ["mesa flexora", "Posteriores de Coxa"],
    ["cadeira flexora simultânea", "Posteriores de Coxa"], ["panturrilha", "Panturrilhas"], ["elevação pélvica na máquina", "Glúteos"], ["cadeira abdutora", "Glúteos"],
  ];
  const ctx = { ...repairCtx, catalogNames: new Set(groups.map((g) => g[0])), catalogGroups: new Map(groups), catalogOriginalNames: new Map(groups.map((g) => [g[0], g[0]] as [string, string])) };
  const plan = { workouts: [
    { name: "Superiores A", warmup: { duration: "3 min" }, exercises: [ex("Puxada", "Costas", 3), ex("Supino", "Peito", 3), ex("Supino 30", "Peito", 2), ex("Remada aberta", "Cintura Escapular", 3), ex("Abdominal", "Core", 3, "12-15")] },
    { name: "Inferiores A", warmup: { duration: "3 min" }, exercises: [ex("Agachamento", "Quadríceps", 4), ex("Stiff", "Posterior de coxa", 3), ex("Mesa flexora", "Posterior de coxa", 2), ex("Elevação pélvica na máquina", "Glúteos", 2), ex("Panturrilha", "Panturrilhas", 3, "12-15"), ex("Abdominal", "Core", 1, "12-15")] },
    { name: "Superiores B", warmup: { duration: "3 min" }, exercises: [ex("Remada fechada", "Costas", 3), ex("Supino", "Peito", 3), ex("Supino 30", "Peito", 2), ex("Remada aberta", "Cintura Escapular", 3), ex("Abdominal", "Core", 3, "12-15")] },
    { name: "Inferiores B", warmup: { duration: "3 min" }, exercises: [ex("Leg press inclinado", "Quadríceps", 4), ex("Stiff com halter", "Posterior de coxa", 3), ex("Cadeira flexora simultânea", "Posterior de coxa", 2), ex("Cadeira abdutora", "Glúteos", 3), ex("Panturrilha", "Panturrilhas", 3, "12-15"), ex("Abdominal", "Core", 1, "12-15")] },
  ] };
  const fixed = repairAlexPlan(plan, ctx);
  const after = checkAlexRules(fixed.plan, ctx);
  assertEquals(after.blocking.length, 0, after.blocking.join("\n") + "\n--\n" + fixed.changes.join("\n"));
});

Deno.test("conserto: iniciante 3×45 real (só flexora, sem glúteo, peito 9, costas sobrando) fecha tudo", () => {
  const groups: [string, string][] = [
    ["remada fechada", "Grande Dorsal"], ["remada aberta", "Cintura Escapular"], ["supino máquina", "Peitoral"], ["leg press horizontal", "Quadríceps"],
    ["cadeira flexora simultânea", "Posteriores de Coxa"], ["stiff com halter", "Posteriores de Coxa"], ["stiff com barra", "Posteriores de Coxa"],
    ["panturrilha no leg", "Gastrocnêmios"], ["abdominal", "Core"], ["elevação pélvica na máquina", "Glúteos"], ["agachamento búlgaro", "Quadríceps"],
  ];
  const ctx = { ...repairCtx, experienceLevel: "beginner", sessionDuration: "45min", trainingDaysCount: 3, maxSetsPerSession: 20,
    catalogNames: new Set(groups.map((g) => g[0])), catalogGroups: new Map(groups), catalogOriginalNames: new Map(groups.map((g) => [g[0], g[0]] as [string, string])) };
  const day = (a: number, c: number, l: number, f: number, core: number) => ({ name: "Full Body", exercises: [ex("Remada fechada", "Costas", a), ex("Supino máquina", "Peito", c), ex("Leg press horizontal", "Quadríceps", l), ex("Cadeira flexora simultânea", "Posterior", f), ex("Remada aberta", "Cintura Escapular", 2), ex("Panturrilha no leg", "Panturrilhas", 2, "12-15"), ex("Abdominal", "Core", core, "12-15")] });
  const plan = { workouts: [day(4, 3, 3, 3, 3), day(4, 3, 3, 3, 3), day(3, 3, 4, 4, 2)] };
  const fixed = repairAlexPlan(plan, ctx);
  const after = checkAlexRules(fixed.plan, ctx);
  assertEquals(after.blocking.length, 0, after.blocking.join("\n") + "\n--\n" + fixed.changes.join("\n"));
  assert(!JSON.stringify(fixed.plan).toLowerCase().includes("búlgaro"));
});

Deno.test("conserto: iniciante 3×45 real do gpt-6.1 (flexora + abdutora 9, tudo 1 abaixo) fecha tudo", () => {
  const groups: [string, string][] = [
    ["remada aberta", "Cintura Escapular"], ["supino máquina", "Peitoral"], ["leg press sentado", "Quadríceps"],
    ["cadeira flexora simultânea", "Posteriores de Coxa"], ["stiff com halter", "Posteriores de Coxa"], ["cadeira abdutora", "Glúteos"],
    ["panturrilha", "Gastrocnêmios"], ["abdominal", "Core"], ["puxada", "Grande Dorsal"],
  ];
  const ctx = { ...repairCtx, experienceLevel: "beginner", sessionDuration: "45min", trainingDaysCount: 3, maxSetsPerSession: 20,
    catalogNames: new Set(groups.map((g) => g[0])), catalogGroups: new Map(groups), catalogOriginalNames: new Map(groups.map((g) => [g[0], g[0]] as [string, string])) };
  const day = (row: number, chest: number) => ({ name: "Full Body", exercises: [ex("Remada aberta", "Costas", row), ex("Supino máquina", "Peito", chest), ex("Leg press sentado", "Quadríceps", 3), ex("Cadeira flexora simultânea", "Posterior", 3), ex("Cadeira abdutora", "Glúteos", 3), ex("Panturrilha", "Panturrilhas", 2, "12-15"), ex("Abdominal", "Core", 2, "12-15")] });
  const fixed = repairAlexPlan({ workouts: [day(3, 4), day(4, 3), day(4, 3)] }, ctx);
  const after = checkAlexRules(fixed.plan, ctx);
  assertEquals(after.blocking.length, 0, after.blocking.join("\n") + "\n--\n" + fixed.changes.join("\n"));
});

Deno.test("iniciante: unilateral também trava; troca não herda campo do exercício anterior", () => {
  const ctx = { ...repairCtx, experienceLevel: "beginner",
    catalogNames: new Set([...repairCtx.catalogNames, "leg press unilateral"]),
    catalogGroups: new Map([...repairCtx.catalogGroups, ["leg press unilateral", "Quadríceps"]]) };
  const day = () => ({ name: "Inferiores", warmup: { duration: "3 min" }, exercises: [ex("Agachamento", "Quadríceps", 3), { ...ex("Leg press unilateral", "Quadríceps", 3), videoUrl: "x", technique: "drop set" }, ex("Stiff", "Posterior de coxa", 3)] });
  const plan = { workouts: [day()] };
  assert(checkAlexRules(plan, ctx).blocking.some((b) => b.startsWith("Iniciante não faz")));
  const fixed = repairAlexPlan(plan, ctx);
  const swapped = fixed.plan.workouts[0].exercises[1];
  assertEquals(swapped.name.toLowerCase(), "leg press inclinado");
  assertEquals(swapped.videoUrl, undefined);
  assertEquals(swapped.technique, undefined);
  for (const w of fixed.plan.workouts) for (const e of w.exercises) assert(e.sets >= 2, `${e.name} ficou com ${e.sets}`);
});

Deno.test("conserto: plano sem nenhum exercício de core ganha core do catálogo", () => {
  const groups: [string, string][] = [
    ["remada aberta", "Cintura Escapular"], ["supino máquina", "Peitoral"], ["leg press sentado", "Quadríceps"],
    ["stiff com halter", "Posteriores de Coxa"], ["cadeira abdutora", "Glúteos"], ["panturrilha", "Gastrocnêmios"], ["abdominal na máquina", "Core"],
  ];
  const ctx = { ...repairCtx, experienceLevel: "beginner", sessionDuration: "45min", trainingDaysCount: 3, maxSetsPerSession: 20,
    catalogNames: new Set(groups.map((g) => g[0])), catalogGroups: new Map(groups), catalogOriginalNames: new Map(groups.map((g) => [g[0], g[0]] as [string, string])) };
  const day = () => ({ name: "Full Body", exercises: [ex("Remada aberta", "Costas", 4), ex("Supino máquina", "Peito", 4), ex("Leg press sentado", "Quadríceps", 4), ex("Stiff com halter", "Posterior", 4), ex("Cadeira abdutora", "Glúteos", 2), ex("Panturrilha", "Panturrilhas", 2, "12-15")] });
  const fixed = repairAlexPlan({ workouts: [day(), day(), day()] }, ctx);
  const after = checkAlexRules(fixed.plan, ctx);
  assertEquals(after.blocking.length, 0, after.blocking.join("\n") + "\n--\n" + fixed.changes.join("\n"));
});
