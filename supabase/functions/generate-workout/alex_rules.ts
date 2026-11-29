// ═══════════════════════════════════════════════════════════════════════════════
//  REGRAS DO TREINADOR ALEX GRIEBELER (v2, ratificadas em 02/10 e 09/11/2026)
//  Fonte: PRESCRICAO-IA-REVISAO-E-ADAPTACAO-v2.md, seção 5.4 (Codex GO).
//  Estas regras PREVALECEM sobre as regras antigas do gerador.
//  Arquivo puro (sem Deno/Supabase) para poder ser testado com `deno test`.
// ═══════════════════════════════════════════════════════════════════════════════

export type MuscleKey =
  | "chest" | "back" | "quadriceps" | "hamstrings" | "glutes" | "core"
  | "shoulders" | "scapular_belt" | "biceps" | "triceps" | "calves";

export const LARGE_GROUPS: MuscleKey[] = ["chest", "back", "quadriceps", "hamstrings", "glutes", "core"];
export const MEDIUM_SMALL_GROUPS: MuscleKey[] = ["shoulders", "scapular_belt", "biceps", "triceps", "calves"];

export const ALEX_LARGE_MIN = 10;      // mínimo por grupo grande (força e hipertrofia)
export const ALEX_LARGE_MAX = 20;      // teto por grupo (séries diretas)
export const ALEX_MEDIUM_SMALL_MIN = 6;
export const ALEX_MIN_ROW_SETS = 6;    // remada mínima para dar crédito à cintura escapular
export const ALEX_PULL_PUSH_MIN = 1.2; // puxar 20–40% acima de empurrar
export const ALEX_PULL_PUSH_MAX = 1.4;
export const ALEX_MAX_REPS_HYPERTROPHY = 15;
export const ALEX_MAX_ATTEMPTS = 3;    // 1 geração + 2 novas tentativas

/** Força e hipertrofia exigem 3+ dias. Com 2 dias vira "força em 2 dias" (volume do objetivo saúde). */
export function applyAlexGoalRule(goal: string | null | undefined, trainingDaysCount: number): {
  effectiveGoal: string | null;
  notice: string | null;
} {
  if (goal === "hypertrophy" && trainingDaysCount < 3) {
    return {
      effectiveGoal: "health",
      notice:
        "Ganho de massa exige no mínimo 3 dias por semana. Com " + trainingDaysCount +
        " dia(s), o plano foi montado como força em 2 dias (carga subindo e regularidade), sem promessa de hipertrofia.",
    };
  }
  return { effectiveGoal: goal ?? null, notice: null };
}

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

const GROUP_MAP: Record<string, MuscleKey> = {
  "peito": "chest", "peitoral": "chest", "chest": "chest",
  "costas": "back", "dorsal": "back", "grande dorsal": "back", "back": "back",
  "ombro": "shoulders", "ombros": "shoulders", "deltoides": "shoulders", "shoulders": "shoulders",
  "biceps": "biceps", "triceps": "triceps",
  "quadriceps": "quadriceps",
  "posterior": "hamstrings", "posteriores": "hamstrings", "posterior de coxa": "hamstrings",
  "isquiotibiais": "hamstrings", "hamstrings": "hamstrings", "posteriores de coxa": "hamstrings",
  "gluteo": "glutes", "gluteos": "glutes", "glutes": "glutes",
  "panturrilha": "calves", "panturrilhas": "calves", "calves": "calves",
  "gastrocnemio": "calves", "gastrocnemios": "calves", "solear": "calves", "soleo": "calves",
  "core": "core", "abdomen": "core", "abdominal": "core", "lombar": "core", "lower_back": "core",
  "cintura escapular": "scapular_belt", "cintura_escapular": "scapular_belt",
  "escapular": "scapular_belt", "escapulares": "scapular_belt", "scapular_belt": "scapular_belt",
};

/** Grupos do catálogo que não entram em nenhuma regra de volume do Alex (não geram aviso). */
const IGNORED_GROUPS = new Set(["cardio", "adutores", "antebraco", "trapezio superior", "trapezio"]);

export function normalizeMuscle(group: string | null | undefined): MuscleKey | null {
  if (!group) return null;
  return GROUP_MAP[stripAccents(group)] ?? null;
}

/**
 * Tabela de créditos (A9). A série conta 1 para o grupo principal e 1 para cada grupo
 * que o exercício trabalha de forma importante. Só os exercícios listados pelo Alex dão crédito.
 * O crédito completa o mínimo, não substitui (exceto glúteo).
 */
/** Grupo que vale na contagem. Remada é puxar: conta como costas mesmo quando o catálogo
 *  a classifica em cintura escapular (a cintura escapular recebe o crédito). */
export function effectiveGroup(name: unknown, groupName: string | null | undefined): MuscleKey | null {
  const main = normalizeMuscle(groupName);
  if (main === "scapular_belt" && stripAccents(String(name ?? "")).includes("remada")) return "back";
  return main;
}

export function creditsFor(name: string, main: MuscleKey): MuscleKey[] {
  const n = stripAccents(name);
  const credits: MuscleKey[] = [];
  if (main === "back") {
    if (n.includes("remada")) credits.push("biceps", "scapular_belt");
    else if (n.includes("puxada") || n.includes("barra fixa") || n.includes("pulldown")) credits.push("biceps");
  }
  if (main === "chest") {
    if (n.includes("supino") || n.includes("flexao")) credits.push("triceps", "shoulders");
  }
  if (main === "quadriceps") {
    const unilateralLegPress = n.includes("leg press") && /(unilat|uni-lat|unil)/.test(n);
    if (n.includes("bulgaro") || unilateralLegPress) credits.push("glutes");
  }
  if (main === "hamstrings") {
    if (n.includes("stiff")) credits.push("glutes");
  }
  return credits;
}

export interface VolumeCount {
  direct: Record<MuscleKey, number>;
  credited: Record<MuscleKey, number>; // direto + crédito
  rowSets: number;
  pushSets: number; // séries diretas de peito
  pullSets: number; // séries diretas de costas
  unknownGroups: string[];
}

function emptyRecord(): Record<MuscleKey, number> {
  return {
    chest: 0, back: 0, quadriceps: 0, hamstrings: 0, glutes: 0, core: 0,
    shoulders: 0, scapular_belt: 0, biceps: 0, triceps: 0, calves: 0,
  };
}

/**
 * O grupo principal vem do CATÁLOGO (nome exato), nunca do que a IA declarou.
 * Só cai no grupo declarado pela IA se o exercício não estiver no catálogo (o que já barra o plano).
 */
// deno-lint-ignore no-explicit-any
export function countVolumeWithCredits(plan: any, catalogGroups?: Map<string, string>): VolumeCount {
  const direct = emptyRecord();
  const credited = emptyRecord();
  let rowSets = 0;
  const unknownGroups: string[] = [];
  for (const workout of plan?.workouts ?? []) {
    for (const ex of workout?.exercises ?? []) {
      const sets = Number(ex?.sets) || 0;
      if (sets <= 0) continue;
      const groupName = catalogGroups?.get(String(ex?.name ?? "").toLowerCase().trim()) ?? ex?.muscleGroup;
      const main = effectiveGroup(ex?.name, groupName);
      if (!main) {
        if (groupName && !IGNORED_GROUPS.has(stripAccents(String(groupName)))) {
          unknownGroups.push(String(groupName));
        }
        continue;
      }
      direct[main] += sets;
      credited[main] += sets;
      const extra = creditsFor(String(ex?.name ?? ""), main);
      for (const g of extra) credited[g] += sets;
      // Remada conta como remada mesmo quando o catálogo a classifica em cintura escapular.
      if ((main === "back" || main === "scapular_belt") && stripAccents(String(ex?.name ?? "")).includes("remada")) rowSets += sets;
    }
  }
  return { direct, credited, rowSets, pushSets: direct.chest, pullSets: direct.back, unknownGroups };
}

export interface AlexCheckContext {
  goal: string | null;            // objetivo efetivo (depois de applyAlexGoalRule)
  experienceLevel: string | null;
  maxSetsPerSession: number;
  chestIsPriority: boolean;
  catalogNames: Set<string>;      // nomes do catálogo em minúsculas, sem espaços nas pontas
  catalogGroups?: Map<string, string>; // nome do catálogo (minúsculas) → muscle_group do catálogo
  catalogEquipment?: Map<string, string>; // nome do catálogo (minúsculas) → equipment do catálogo
  catalogOriginalNames?: Map<string, string>; // nome em minúsculas → nome exato do catálogo (para trocas do conserto)
  sessionDuration?: string | null;
  trainingDaysCount: number;
}

/**
 * Menor total semanal de séries diretas que fecha os mínimos de hipertrofia:
 * peito 10 + costas 12 (1,2 × peito) + quadríceps 10 + posteriores 10 + core 10 + panturrilha 6.
 * Glúteo, ombro, bíceps, tríceps e cintura escapular fecham por crédito.
 */
export const ALEX_MIN_WEEKLY_DIRECT_SETS_HYPERTROPHY = 58;
/**
 * Quando faltam até 4 séries para os 58 (ex.: 4 dias × 14 = 56), todos os mínimos continuam valendo
 * e só o core cede: core = 10 − o que falta, nunca abaixo de 6.
 */
export const ALEX_CORE_MIN_FLOOR = 6;
export const ALEX_BEGINNER_DIRECT_GLUTE_SETS = 4;
/** Sessão de 30 min: aquecimento de no máximo 3 min (decisão do Alex, 29/11). */
export const ALEX_WARMUP_MAX_MINUTES_30 = 3;
/** Nenhum exercício com mais de 4 séries na sessão: o volume se divide entre exercícios (decisão do Alex, 29/11). */
export const ALEX_MAX_SETS_PER_EXERCISE = 4;
// Iniciante: nada de búlgaro, afundo, passada ou unilateral (instáveis e complexos).
export const ALEX_BEGINNER_FORBIDDEN = /(bulgaro|afundo|passada|avanco|unilat|uni-lat)/;
/** Conversa interna de prescrição que a aluna não deve ler nas observações nem nos avisos. */
const INTERNAL_JARGON = /(\bcreditos?\b|volume indireto|trabalho indireto)/;

/** Mínimo de core que cabe na semana; null = os mínimos não cabem (viram aviso). */
export function coreMinimumFor(weeklyCapacity: number, extraDirectSets = 0): number | null {
  const missing = ALEX_MIN_WEEKLY_DIRECT_SETS_HYPERTROPHY + extraDirectSets - weeklyCapacity;
  if (missing <= 0) return ALEX_LARGE_MIN;
  const core = ALEX_LARGE_MIN - missing;
  return core >= ALEX_CORE_MIN_FLOOR ? core : null;
}

export interface AlexCheckResult {
  blocking: string[]; // motivos que pedem nova tentativa
  notes: string[];    // avisos para o treinador revisar
  volume: VolumeCount;
}

/** Exceção do Alex (29/11): treinada + sessão de 30 min → drop set ou myo-reps na ÚLTIMA série de máquina/cabo. */
const FAILURE_EXCEPTION_METHOD = /(drop[- ]?set|myo[- ]?rep)/i;
const LAST_SET = /(ultima serie|last set)/i;
const REST_PAUSE = /rest[- ]?pause/i;
const MACHINE_OR_CABLE = /^(maquina|cabo|cabos|puxador|leg press|hack machine)/;

export function failureExceptionApplies(ctx: { experienceLevel: string | null; sessionDuration?: string | null }, equipment: string | undefined): boolean {
  const trained = ctx.experienceLevel === "intermediate" || ctx.experienceLevel === "advanced";
  return trained && ctx.sessionDuration === "30min" && !!equipment && MACHINE_OR_CABLE.test(stripAccents(equipment));
}

const FORBIDDEN_METHOD = /(ate a falha|ate falha|to failure|drop[- ]?set|rest[- ]?pause|myo[- ]?rep|\b0\s*-?\s*1?\s*rr\b)/i;

/** Menor reserva declarada em "2-3 RR", "1 RIR", "RIR 1", "2-1 RR". null se não houver RR/RIR. */
export function minReserve(intensity: unknown): number | null {
  const t = String(intensity ?? "");
  if (!/\b(rr|rir)\b/i.test(t)) return null;
  const nums = t.match(/\d+/g);
  if (!nums) return null;
  return Math.min(...nums.map(Number));
}

const NO_REP_CAP = new Set<MuscleKey>(["core", "calves"]);

function maxReps(reps: unknown): number | null {
  const nums = String(reps ?? "").match(/\d+/g);
  if (!nums) return null;
  // "30-45s" (isometria) não é repetição
  if (/s\b|seg/i.test(String(reps))) return null;
  return Math.max(...nums.map(Number));
}

// deno-lint-ignore no-explicit-any
export function checkAlexRules(plan: any, ctx: AlexCheckContext): AlexCheckResult {
  const blocking: string[] = [];
  const notes: string[] = [];
  const volume = countVolumeWithCredits(plan, ctx.catalogGroups);
  const strict = ctx.goal === "hypertrophy";
  // Se o tempo × dias não comporta os mínimos, a falta vira aviso para o treinador decidir (não trava).
  const weeklyCapacity = ctx.maxSetsPerSession * ctx.trainingDaysCount;
  // Iniciante não usa búlgaro (menos complexidade): o glúteo fecha com stiff (6) + 4 séries diretas em máquina,
  // que ocupam lugar na semana. Se faltar espaço, é o core que cede.
  const beginnerGluteSets = ctx.experienceLevel === "beginner" ? ALEX_BEGINNER_DIRECT_GLUTE_SETS : 0;
  const coreMin = coreMinimumFor(weeklyCapacity, beginnerGluteSets);
  const feasible = coreMin !== null;
  const minimumIssues = feasible ? blocking : notes;
  if (strict && feasible && coreMin < ALEX_LARGE_MIN) {
    notes.push(
      `Com ${ctx.trainingDaysCount} dia(s) de até ${ctx.maxSetsPerSession} séries cabem ${weeklyCapacity} séries por semana: todos os mínimos valem e só o core fica em ${coreMin} (em vez de ${ALEX_LARGE_MIN}).`,
    );
  }
  if (strict && !feasible) {
    notes.push(
      `Com ${ctx.trainingDaysCount} dia(s) de até ${ctx.maxSetsPerSession} séries cabem ${weeklyCapacity} séries por semana; os mínimos de ganho de massa pedem cerca de ${ALEX_MIN_WEEKLY_DIRECT_SETS_HYPERTROPHY}. Plano de hipertrofia mantido com o maior volume que cabe; o treinador revisa.`,
    );
  }

  // 1. Exercício fora do catálogo: sempre barra.
  const outside: string[] = [];
  for (const w of plan?.workouts ?? []) {
    for (const ex of w?.exercises ?? []) {
      const name = String(ex?.name ?? "").toLowerCase().trim();
      if (name && !ctx.catalogNames.has(name)) outside.push(String(ex.name));
    }
  }
  if (outside.length > 0) {
    blocking.push(`Exercícios fora do catálogo (use o nome EXATO da lista): ${[...new Set(outside)].slice(0, 8).join("; ")}`);
  }

  // 2. Séries por sessão acima do máximo do tempo: sempre barra.
  for (const w of plan?.workouts ?? []) {
    const total = (w?.exercises ?? []).reduce((s: number, ex: { sets?: number }) => s + (Number(ex?.sets) || 0), 0);
    if (total > ctx.maxSetsPerSession) {
      blocking.push(`Treino "${w?.name}" tem ${total} séries; o máximo para o tempo dela é ${ctx.maxSetsPerSession}.`);
    }
  }

  // 2b. Nunca até a falha: sem drop set, rest-pause, myo-reps; intensidade da semana 1 com reserva ≥ 2.
  const forbidden: string[] = [];
  const lowReserve: string[] = [];
  for (const w of plan?.workouts ?? []) {
    for (const ex of w?.exercises ?? []) {
      const text = [ex?.intensity, ex?.notes, ex?.method, ex?.technique, ex?.observations]
        .filter(Boolean).map(String).join(" ");
      const plain = stripAccents(text);
      if (FORBIDDEN_METHOD.test(plain)) {
        const equipment = ctx.catalogEquipment?.get(String(ex?.name ?? "").toLowerCase().trim());
        const excepted = failureExceptionApplies(ctx, equipment) && FAILURE_EXCEPTION_METHOD.test(plain) && LAST_SET.test(plain) && !REST_PAUSE.test(plain);
        if (!excepted) forbidden.push(String(ex?.name));
      }
      const reserve = minReserve(ex?.intensity);
      if (reserve !== null && reserve < 2) lowReserve.push(`${ex?.name} (${ex?.intensity})`);
    }
  }
  if (forbidden.length > 0) {
    blocking.push(`Métodos até a falha (drop set, rest-pause, myo-reps, falha) são proibidos aqui (só aluna treinada, sessão de 30 min, última série de máquina/cabo, drop set ou myo-reps): ${[...new Set(forbidden)].slice(0, 6).join("; ")}.`);
  }
  if (lowReserve.length > 0) {
    blocking.push(`"intensity" deve ser a da semana 1 ("2-3 RR"): ${lowReserve.slice(0, 6).join("; ")}.`);
  }

  // 3. Puxar acima de empurrar (séries diretas de costas × peito).
  if (volume.pushSets > 0) {
    const ratio = volume.pullSets / volume.pushSets;
    const min = ctx.chestIsPriority ? 1.0 : ALEX_PULL_PUSH_MIN;
    if (ratio < min) {
      blocking.push(
        `Costas (${volume.pullSets}) precisa ter pelo menos ${Math.ceil(volume.pushSets * min)} séries para ${volume.pushSets} de peito (puxar ${ctx.chestIsPriority ? "igual a" : "20–40% acima de"} empurrar).`,
      );
    } else if (!ctx.chestIsPriority && ratio > ALEX_PULL_PUSH_MAX) {
      notes.push(`Costas ${volume.pullSets} × peito ${volume.pushSets}: puxar mais de 40% acima de empurrar.`);
    }
  }

  if (strict) {
    // 4. Grupos grandes: mínimo 10. Peito, costas, quadríceps, posteriores e core por série direta;
    //    glúteo pode fechar com crédito (búlgaro, leg press unilateral, stiff).
    for (const g of LARGE_GROUPS) {
      const have = g === "glutes" ? volume.credited[g] : volume.direct[g];
      const min = g === "core" && coreMin !== null ? coreMin : ALEX_LARGE_MIN;
      if (have < min) {
        minimumIssues.push(
          `${g}: ${have} séries por semana; o mínimo é ${min}${g === "glutes" ? " (contando búlgaro, leg press unilateral e stiff — troque um exercício de quadríceps por agachamento búlgaro ou use stiff)" : " em séries em que o grupo é o principal"}.`,
        );
      }
    }
    // 5. Teto de 20 séries diretas por grupo.
    for (const g of [...LARGE_GROUPS, ...MEDIUM_SMALL_GROUPS]) {
      if (volume.direct[g] > ALEX_LARGE_MAX) {
        blocking.push(`${g}: ${volume.direct[g]} séries diretas por semana; o máximo é ${ALEX_LARGE_MAX}.`);
      }
    }
    // 6. Médios e pequenos: mínimo 6 contando os créditos.
    for (const g of MEDIUM_SMALL_GROUPS) {
      if (g === "scapular_belt") continue;
      const have = g === "calves" ? volume.direct[g] : volume.credited[g];
      if (have < ALEX_MEDIUM_SMALL_MIN) {
        minimumIssues.push(`${g}: ${have} séries por semana (com créditos); o mínimo é ${ALEX_MEDIUM_SMALL_MIN}.`);
      }
    }
    // 7. Cintura escapular: ≥6 séries de remada OU ≥6 séries diretas de cintura escapular.
    if (volume.rowSets < ALEX_MIN_ROW_SETS && volume.direct.scapular_belt < ALEX_MEDIUM_SMALL_MIN) {
      minimumIssues.push(
        `Cintura escapular: ${volume.rowSets} séries de remada e ${volume.direct.scapular_belt} diretas. Precisa de pelo menos ${ALEX_MIN_ROW_SETS} de remada ou ${ALEX_MEDIUM_SMALL_MIN} diretas.`,
      );
    }
    // 8. Hipertrofia nunca acima de 15 repetições (core e panturrilha fora).
    const highReps: string[] = [];
    for (const w of plan?.workouts ?? []) {
      for (const ex of w?.exercises ?? []) {
          const g = normalizeMuscle(ctx.catalogGroups?.get(String(ex?.name ?? "").toLowerCase().trim()) ?? ex?.muscleGroup);
        if (g && NO_REP_CAP.has(g)) continue;
        const r = maxReps(ex?.reps);
        if (r !== null && r > ALEX_MAX_REPS_HYPERTROPHY) highReps.push(`${ex.name} (${ex.reps})`);
      }
    }
    if (highReps.length > 0) {
      blocking.push(`Repetições acima de ${ALEX_MAX_REPS_HYPERTROPHY}: ${highReps.slice(0, 6).join("; ")}.`);
    }
  }

  // 2c. Nenhum exercício acima de 4 séries; texto da aluna sem conversa interna ("crédito", "volume indireto").
  const tooManySets: string[] = [];
  const jargon: string[] = [];
  for (const w of plan?.workouts ?? []) {
    for (const ex of w?.exercises ?? []) {
      if ((Number(ex?.sets) || 0) > ALEX_MAX_SETS_PER_EXERCISE) tooManySets.push(`${ex?.name} (${ex?.sets} séries em "${w?.name}")`);
      if (INTERNAL_JARGON.test(stripAccents(String(ex?.notes ?? "")))) jargon.push(String(ex?.name));
    }
    const cardioText = [w?.cardio?.notes, w?.cardio?.description].filter(Boolean).map(String).join(" ");
    if (cardioText && INTERNAL_JARGON.test(stripAccents(cardioText))) jargon.push(`cardio de "${w?.name}"`);
  }
  for (const wtext of Array.isArray(plan?.warnings) ? plan.warnings : []) {
    if (INTERNAL_JARGON.test(stripAccents(String(wtext)))) jargon.push("warnings");
  }
  if (tooManySets.length > 0) {
    blocking.push(`Máximo de ${ALEX_MAX_SETS_PER_EXERCISE} séries por exercício; divida o volume em mais de um exercício do mesmo grupo: ${[...new Set(tooManySets)].slice(0, 6).join("; ")}.`);
  }
  if (jargon.length > 0) {
    blocking.push(`"notes" e "warnings" são lidos pela aluna: só orientação de execução, sem falar em "crédito", "volume indireto" ou contagem de séries (${[...new Set(jargon)].slice(0, 6).join("; ")}).`);
  }

  // 9. Sessão de 30 min: aquecimento de no máximo 3 min.
  if (ctx.sessionDuration === "30min") {
    const short: string[] = [];
    for (const w of plan?.workouts ?? []) {
      const raw = String(w?.warmup?.duration ?? "");
      const nums = (raw.match(/\d+/g) ?? []).map(Number);
      const ok = /min/i.test(raw) && nums.length > 0 && Math.min(...nums) >= 1 && Math.max(...nums) <= ALEX_WARMUP_MAX_MINUTES_30;
      if (!ok) short.push(`${w?.name} (${raw || "sem duração"})`);
    }
    if (short.length > 0) {
      blocking.push(`Aquecimento de no máximo 3 min na sessão de 30 min ("duration": "3 min"): ${[...new Set(short)].slice(0, 6).join("; ")}.`);
    }
  }

  // 13. Dia com dois ou mais exercícios de posteriores: um deles é flexora (mesa ou cadeira), nunca dois stiffs (Alex, 29/11).
  const hasCurlInCatalog = [...ctx.catalogNames].some((n) => stripAccents(n).includes("flexora"));
  if (hasCurlInCatalog) {
    const noCurl: string[] = [];
    for (const w of plan?.workouts ?? []) {
      const hams = (w?.exercises ?? []).filter((ex: { name?: string; muscleGroup?: string; sets?: number }) => {
        const key = String(ex?.name ?? "").toLowerCase().trim();
        return (Number(ex?.sets) || 0) > 0 && normalizeMuscle(ctx.catalogGroups?.get(key) ?? ex?.muscleGroup) === "hamstrings";
      });
      if (hams.length >= 2 && !hams.some((ex: { name?: string }) => stripAccents(String(ex?.name ?? "")).includes("flexora"))) {
        noCurl.push(String(w?.name));
      }
    }
    if (noCurl.length > 0) {
      blocking.push(`Dia com dois exercícios de posteriores precisa de uma flexora (mesa ou cadeira flexora) no lugar de um dos stiffs: ${[...new Set(noCurl)].slice(0, 6).join("; ")}. Para o glúteo continuar em 10, use stiff + agachamento búlgaro (ou série direta de glúteo).`);
    }
  }

  // 14. Iniciante: exercício simples e estável, sem búlgaro nem afundo, e a mesma rotina nos dias do mesmo tipo (Alex, 29/11).
  if (ctx.experienceLevel === "beginner") {
    const unstable: string[] = [];
    const byType = new Map<string, Set<string>>();
    for (const w of plan?.workouts ?? []) {
      const names = (w?.exercises ?? []).map((ex: { name?: string }) => String(ex?.name ?? ""));
      for (const n of names) if (ALEX_BEGINNER_FORBIDDEN.test(stripAccents(n))) unstable.push(n);
      const type = stripAccents(String(w?.name ?? "")).replace(/\s+[a-d]$/, "").trim();
      const signature = names.map((n: string) => n.toLowerCase().trim()).sort().join("|");
      if (!byType.has(type)) byType.set(type, new Set());
      byType.get(type)!.add(signature);
    }
    if (unstable.length > 0) {
      blocking.push(`Iniciante não faz búlgaro, afundo nem unilateral; troque por exercício simples e estável (leg press, agachamento guiado, cadeira extensora): ${[...new Set(unstable)].slice(0, 6).join("; ")}.`);
    }
    const varied = [...byType.entries()].filter(([, v]) => v.size > 1).map(([k]) => k);
    if (varied.length > 0) notes.push(`Iniciante com rotinas diferentes no mesmo tipo de dia (${varied.join(", ")}): o combinado é repetir a mesma rotina.`);
  }

  if (volume.unknownGroups.length > 0) {
    notes.push(`Grupos musculares não reconhecidos na contagem: ${[...new Set(volume.unknownGroups)].join(", ")}.`);
  }

  return { blocking, notes, volume };
}

/** Feedback para a nova tentativa da IA. */
// ═══════════════════════════════════════════════════════════════════════════════
//  CONSERTO DETERMINÍSTICO
//  A IA erra a conta das séries e uma nova geração leva 40–130 s. O que é só aritmética
//  (séries por exercício, por sessão, mínimos por grupo, puxar × empurrar, glúteo por crédito,
//  flexora, reserva, repetições, aquecimento) é consertado aqui, sem nova geração.
//  Não inventa exercício: só usa nomes do catálogo filtrado da aluna.
// ═══════════════════════════════════════════════════════════════════════════════
// Ordem de preferência quando o conserto escolhe sozinho um exercício: máquina e cabo antes de peso livre.
function machineRank(plain: string): number {
  if (/(maquina|leg press|cadeira|mesa|hack|smith)/.test(plain)) return 0;
  if (/(polia|cabo|cross|puxada|remada sentad)/.test(plain)) return 1;
  return 2;
}

export interface AlexRepairResult {
  // deno-lint-ignore no-explicit-any
  plan: any;
  changes: string[];
}

// deno-lint-ignore no-explicit-any
export function repairAlexPlan(inputPlan: any, ctx: AlexCheckContext): AlexRepairResult {
  // deno-lint-ignore no-explicit-any
  const plan: any = JSON.parse(JSON.stringify(inputPlan ?? {}));
  const changes: string[] = [];
  // deno-lint-ignore no-explicit-any
  const workouts: any[] = Array.isArray(plan?.workouts) ? plan.workouts : [];
  const strict = ctx.goal === "hypertrophy";
  const beginner = ctx.experienceLevel === "beginner";
  const key = (name: unknown) => String(name ?? "").toLowerCase().trim();
  // deno-lint-ignore no-explicit-any
  const groupOf = (ex: any): MuscleKey | null => effectiveGroup(ex?.name, ctx.catalogGroups?.get(key(ex?.name)) ?? ex?.muscleGroup);
  // deno-lint-ignore no-explicit-any
  const setsOf = (ex: any) => Number(ex?.sets) || 0;
  // deno-lint-ignore no-explicit-any
  const totalOf = (w: any) => (w?.exercises ?? []).reduce((sum: number, ex: any) => sum + setsOf(ex), 0);
  const catalogEntries = [...ctx.catalogNames].map((lower) => ({
    lower,
    plain: stripAccents(lower),
    name: ctx.catalogOriginalNames?.get(lower) ?? lower,
    group: effectiveGroup(lower, ctx.catalogGroups?.get(lower)),
    groupLabel: ctx.catalogGroups?.get(lower),
    equipment: ctx.catalogEquipment?.get(lower),
  }));

  const KEEP = new Set(["order", "name", "equipment", "muscleGroup", "sets", "reps", "rest", "intensity", "notes", "isCompound", "alternatives"]);
  /** Depois de trocar o nome: só ficam os campos do formato padrão; nada específico do exercício anterior. */
  // deno-lint-ignore no-explicit-any
  const cleanSwapped = (ex: any) => {
    for (const k of Object.keys(ex)) if (!KEEP.has(k)) delete ex[k];
    ex.alternatives = [];
    const top = maxReps(ex?.reps);
    if (top === null || top > ALEX_MAX_REPS_HYPERTROPHY) ex.reps = "10-12";
    const reserve = minReserve(ex?.intensity);
    if (reserve === null || reserve < 2) ex.intensity = "2-3 RR";
  };
  /** Exercício novo, montado do catálogo (não herda nada do vizinho além do descanso). */
  // deno-lint-ignore no-explicit-any
  const fromCatalog = (entry: { name: string; groupLabel?: string; equipment?: string }, sets: number, notes: string, neighbor: any) => ({
    order: 0,
    name: entry.name,
    equipment: entry.equipment ?? "",
    muscleGroup: entry.groupLabel ?? "",
    sets,
    reps: "10-12",
    rest: typeof neighbor?.rest === "string" ? neighbor.rest : "60s",
    intensity: "2-3 RR",
    notes,
    isCompound: false,
    alternatives: [],
  });

  // A0. Iniciante: búlgaro/afundo vira exercício estável do mesmo grupo (leg press primeiro).
  if (beginner) {
    for (const w of workouts) {
      // deno-lint-ignore no-explicit-any
      const exs: any[] = w?.exercises ?? [];
      for (const ex of exs) {
        if (!ALEX_BEGINNER_FORBIDDEN.test(stripAccents(key(ex?.name)))) continue;
        const g = groupOf(ex);
        const used = new Set(exs.map((e) => key(e?.name)));
        const options = catalogEntries.filter((c) => c.group === g && !used.has(c.lower) && !ALEX_BEGINNER_FORBIDDEN.test(c.plain) && !/unilat/.test(c.plain));
        const pick = options.find((c) => c.plain.includes("leg press")) ?? options.find((c) => /(maquina|smith|cadeira|guiado)/.test(c.plain)) ?? options[0];
        if (!pick) continue;
        changes.push(`${w.name}: ${ex.name} → ${pick.name} (iniciante)`);
        ex.name = pick.name;
        if (pick.groupLabel) ex.muscleGroup = pick.groupLabel;
        if (pick.equipment) ex.equipment = pick.equipment;
        ex.notes = "Movimento controlado, amplitude completa, sem trancar a respiração.";
        ex.alternatives = [];
        cleanSwapped(ex);
      }
    }
  }

  // A. Limites por exercício: séries, repetições, reserva.
  for (const w of workouts) {
    for (const ex of w?.exercises ?? []) {
      if (setsOf(ex) > ALEX_MAX_SETS_PER_EXERCISE) {
        changes.push(`${ex.name}: ${ex.sets} → ${ALEX_MAX_SETS_PER_EXERCISE} séries`);
        ex.sets = ALEX_MAX_SETS_PER_EXERCISE;
      }
      const g = groupOf(ex);
      const top = maxReps(ex?.reps);
      if (strict && g && !NO_REP_CAP.has(g) && top !== null && top > ALEX_MAX_REPS_HYPERTROPHY) {
        changes.push(`${ex.name}: repetições ${ex.reps} → 12-15`);
        ex.reps = "12-15";
      }
      const reserve = minReserve(ex?.intensity);
      if (reserve !== null && reserve < 2) {
        changes.push(`${ex.name}: intensidade ${ex.intensity} → 2-3 RR`);
        ex.intensity = "2-3 RR";
      }
    }
    if (ctx.sessionDuration === "30min" && w?.warmup && typeof w.warmup === "object") {
      const raw = String(w.warmup.duration ?? "");
      const nums = (raw.match(/\d+/g) ?? []).map(Number);
      const ok = /min/i.test(raw) && nums.length > 0 && Math.min(...nums) >= 1 && Math.max(...nums) <= ALEX_WARMUP_MAX_MINUTES_30;
      if (!ok) {
        changes.push(`${w.name}: aquecimento "${raw}" → 3 min`);
        w.warmup.duration = "3 min";
      }
    }
  }

  const runCurl = () => {
  // B. Dia com dois exercícios de posteriores sem flexora: o último vira flexora do catálogo.
  const curls = catalogEntries.filter((c) => c.group === "hamstrings" && c.plain.includes("flexora") && !/unilat/.test(c.plain));
  if (curls.length > 0) {
    let turn = 0;
    for (const w of workouts) {
      // deno-lint-ignore no-explicit-any
      const hams = (w?.exercises ?? []).filter((ex: any) => setsOf(ex) > 0 && groupOf(ex) === "hamstrings");
      // deno-lint-ignore no-explicit-any
      if (hams.length >= 2 && !hams.some((ex: any) => stripAccents(String(ex?.name)).includes("flexora"))) {
        const target = hams[hams.length - 1];
        const pick = curls[turn++ % curls.length];
        changes.push(`${w.name}: ${target.name} → ${pick.name}`);
        target.name = pick.name;
        if (pick.groupLabel) target.muscleGroup = pick.groupLabel;
        if (pick.equipment) target.equipment = pick.equipment;
        target.isCompound = false;
        target.notes = "Movimento controlado, sem tirar o quadril do apoio.";
        cleanSwapped(target);
        target.alternatives = curls.filter((c) => c.name !== pick.name).map((c) => c.name).slice(0, 2);
      }
    }
  }

  };
  runCurl();

  if (!strict) return { plan, changes };

  const weeklyCapacity = ctx.maxSetsPerSession * ctx.trainingDaysCount;
  const coreMin = coreMinimumFor(weeklyCapacity, beginner ? ALEX_BEGINNER_DIRECT_GLUTE_SETS : 0);
  const pushMin = ctx.chestIsPriority ? 1.0 : ALEX_PULL_PUSH_MIN;
  const directMin = (g: MuscleKey, chest: number): number => {
    if (g === "back") return Math.max(coreMin === null ? 0 : ALEX_LARGE_MIN, Math.ceil(chest * pushMin));
    if (coreMin === null) return 0; // os mínimos não cabem na semana: só puxar × empurrar é consertado
    if (g === "core") return coreMin;
    if (g === "calves") return ALEX_MEDIUM_SMALL_MIN;
    if (g === "chest" || g === "quadriceps" || g === "hamstrings") return ALEX_LARGE_MIN;
    return 0;
  };
  const DIRECT_GROUPS: MuscleKey[] = ["chest", "quadriceps", "hamstrings", "back", "core", "calves"];
  const count = () => countVolumeWithCredits(plan, ctx.catalogGroups);
  /** Quanto o grupo pode ceder sem ficar abaixo do próprio mínimo (direto ou com crédito). */
  const surplus = (g: MuscleKey, v: VolumeCount): number => {
    if (DIRECT_GROUPS.includes(g)) return v.direct[g] - directMin(g, v.direct.chest);
    if (g === "glutes") return v.credited.glutes - ALEX_LARGE_MIN;
    if (g === "scapular_belt") return Math.max(v.rowSets - ALEX_MIN_ROW_SETS, v.direct.scapular_belt - ALEX_MEDIUM_SMALL_MIN);
    return v.credited[g] - ALEX_MEDIUM_SMALL_MIN;
  };
  // deno-lint-ignore no-explicit-any
  const donorIn = (w: any, v: VolumeCount, except: MuscleKey): any | null => {
    // deno-lint-ignore no-explicit-any
    let best: any | null = null;
    let bestSurplus = 0;
    for (const ex of w?.exercises ?? []) {
      const g = groupOf(ex);
      if (!g || g === except || setsOf(ex) <= 2) continue;
      // tirar 1 série do exercício não pode derrubar quem recebe crédito dele
      const credits = creditsFor(String(ex?.name ?? ""), g);
      if (credits.some((c) => surplus(c, v) <= 0)) continue;
      const sp = surplus(g, v);
      if (sp > bestSurplus || (sp === bestSurplus && sp > 0 && best && setsOf(ex) > setsOf(best))) {
        best = ex;
        bestSurplus = sp;
      }
    }
    return bestSurplus > 0 ? best : null;
  };

  // C. Sessão acima do máximo: tira de quem tem sobra na semana.
  for (const w of workouts) {
    let guard = 0;
    while (totalOf(w) > ctx.maxSetsPerSession && guard++ < 40) {
      const v = count();
      // deno-lint-ignore no-explicit-any
      const donor = donorIn(w, v, "__none__" as MuscleKey) ?? [...(w?.exercises ?? [])].sort((a: any, b: any) => setsOf(b) - setsOf(a)).find((ex: any) => setsOf(ex) > 2);
      if (!donor) break;
      donor.sets = setsOf(donor) - 1;
      changes.push(`${w.name}: ${donor.name} −1 série (sessão acima do máximo)`);
    }
  }

  /** Dia com posteriores e sem stiff: um exercício de posteriores vira stiff (dá crédito para o glúteo). */
  const convertToStiff = (why: string): boolean => {
    const stiff = catalogEntries.filter((c) => c.group === "hamstrings" && c.plain.includes("stiff") && !/unilat/.test(c.plain))
      .sort((a, b) => Number(b.plain.includes("halter")) - Number(a.plain.includes("halter")))[0];
    if (!stiff) return false;
    for (const w of workouts) {
      // deno-lint-ignore no-explicit-any
      const hams: any[] = (w?.exercises ?? []).filter((ex: any) => groupOf(ex) === "hamstrings" && setsOf(ex) > 0);
      if (hams.length === 0 || hams.some((ex) => stripAccents(String(ex?.name)).includes("stiff"))) continue;
      const target = hams.find((ex) => !stripAccents(String(ex?.name)).includes("flexora")) ?? hams[0];
      changes.push(`${w.name}: ${target.name} → ${stiff.name} (${why})`);
      target.name = stiff.name;
      if (stiff.groupLabel) target.muscleGroup = stiff.groupLabel;
      if (stiff.equipment) target.equipment = stiff.equipment;
      target.isCompound = true;
      target.notes = "Joelhos levemente flexionados, coluna reta; leve o quadril para trás e suba contraindo o glúteo.";
      target.alternatives = [];
      cleanSwapped(target);
      return true;
    }
    return false;
  };

  const runMinimums = () => {
  // D. Mínimos diretos e puxar × empurrar.
  const stuck = new Set<MuscleKey>();
  for (let guard = 0; guard < 120; guard++) {
    const v = count();
    const lacking = DIRECT_GROUPS.find((g) => !stuck.has(g) && v.direct[g] < directMin(g, v.direct.chest));
    if (!lacking) break;
    let done = false;
    // 1) sessão com espaço
    for (const w of workouts) {
      if (totalOf(w) >= ctx.maxSetsPerSession) continue;
      // deno-lint-ignore no-explicit-any
      const target = (w?.exercises ?? []).filter((ex: any) => groupOf(ex) === lacking && setsOf(ex) > 0 && setsOf(ex) < ALEX_MAX_SETS_PER_EXERCISE)
        // deno-lint-ignore no-explicit-any
        .sort((a: any, b: any) => setsOf(a) - setsOf(b))[0];
      if (target) {
        target.sets = setsOf(target) + 1;
        changes.push(`${w.name}: ${target.name} +1 série (${lacking})`);
        done = true;
        break;
      }
    }
    // 2) troca dentro da sessão com quem tem sobra
    if (!done) {
      for (const w of workouts) {
        // deno-lint-ignore no-explicit-any
        const target = (w?.exercises ?? []).filter((ex: any) => groupOf(ex) === lacking && setsOf(ex) > 0 && setsOf(ex) < ALEX_MAX_SETS_PER_EXERCISE)
          // deno-lint-ignore no-explicit-any
          .sort((a: any, b: any) => setsOf(a) - setsOf(b))[0];
        const donor = target ? donorIn(w, v, lacking) : null;
        if (target && donor) {
          donor.sets = setsOf(donor) - 1;
          target.sets = setsOf(target) + 1;
          changes.push(`${w.name}: ${donor.name} −1, ${target.name} +1 (${lacking})`);
          done = true;
          break;
        }
      }
    }
    // 2b) quadríceps em falta e o dia tem série direta de glúteo: ela vira agachamento búlgaro
    //     (conta para quadríceps e mantém o glúteo pelo crédito). Nunca para iniciante.
    if (!done && lacking === "quadriceps" && !beginner) {
      const bulg = catalogEntries.find((c) => c.group === "quadriceps" && c.plain.includes("bulgaro"));
      if (bulg) {
        for (const w of workouts) {
          // deno-lint-ignore no-explicit-any
          const exs: any[] = w?.exercises ?? [];
          // deno-lint-ignore no-explicit-any
          if (exs.some((ex: any) => stripAccents(String(ex?.name)).includes("bulgaro"))) continue;
          // deno-lint-ignore no-explicit-any
          if (!exs.some((ex: any) => groupOf(ex) === "quadriceps")) continue;
          // deno-lint-ignore no-explicit-any
          const glute = exs.find((ex: any) => groupOf(ex) === "glutes" && setsOf(ex) > 0);
          if (!glute) continue;
          changes.push(`${w.name}: ${glute.name} → ${bulg.name} (quadríceps e glúteo)`);
          glute.name = bulg.name;
          if (bulg.groupLabel) glute.muscleGroup = bulg.groupLabel;
          if (bulg.equipment) glute.equipment = bulg.equipment;
          glute.isCompound = true;
          glute.notes = "Tronco levemente inclinado à frente; desça com controle e suba empurrando o chão com a perna da frente.";
          glute.alternatives = [];
          cleanSwapped(glute);
          done = true;
          break;
        }
      }
    }
    // 2c) nenhum exercício do grupo aceita mais série: entra um segundo exercício do grupo,
    //     tirado das alternativas que a própria IA indicou (e que existem no catálogo).
    if (!done) {
      for (const w of workouts) {
        // deno-lint-ignore no-explicit-any
        const exs: any[] = w?.exercises ?? [];
        // deno-lint-ignore no-explicit-any
        const same = exs.filter((ex: any) => groupOf(ex) === lacking && setsOf(ex) > 0);
        // core entra em qualquer dia; panturrilha só em dia que já tem perna; os demais só onde o grupo já está
        // deno-lint-ignore no-explicit-any
        const hasLegs = exs.some((ex: any) => ["quadriceps", "hamstrings"].includes(String(groupOf(ex))));
        if (same.length === 0 && !(lacking === "core" || (lacking === "calves" && hasLegs))) continue;
        if (exs.length === 0) continue;
        const used = new Set(exs.map((ex) => key(ex?.name)));
        // deno-lint-ignore no-explicit-any
        const altName = same.flatMap((ex: any) => Array.isArray(ex?.alternatives) ? ex.alternatives : [])
          .map((a: unknown) => key(a))
          .find((a: string) => ctx.catalogNames.has(a) && !used.has(a) && normalizeMuscle(ctx.catalogGroups?.get(a)) === lacking
            && !(beginner && /(bulgaro|afundo|unilat)/.test(stripAccents(a))));
        const fallback = altName ? null : catalogEntries
          .filter((c) => c.group === lacking && !used.has(c.lower) && !/unilat/.test(c.plain) && !(beginner && ALEX_BEGINNER_FORBIDDEN.test(c.plain)))
          .sort((a, b) => machineRank(a.plain) - machineRank(b.plain))[0];
        const chosen = altName ?? fallback?.lower;
        if (!chosen) continue;
        const room = ctx.maxSetsPerSession - totalOf(w);
        let sets = Math.min(2, room);
        if (sets < 2) {
          // abre espaço com quem tem sobra
          for (let i = sets; i < 2; i++) {
            const donor = donorIn(w, count(), lacking);
            if (!donor) break;
            donor.sets = setsOf(donor) - 1;
            changes.push(`${w.name}: ${donor.name} −1 série (abre espaço para ${lacking})`);
            sets++;
          }
        }
        if (sets < 2) continue; // exercício novo com 1 série só não entra
        const entry = catalogEntries.find((c) => c.lower === chosen)!;
        const model = same[same.length - 1] ?? exs[exs.length - 1];
        const position = exs.indexOf(model) + 1;
        exs.splice(position, 0, fromCatalog(entry, sets, "Movimento controlado, amplitude completa, sem trancar a respiração.", model));
        exs.forEach((ex, i) => { ex.order = i + 1; });
        changes.push(`${w.name}: entra ${entry.name} com ${sets} série(s) (${lacking})`);
        done = true;
        break;
      }
    }
    // 3) costas não alcança 1,2 × peito: reduz o peito até o mínimo dele
    if (!done && lacking === "back" && v.direct.chest > (coreMin === null ? 2 : ALEX_LARGE_MIN)) {
      // deno-lint-ignore no-explicit-any
      const chestEx = workouts.flatMap((w) => (w?.exercises ?? []).map((ex: any) => ({ w, ex })))
        .filter(({ ex }) => groupOf(ex) === "chest" && setsOf(ex) > 2)
        .sort((a, b) => setsOf(b.ex) - setsOf(a.ex))[0];
      if (chestEx) {
        chestEx.ex.sets = setsOf(chestEx.ex) - 1;
        changes.push(`${chestEx.w.name}: ${chestEx.ex.name} −1 série (puxar acima de empurrar)`);
        done = true;
      }
    }
    // sem doador: se há série direta de glúteo, um stiff a mais dá crédito e libera essas séries
    if (!done && v.direct.glutes > 0) done = convertToStiff("libera série de glúteo");
    // último recurso: sai um exercício curto (até 2 séries) de um grupo que continua acima do mínimo sem ele
    if (!done) {
      const now = count();
      outer: for (const w of workouts) {
        // deno-lint-ignore no-explicit-any
        const exs: any[] = w?.exercises ?? [];
        // só vale se a sessão tem quem receber as séries
        // deno-lint-ignore no-explicit-any
        if (!exs.some((ex: any) => groupOf(ex) === lacking && setsOf(ex) > 0 && setsOf(ex) < ALEX_MAX_SETS_PER_EXERCISE)) continue;
        for (const ex of exs) {
          const g = groupOf(ex);
          const n = setsOf(ex);
          if (!g || g === lacking || n < 1 || n > 2) continue;
          if (surplus(g, now) < n) continue;
          if (creditsFor(String(ex?.name ?? ""), g).some((c) => surplus(c, now) < n)) continue;
          exs.splice(exs.indexOf(ex), 1);
          exs.forEach((e, i) => { e.order = i + 1; });
          changes.push(`${w.name}: sai ${ex.name} (${n} série(s)); o grupo segue acima do mínimo`);
          done = true;
          break outer;
        }
      }
    }
    if (!done) stuck.add(lacking);
  }

  };

  const runGlutes = () => {
  // E. Glúteo abaixo de 10 com crédito.
  if (coreMin !== null) {
    const bulgarian = catalogEntries.find((c) => c.group === "quadriceps" && c.plain.includes("bulgaro"));
    for (let guard = 0; guard < 20 && count().credited.glutes < ALEX_LARGE_MIN; guard++) {
      let done = false;
      if (!beginner && bulgarian) {
        // troca um exercício de quadríceps que não abre a sessão por agachamento búlgaro
        for (const w of workouts) {
          // deno-lint-ignore no-explicit-any
          const exs: any[] = w?.exercises ?? [];
          // deno-lint-ignore no-explicit-any
          if (exs.some((ex: any) => stripAccents(String(ex?.name)).includes("bulgaro"))) continue;
          // deno-lint-ignore no-explicit-any
          const quads = exs.filter((ex: any) => groupOf(ex) === "quadriceps" && setsOf(ex) > 0 && creditsFor(String(ex?.name), "quadriceps").length === 0);
          if (quads.length < 2) continue;
          const target = quads[quads.length - 1];
          changes.push(`${w.name}: ${target.name} → ${bulgarian.name} (glúteo)`);
          target.name = bulgarian.name;
          if (bulgarian.groupLabel) target.muscleGroup = bulgarian.groupLabel;
          if (bulgarian.equipment) target.equipment = bulgarian.equipment;
          target.isCompound = true;
          target.notes = "Tronco levemente inclinado à frente; desça com controle e suba empurrando o chão com a perna da frente.";
          target.alternatives = [];
          cleanSwapped(target);
          done = true;
          break;
        }
      }
      if (!done) {
        // série direta de glúteo que já está no plano
        const v = count();
        for (const w of workouts) {
          // deno-lint-ignore no-explicit-any
          const target = (w?.exercises ?? []).find((ex: any) => groupOf(ex) === "glutes" && setsOf(ex) > 0 && setsOf(ex) < ALEX_MAX_SETS_PER_EXERCISE);
          if (!target) continue;
          if (totalOf(w) < ctx.maxSetsPerSession) {
            target.sets = setsOf(target) + 1;
            changes.push(`${w.name}: ${target.name} +1 série (glúteo)`);
            done = true;
            break;
          }
          const donor = donorIn(w, v, "glutes");
          if (donor) {
            donor.sets = setsOf(donor) - 1;
            target.sets = setsOf(target) + 1;
            changes.push(`${w.name}: ${donor.name} −1, ${target.name} +1 (glúteo)`);
            done = true;
            break;
          }
        }
      }
      if (!done) done = convertToStiff("glúteo");
      if (!done) {
        // nenhum exercício direto de glúteo no plano: entra um do catálogo (máquina primeiro)
        const v = count();
        for (const w of [...workouts].sort((a, b) => totalOf(a) - totalOf(b))) {
          // deno-lint-ignore no-explicit-any
          const exs: any[] = w?.exercises ?? [];
          if (exs.some((ex) => groupOf(ex) === "glutes" && setsOf(ex) > 0)) continue;
          const used = new Set(exs.map((ex) => key(ex?.name)));
          const entry = catalogEntries
            .filter((c) => c.group === "glutes" && !used.has(c.lower) && !/unilat/.test(c.plain) && !(beginner && ALEX_BEGINNER_FORBIDDEN.test(c.plain)))
            .sort((a, b) => machineRank(a.plain) - machineRank(b.plain))[0];
          if (!entry) break;
          let sets = Math.min(2, ctx.maxSetsPerSession - totalOf(w));
          for (let i = Math.max(sets, 0); i < 2; i++) {
            const donor = donorIn(w, count(), "glutes");
            if (!donor) break;
            donor.sets = setsOf(donor) - 1;
            changes.push(`${w.name}: ${donor.name} −1 série (abre espaço para glúteo)`);
            sets = Math.max(sets, 0) + 1;
          }
          if (sets < 2) continue; // exercício novo com 1 série só não entra
          // deno-lint-ignore no-explicit-any
          const lowerEx = [...exs].reverse().find((ex: any) => ["hamstrings", "quadriceps"].includes(String(groupOf(ex))));
          const model = lowerEx ?? exs[exs.length - 1] ?? {};
          exs.splice(exs.indexOf(model) + 1, 0, fromCatalog(entry, sets, "Suba contraindo o glúteo e desça com controle, sem arquear a lombar.", model));
          exs.forEach((ex, i) => { ex.order = i + 1; });
          changes.push(`${w.name}: entra ${entry.name} com ${sets} série(s) (glúteo)`);
          done = true;
          break;
        }
        void v;
      }
      if (!done) break;
    }
  }

  };

  // Os mínimos primeiro; o glúteo pode liberar espaço (flexora → stiff dá crédito), então os mínimos rodam de novo.
  runMinimums();
  runGlutes();
  runMinimums();
  runCurl(); // o conserto pode ter posto um segundo exercício de posteriores no dia

  return { plan, changes };
}

export function buildRetryMessage(blocking: string[]): string {
  return [
    "O plano anterior foi REPROVADO pela conferência automática do treinador. Corrija TODOS os pontos abaixo e devolva o plano COMPLETO em JSON, no mesmo formato:",
    ...blocking.map((b, i) => `${i + 1}. ${b}`),
    "Não mude o que já estava certo. Use apenas nomes EXATOS do catálogo.",
  ].join("\n");
}

/**
 * Progressão de 8 semanas = 2 ciclos de 4 semanas (A3, A4, D7, D8). Determinística: vem do código, não da IA.
 */
export function buildAlexProgressionPlan(experienceLevel: string | null): Record<string, string> {
  const beginner = experienceLevel === "beginner" || !experienceLevel;
  const cycle1 = beginner
    ? {
      week1: "Ciclo 1, semana 1 (base): uma série a menos em cada exercício. 8 a 12 repetições. Pare quando ainda faria 2 ou 3 com a mesma técnica. Anote, em cada série, as repetições feitas e quantas ainda faria.",
      week2: "Ciclo 1, semana 2 (base): todas as séries. 8 a 12 repetições, parando quando ainda faria 2 ou 3. A carga sai do que você anotou: bateu o topo da faixa com essa sobra, sobe o menor degrau.",
      week3: "Ciclo 1, semana 3 (base): mesmos exercícios. Continue parando com 2 ou 3 de sobra e subindo a carga pelo que anotou.",
      week4: "Ciclo 1, semana 4 (base): mesmos exercícios, ainda com 2 ou 3 de sobra. Revisão do treinador com o que você anotou.",
    }
    : {
      week1: "Ciclo 1, semana 1 (calibragem): uma série a menos em cada exercício. Pare quando ainda faria 2 ou 3 com a mesma técnica. Anote, em cada série, as repetições feitas e quantas ainda faria.",
      week2: "Ciclo 1, semana 2 (consolidação): todas as séries. Pare quando ainda faria 2. A carga sai do que você anotou: bateu o topo da faixa com essa sobra, sobe o menor degrau (até ~5%).",
      week3: "Ciclo 1, semana 3 (intensificação): pare quando ainda faria 1 ou 2.",
      week4: "Ciclo 1, semana 4 (choque controlado): em máquina, cabo e exercício isolado, pare quando ainda faria 1. Em agachamento, terra romeno e supino com barra ou halter, pare quando ainda faria 1 ou 2. Nunca até a falha. Revisão do treinador com o que você anotou.",
    };
  return {
    ...cycle1,
    week5: "Ciclo 2, semana 5 (calibragem): o treinador pode trocar exercícios pela mesma família (outro implemento ou ângulo). Uma série a menos. Pare quando ainda faria 2 ou 3. Anote cada série.",
    week6: "Ciclo 2, semana 6 (consolidação): todas as séries. Pare quando ainda faria 2. Suba a carga pelo que anotou.",
    week7: "Ciclo 2, semana 7 (intensificação): pare quando ainda faria 1 ou 2.",
    week8: "Ciclo 2, semana 8 (choque controlado): máquina, cabo e isolado com 1 de sobra; agachamento, terra romeno e supino livres com 1 ou 2. Nunca até a falha.",
  };
}

export const ALEX_PROGRESSION_RULES: string[] = [
  "8 semanas = 2 ciclos de 4 semanas. Sem semana de deload e sem treino até a falha.",
  "Semana 1: calibragem (uma série a menos), reserva 2–3",
  "Semana 2: consolidação, reserva 2",
  "Semana 3: intensificação, reserva 1–2",
  "Semana 4: choque controlado: máquina/cabo/isolado reserva 1; multiarticular livre reserva 1–2",
  "Progressão: bateu o topo da faixa com a reserva certa → sobe o menor degrau (até ~5%); degrau acima de 10% → primeiro sobe repetições",
];

export const ALEX_RULES_PROMPT = `
═══════════════════════════════════════════════════════════════════════════════
     REGRAS DO TREINADOR RESPONSÁVEL (ALEX GRIEBELER) — PREVALECEM SOBRE TUDO
═══════════════════════════════════════════════════════════════════════════════
Se qualquer regra mais abaixo contradisser esta seção, vale ESTA seção.
O plano passa por uma conferência automática que REPROVA o que violar os pontos abaixo.

1. OBJETIVO HIPERTROFIA (ganho de massa) — volume semanal por grupo:
   - Peito, costas, quadríceps, posteriores e core: MÍNIMO 10 séries por semana em exercícios em que o grupo é o PRINCIPAL. Máximo 20.
   - Glúteo: mínimo 10, e CONTA crédito: cada série de búlgaro, leg press unilateral ou stiff conta 1 para glúteo.
   - Ombros, bíceps e tríceps: mínimo 6, contando crédito: supino e flexão contam 1 para tríceps e 1 para ombro; remada e puxada contam 1 para bíceps.
   - Cintura escapular: pelo menos 6 séries de REMADA na semana (a remada dá o crédito) ou 6 séries diretas.
   - Panturrilha: mínimo 6 séries diretas.
   - Não precisa de série isolada para fechar o que o crédito já fecha. Use o espaço que sobra nos grupos grandes.
   - Repetições: faixas 6–8, 8–12 ou 12–15. NUNCA acima de 15 (exceto core e panturrilha).
2. PUXAR ACIMA DE EMPURRAR: séries de costas = 1,2 a 1,4 × as séries de peito (ex.: peito 10 → costas 12 a 14). Se o peito for prioridade da aluna, costas pelo menos igual ao peito.
3. SÉRIES POR SESSÃO: o máximo do tempo dela (informado no prompt) é LIMITE DURO, contando core. Acima disso o plano é reprovado.
4. CATÁLOGO: use SOMENTE nomes EXATOS da lista de exercícios enviada. Nome fora da lista reprova o plano.
5. INTENSIDADE ("intensity") de cada exercício = a da SEMANA 1: "2-3 RR". NUNCA prescrever falha, drop set, rest-pause nem método até a falha.
   ÚNICA EXCEÇÃO: aluna INTERMEDIÁRIA ou AVANÇADA em sessão de 30 MIN pode ter DROP SET ou MYO-REPS (até a falha) SÓ NA ÚLTIMA SÉRIE de exercício em MÁQUINA ou CABO (equipamento do catálogo). Escreva em "notes" EXATAMENTE começando com "Última série:" (ex.: "Última série: drop set"). Sem a palavra "Última série", o plano é reprovado. Nunca em peso livre, nunca rest-pause, nunca para iniciante.
6. PROGRESSÃO: 8 semanas = 2 ciclos de 4 semanas (calibragem, consolidação, intensificação, choque controlado). NÃO existe semana de deload nem "pico perto da falha". O campo progressionPlan será preenchido pelo sistema; você pode deixá-lo com textos curtos.
7. INICIANTE — menos variação e menos complexidade: 8–12 repetições, exercício estável (máquina, cabo, halter apoiado), sem salto, sem unilateral complexo (búlgaro, afundo). Os dias do mesmo tipo REPETEM a mesma rotina (mesmos exercícios); a regra 11 NÃO vale para iniciante. O glúteo da iniciante fecha com stiff com halter + série direta em máquina (elevação pélvica na máquina, glúteo na máquina); se as séries não couberem na semana, o core cede (a conferência informa o mínimo).
8. BASE EM PESO LIVRE, máquina como complemento — salvo se a aluna preferir máquinas.
10. NO MÁXIMO 4 SÉRIES POR EXERCÍCIO em uma sessão. Para fechar o volume de um grupo, use dois exercícios (ex.: stiff + flexora; agachamento + búlgaro), nunca 5 séries do mesmo.
11. ROTINAS DIFERENTES (intermediária e avançada): em qualquer frequência semanal, os dias do mesmo tipo NÃO precisam repetir os exercícios. Monte uma rotina por dia (ex. com 4 dias: Superiores A, Inferiores A, Superiores B, Inferiores B) com os mesmos grupos e padrões; prefira variar o exercício pela mesma família, ângulo ou implemento, mas um exercício pode se repetir quando for a melhor opção do catálogo. Isto prevalece sobre qualquer trecho de "rotina fixa" ou "exercícios idênticos" mais abaixo.
13. POSTERIORES: no dia em que houver dois exercícios de posteriores, um deles é FLEXORA (mesa flexora ou cadeira flexora); o outro costuma ser dobrar o quadril (stiff), salvo restrição de saúde da aluna. NUNCA dois stiffs na mesma sessão. Como a flexora não conta para glúteo, feche o glúteo com o que houver no catálogo: stiff + agachamento búlgaro ou leg press unilateral (intermediária/avançada), ou série direta de glúteo em máquina (iniciante, ou quando não houver búlgaro).
12. "notes" e "warnings" SÃO LIDOS PELA ALUNA: escreva só orientação de execução e segurança, em linguagem simples. NUNCA escreva "crédito", "volume indireto", contagem de séries por grupo nem justificativa de prescrição.
9. SESSÃO DE 30 MIN (modelo Time Efficient da Fabrik) — hipertrofia É possível; a frequência fecha o volume:
   - Aluna treinada: pode usar drop set ou myo-reps na última série de máquina/cabo (regra 5) para ganhar volume efetivo no pouco tempo.
   - Aquecimento curto (no máximo 3 min). Parte principal em PARES A1/A2 (superset agonista–antagonista, ex.: empurrar + puxar, joelho + quadril), descanso 60–90 s no par principal e 45–60 s nos auxiliares.
   - Cada sessão com pelo menos 3 padrões (agachar, dobrar o quadril, empurrar, puxar, afundo, carregar); a semana cobre os 6 (iniciante: sem afundo; cobre os outros).
   - Priorize os grupos grandes e os exercícios que dão crédito (supino/flexão, remada/puxada, búlgaro, stiff) para fechar ombro, braço, glúteo e cintura escapular sem série isolada.
   - Aquecimento: "duration" de no máximo 3 min (ex.: "3 min"); acima de 3 reprova.
   - Conta da semana: peito 10 + costas 12 + quadríceps 10 + posteriores 10 + core 10 + panturrilha 6 = 58 séries diretas. Glúteo, ombro, bíceps, tríceps e cintura escapular fecham por CRÉDITO, sem gastar série.
   - Com 4 dias × 15 séries = 60, TODOS os mínimos cabem e são OBRIGATÓRIOS. Exemplo que fecha em 4 dias, com 4 rotinas diferentes: Superiores A (puxada 3, supino reto 3, remada 3, supino inclinado 2, core 3 = 14); Inferiores A (agachamento 3, stiff com barra 3, agachamento búlgaro 2, mesa flexora 2, panturrilha 3, core 2 = 15); Superiores B (outra remada 3, supino em máquina ou halter 3, outra puxada 3, outro exercício de peito 2, core 3 = 14); Inferiores B (leg press 3, stiff com halter 3, agachamento búlgaro 2, cadeira flexora 2, panturrilha 3, core 2 = 15). Glúteo fecha 10 com stiff (6) + búlgaro (4), ou com série direta de glúteo (elevação pélvica). Distribuição livre: não precisa ser 5 exercícios × 3 séries.
   - Se dias × máximo de séries der de 54 a 57, todos os mínimos continuam obrigatórios e só o core cede: core = 10 − o que falta para 58.
   - Abaixo de 54 séries na semana, monte o maior volume que cabe no limite, distribuído na semana; o treinador revisa.
`;
