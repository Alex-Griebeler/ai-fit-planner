import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { z } from "https://deno.land/x/zod@v3.22.4/mod.ts";
import { PROGRAM_RULES_VERSION, programInputRecord, programMessage } from "./program.ts";
import {
  ALEX_MAX_ATTEMPTS,
  ALEX_PROGRESSION_RULES,
  ALEX_RULES_PROMPT,
  type AlexCheckResult,
  applyAlexGoalRule,
  buildAlexProgressionPlan,
  buildRetryMessage,
  repairAlexPlan,
  checkAlexRules,
} from "./alex_rules.ts";

const DEFAULT_FALLBACK_ORIGIN = "https://smartfit-starter.lovable.app";
const LOVABLE_SUFFIXES = [".lovable.dev", ".lovable.app", ".lovableproject.com"];
const ENV_ORIGIN_KEYS = ["APP_ORIGIN", "SITE_URL", "WEB_URL", "CUSTOM_DOMAIN", "ALLOWED_ORIGINS"];

function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function buildAllowedOrigins(): string[] {
  const baseOrigins = [
    Deno.env.get("SUPABASE_URL") ?? "",
    "http://localhost:5173",
    "http://localhost:8080",
    "https://lovable.dev",
    "https://www.lovable.dev",
  ];

  const envOrigins = ENV_ORIGIN_KEYS.flatMap((key) =>
    (Deno.env.get(key) ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  );

  const normalized = [...baseOrigins, ...envOrigins]
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => (origin.startsWith("*.") ? origin.toLowerCase() : normalizeOrigin(origin)))
    .filter((origin): origin is string => Boolean(origin));

  return [...new Set(normalized)];
}

const ALLOWED_ORIGINS = buildAllowedOrigins();
const DEFAULT_APP_ORIGIN = normalizeOrigin(
  Deno.env.get("APP_ORIGIN")
  ?? Deno.env.get("SITE_URL")
  ?? Deno.env.get("WEB_URL")
  ?? "",
) ?? DEFAULT_FALLBACK_ORIGIN;

function matchesAllowedOrigin(origin: string, allowed: string): boolean {
  if (allowed.startsWith("*.")) {
    return origin.endsWith(allowed.slice(1));
  }
  return origin === allowed;
}

function isAllowedOrigin(origin: string): boolean {
  return ALLOWED_ORIGINS.some((allowed) => matchesAllowedOrigin(origin, allowed))
    || LOVABLE_SUFFIXES.some((suffix) => origin.endsWith(suffix));
}

function getCorsHeaders(origin: string | null): Record<string, string> {
  const normalizedOrigin = origin ? normalizeOrigin(origin) : null;
  const allowedOrigin = normalizedOrigin && isAllowedOrigin(normalizedOrigin)
    ? normalizedOrigin
    : DEFAULT_APP_ORIGIN;

  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Credentials": "true",
    "Vary": "Origin",
  };
}

const VALID_TRAINING_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const GOAL_VALUES = ["weight_loss", "hypertrophy", "health", "performance"] as const;

function normalizeGoals(
  goal: string | null | undefined,
  goals: string[] | null | undefined,
): (typeof GOAL_VALUES)[number][] {
  const deduped = new Set<(typeof GOAL_VALUES)[number]>();

  if (Array.isArray(goals)) {
    for (const item of goals) {
      if ((GOAL_VALUES as readonly string[]).includes(item)) {
        deduped.add(item as (typeof GOAL_VALUES)[number]);
      }
    }
  }

  if (goal && (GOAL_VALUES as readonly string[]).includes(goal)) {
    deduped.add(goal as (typeof GOAL_VALUES)[number]);
  }

  return Array.from(deduped);
}

// Input validation schema with injury areas
const OnboardingSchema = z.object({
  name: z.string().min(2, "Nome deve ter pelo menos 2 caracteres").max(50, "Nome deve ter no máximo 50 caracteres"),
  gender: z.enum(["female", "male", "other"]).nullable(),
  age: z.number().int().min(13, "Idade mínima é 13 anos").max(120, "Idade máxima é 120 anos").nullable(),
  height: z.number().int().min(100, "Altura mínima é 100 cm").max(250, "Altura máxima é 250 cm").nullable(),
  // Allow decimal values (e.g. 72.5kg) to match profile schema and UI.
  weight: z.number().min(30, "Peso mínimo é 30 kg").max(300, "Peso máximo é 300 kg").nullable(),
  goal: z.enum(GOAL_VALUES).nullable(),
  goals: z.array(z.enum(GOAL_VALUES)).max(2).optional().default([]),
  timeframe: z.enum(["3months", "6months", "12months"]).nullable().optional(),
  trainingDays: z
    .array(z.enum(VALID_TRAINING_DAYS))
    .min(1, "Selecione pelo menos 1 dia de treino")
    .max(7)
    .refine((days) => new Set(days).size === days.length, "Dias de treino duplicados não são permitidos"),
  sessionDuration: z.preprocess(
    (value) => value === "60plus" ? "60min" : value,
    z.enum(["30min", "45min", "60min"]).nullable(),
  ),
  exerciseTypes: z.array(z.string().max(20)).max(5),
  includeCardio: z.boolean(),
  cardioTiming: z.enum(["pre_workout", "post_workout", "separate_day", "ai_decides"]).nullable().optional(),
  experienceLevel: z.enum(["beginner", "intermediate", "advanced"]).nullable(),
  splitPreference: z.enum(["fullbody", "push_pull_legs", "hybrid", "no_preference"]).nullable().optional(),
  variationPreference: z.enum(["high", "moderate", "low"]).nullable(),
  bodyAreas: z.array(z.string().max(30)).max(10),
  hasHealthConditions: z.boolean(),
  injuryAreas: z.array(z.enum([
    "shoulder", "lower_back", "cervical",
    "knee", "hip", "ankle_foot"
  ])).max(6).default([]),
  injuryDetails: z.record(
    z.enum(["shoulder", "lower_back", "cervical", "knee", "hip", "ankle_foot"]),
    z.object({
      side: z.enum(["left", "right", "both"]).optional(),
      severity: z.enum(["mild", "moderate", "severe"]).optional(),
      duration: z.enum(["acute", "chronic"]).optional(),
    }).strict(),
  ).optional().default({}),
  healthDescription: z.string().max(500, "Descrição de saúde deve ter no máximo 500 caracteres").optional().default(""),
  sleepHours: z.string().max(10).nullable(),
  stressLevel: z.enum(["low", "moderate", "high"]).nullable(),
}).superRefine((data, ctx) => {
  const normalizedGoals = normalizeGoals(data.goal, data.goals);
  if (normalizedGoals.length < 1) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Selecione pelo menos 1 objetivo",
      path: ["goals"],
    });
  }

  if (data.includeCardio && !data.cardioTiming) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Selecione o timing do cardio quando cardio estiver habilitado",
      path: ["cardioTiming"],
    });
  }

  if (
    data.includeCardio &&
    data.sessionDuration === "30min" &&
    (data.cardioTiming === "pre_workout" || data.cardioTiming === "post_workout")
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Com sessão de 30 minutos, cardio deve ser em dia separado",
      path: ["cardioTiming"],
    });
  }

  if (data.hasHealthConditions) {
    if (!data.injuryAreas || data.injuryAreas.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Selecione ao menos uma região afetada",
        path: ["injuryAreas"],
      });
    }
    if (!data.healthDescription || data.healthDescription.trim().length < 10) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Descreva sua condição/lesão com pelo menos 10 caracteres para gerar um plano seguro.",
        path: ["healthDescription"],
      });
    }
  }
});

type ValidatedUserData = z.infer<typeof OnboardingSchema>;

// Sanitize text for AI prompt to prevent injection
function sanitizeForPrompt(text: string, maxLength: number = 500): string {
  if (!text) return "";
  return text
    .replace(/ignore\s*(all\s*)?(previous|above|prior)\s*(instructions?)?/gi, "")
    .replace(/system\s*:/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxLength);
}

// ═══════════════════════════════════════════════════════════════════════════════
//                   NOVO SISTEMA DE CÁLCULO DE VOLUME (DOCUMENTO TÉCNICO)
// ═══════════════════════════════════════════════════════════════════════════════

interface VolumeRange {
  min: number;
  max: number;
}

interface VolumeRanges {
  large: VolumeRange;   // chest, back, quadriceps, hamstrings, glutes
  medium: VolumeRange;  // shoulders, scapular_belt (cintura escapular)
  small: VolumeRange;   // biceps, triceps, calves, core
}

interface CalculatedVolumeRanges extends VolumeRanges {
  setsPerWorkout: VolumeRange;
  recommendedSplit: string;
  factors: {
    frequency: string;
    goal: string;
    duration: string;
    level: number;
    recovery: number;
    learningContext: number; // Learning Context V2 multiplier (0.85 - 1.15)
  };
}

// Tabela do documento técnico: Volume SEMANAL por FREQUÊNCIA
const FREQUENCY_VOLUME_RANGES: Record<string, VolumeRange> = {
  "1":   { min: 4, max: 10 },   // Full Body único (subótimo)
  "2":   { min: 4, max: 12 },   // Full Body A/B
  "3":   { min: 6, max: 15 },   // Full Body ou A/B
  "4":   { min: 8, max: 18 },   // Upper/Lower A/B
  "5":   { min: 10, max: 20 },  // Híbrido
  "6":   { min: 12, max: 20 },  // PPL 2x
  "7":   { min: 12, max: 20 },  // PPL 2x + Especialização
};

// Tabela do documento técnico: Volume SEMANAL por OBJETIVO
const GOAL_VOLUME_RANGES: Record<string, VolumeRange> = {
  "weight_loss": { min: 8, max: 20 },   // Emagrecimento: densidade alta
  "hypertrophy": { min: 10, max: 25 },  // Hipertrofia: volume máximo
  "health":      { min: 6, max: 14 },   // Saúde: volume moderado submáximo
  "performance": { min: 8, max: 18 },   // Performance: foco em intensidade
};

// Tabela do documento técnico: Séries POR TREINO conforme duração
// CORRIGIDO: Limites mais realistas baseados em ~2min/série (execução + descanso)
const SESSION_SETS_PER_WORKOUT: Record<string, VolumeRange> = {
  "30min":  { min: 10, max: 15 },  // 30min = até 15 séries em pares A1/A2 (decisão do Alex, 29/11)
  "45min":  { min: 14, max: 20 },  // 45min = ~16-20 séries realista
  "60min":  { min: 20, max: 26 },  // 60min = ~22-26 séries realista
};

// NOTA: Validação de volume agora é APENAS por número de SÉRIES, não por exercícios.
// Isso dá flexibilidade para a IA distribuir como preferir (ex: 5×4 ou 7×3 = ~20 séries)
// A tabela SESSION_SETS_PER_WORKOUT acima é a única restrição de capacidade.

// Splits recomendados por frequência (consolidado)
const RECOMMENDED_SPLITS: Record<string, string> = {
  "1":   "Full Body Único",
  "2":   "Full Body A/B",
  "3":   "Full Body 3x (iniciantes) ou FB + A/B (intermediários+)",
  "4":   "Superior/Inferior A/B",
  "5":   "Híbrido (Sup-Inf-Empurrar-Puxar-Inf)",
  "6":   "Empurrar/Puxar/Pernas 2x",
  "7":   "Empurrar/Puxar/Pernas 2x + Especialização",
};

// ═══════════════════════════════════════════════════════════════════════════════
//                          ANÁLISE DE PADRÃO DE DIAS
// ═══════════════════════════════════════════════════════════════════════════════

interface DayPatternAnalysis {
  pattern: 'alternating' | 'consecutive' | 'mixed';
  consecutiveGroups: string[][];
  maxConsecutive: number;
  dayNames: string[];
}

const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function analyzeDayPattern(trainingDays: string[]): DayPatternAnalysis {
  if (!trainingDays || trainingDays.length === 0) {
    return { pattern: 'alternating', consecutiveGroups: [], maxConsecutive: 0, dayNames: [] };
  }
  
  // Normalizar e ordenar dias
  const normalizedDays = trainingDays
    .map(d => d.toLowerCase())
    .sort((a, b) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b));
  
  // Detectar grupos consecutivos
  const consecutiveGroups: string[][] = [];
  let currentGroup: string[] = [];
  
  for (let i = 0; i < normalizedDays.length; i++) {
    const currentIdx = DAY_ORDER.indexOf(normalizedDays[i]);
    const prevIdx = i > 0 ? DAY_ORDER.indexOf(normalizedDays[i - 1]) : -2;
    
    if (currentIdx === prevIdx + 1) {
      if (currentGroup.length === 0) {
        currentGroup.push(normalizedDays[i - 1]);
      }
      currentGroup.push(normalizedDays[i]);
    } else {
      if (currentGroup.length > 0) {
        consecutiveGroups.push([...currentGroup]);
        currentGroup = [];
      }
    }
  }
  if (currentGroup.length > 0) {
    consecutiveGroups.push(currentGroup);
  }
  
  const maxConsecutive = consecutiveGroups.reduce((max, g) => Math.max(max, g.length), 0);
  
  // Determinar padrão
  let pattern: 'alternating' | 'consecutive' | 'mixed';
  if (maxConsecutive === 0) {
    pattern = 'alternating';
  } else if (maxConsecutive === normalizedDays.length) {
    pattern = 'consecutive';
  } else {
    pattern = 'mixed';
  }
  
  return {
    pattern,
    consecutiveGroups,
    maxConsecutive,
    dayNames: normalizedDays
  };
}

// Regras FIXAS de split baseadas no padrão de dias
// ═══════════════════════════════════════════════════════════════════════════════
// 🏋️ MODELO LOW-COST GYM: ROTINAS FIXAS (SEM VARIAÇÃO A/B)
// ═══════════════════════════════════════════════════════════════════════════════
// Para facilitar a instrução em academias low-cost:
// - Dias com mesmo label = exercícios IDÊNTICOS
// - Reduz carga cognitiva do professor e aluno
// - Progressão focada em carga/reps, não em variedade
// ═══════════════════════════════════════════════════════════════════════════════
interface SplitRule {
  split: string;
  description: string;
  dayStructure: string[];
  specialInstruction?: string;
  isFixedRoutine: boolean; // Flag para validação
}

// Decisão do Alex (29/11): dias do mesmo tipo NÃO precisam repetir os exercícios, em qualquer frequência.
// Cada dia da semana pode ser uma rotina própria (A, B, C), com os mesmos grupos e padrões.
const VARIED_INSTRUCTION =
  "ROTINAS DIFERENTES: os dias do mesmo tipo (A, B, C) NÃO PRECISAM repetir os exercícios. Mesmos grupos e padrões de movimento; " +
  "prefira variar (outro exercício da mesma família, outro ângulo ou outro implemento), mas um exercício pode se repetir quando for a melhor opção. " +
  "O volume semanal de cada grupo é a soma de todos os dias. Use EXATAMENTE os nomes de treino da Estrutura.";

function variedSplit(split: string, description: string, dayStructure: string[]): Record<string, SplitRule> {
  const rule: SplitRule = {
    split,
    description,
    dayStructure,
    specialInstruction: dayStructure.length > 1 ? VARIED_INSTRUCTION : undefined,
    isFixedRoutine: false,
  };
  return { alternating: rule, consecutive: rule, mixed: rule };
}

const SPLIT_RULES_BY_PATTERN: Record<string, Record<string, SplitRule>> = {
  "1": variedSplit("Full Body", "Treino completo único na semana", ["Full Body"]),
  "2": variedSplit("Full Body A e B", "Dois treinos de corpo inteiro com exercícios diferentes", ["Full Body A", "Full Body B"]),
  "3": {
    ...variedSplit("Full Body A, B e C", "Três treinos de corpo inteiro com exercícios diferentes", ["Full Body A", "Full Body B", "Full Body C"]),
    mixed: {
      split: "Full Body + Superiores + Inferiores",
      description: "Híbrido: 1 Full Body + 1 Superiores + 1 Inferiores, cada dia com exercícios próprios",
      dayStructure: ["Full Body", "Superiores", "Inferiores"],
      specialInstruction: "Cada dia tem exercícios próprios; o dia especializado NÃO precisa repetir os exercícios do Full Body (mesmos padrões, exercícios diferentes).",
      isFixedRoutine: false,
    },
  },
  "4": variedSplit("Superiores/Inferiores A e B", "Dois treinos de superiores e dois de inferiores, com exercícios diferentes entre A e B",
    ["Superiores A", "Inferiores A", "Superiores B", "Inferiores B"]),
  "5": variedSplit("Superiores + Inferiores A + Empurrar + Puxar + Inferiores B", "Cinco rotinas próprias; Inferiores A e B com exercícios diferentes",
    ["Superiores", "Inferiores A", "Empurrar", "Puxar", "Inferiores B"]),
  "6": variedSplit("Empurrar/Puxar/Inferiores A e B", "Empurrar, puxar e inferiores duas vezes cada, com exercícios diferentes entre A e B",
    ["Empurrar A", "Puxar A", "Inferiores A", "Empurrar B", "Puxar B", "Inferiores B"]),
};

// Iniciante (decisão do Alex, 29/11): menos variação e menos complexidade.
// Os dias do mesmo tipo repetem a MESMA rotina, com exercícios simples e estáveis.
const BEGINNER_FIXED_INSTRUCTION =
  "INICIANTE — ROTINA REPETIDA: os dias do mesmo tipo têm EXATAMENTE os mesmos exercícios, séries e repetições (ela aprende poucos movimentos e progride na carga). " +
  "Exercícios simples e estáveis: máquina, cabo e halter com apoio. Sem exercício unilateral complexo (búlgaro, afundo), sem barra livre nas costas, sem método avançado. " +
  "Use EXATAMENTE os nomes de treino da Estrutura (sem letras).";

const BEGINNER_DAY_STRUCTURE: Record<string, string[]> = {
  "1": ["Full Body"],
  "2": ["Full Body", "Full Body"],
  "3": ["Full Body", "Full Body", "Full Body"],
  "4": ["Superiores", "Inferiores", "Superiores", "Inferiores"],
  "5": ["Superiores", "Inferiores", "Empurrar", "Puxar", "Inferiores"],
  "6": ["Empurrar", "Puxar", "Inferiores", "Empurrar", "Puxar", "Inferiores"],
};

function beginnerSplit(freqKey: string): SplitRule {
  const dayStructure = BEGINNER_DAY_STRUCTURE[freqKey] || BEGINNER_DAY_STRUCTURE["3"];
  return {
    split: [...new Set(dayStructure)].join(" / ") + " (rotina repetida)",
    description: "Iniciante: poucos exercícios, os mesmos em cada dia do mesmo tipo",
    dayStructure,
    specialInstruction: BEGINNER_FIXED_INSTRUCTION,
    isFixedRoutine: true,
  };
}

function getPatternLabel(pattern: 'alternating' | 'consecutive' | 'mixed'): string {
  const labels = {
    alternating: 'ALTERNADOS',
    consecutive: 'CONSECUTIVOS',
    mixed: 'MISTO'
  };
  return labels[pattern];
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          HELPER: GET SPLIT RULE
// ═══════════════════════════════════════════════════════════════════════════════

interface GetSplitRuleParams {
  trainingDays: string[];
  splitPreference?: string | null;
  experienceLevel?: string | null;
}

function getSplitRule(params: GetSplitRuleParams): SplitRule {
  const { trainingDays, splitPreference, experienceLevel } = params;
  const level = experienceLevel || 'beginner';
  const dayPattern = analyzeDayPattern(trainingDays);
  const freqKey = trainingDays.length.toString();
  
  // ═══════════════════════════════════════════════════════════════════════════════
  // MODELO LOW-COST GYM: IGNORAR splitPreference, SEMPRE USAR ROTINAS FIXAS
  // ═══════════════════════════════════════════════════════════════════════════════
  // Para academias low-cost, a simplicidade é prioridade:
  // - 1-3x/semana: Full Body FIXO (mesmo treino repete)
  // - 4x/semana: Superiores/Inferiores FIXO (cada tipo repete idêntico)
  // - 5x/semana: Híbrido com Inferiores repetindo
  // - 6x/semana: PPL FIXO (cada tipo repete idêntico)
  // ═══════════════════════════════════════════════════════════════════════════════
  
  // Iniciante: rotina repetida e simples (decisão do Alex, 29/11)
  if (experienceLevel === 'beginner') {
    const beginnerRule = beginnerSplit(freqKey);
    console.log(`[SPLIT] Iniciante, Freq: ${freqKey}, Split: ${beginnerRule.split}, IsFixed: true`);
    return beginnerRule;
  }

  // Caso especial: 3x/semana intermediário+ com padrão misto usa Híbrido FB+Sup+Inf
  if (trainingDays.length === 3 && level !== 'beginner' && dayPattern.pattern === 'mixed') {
    return SPLIT_RULES_BY_PATTERN["3"].mixed;
  }
  
  // Para todos os outros casos: usar regra automática baseada em frequência e padrão
  const rule = SPLIT_RULES_BY_PATTERN[freqKey]?.[dayPattern.pattern] 
    || SPLIT_RULES_BY_PATTERN["3"]?.alternating;
  
  console.log(`[SPLIT] Freq: ${freqKey}, Pattern: ${dayPattern.pattern}, Split: ${rule.split}, IsFixed: ${rule.isFixedRoutine}`);
  
  return rule;
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          REORDER WORKOUTS BY DAY STRUCTURE
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Reordena os treinos gerados pela IA para seguir a ordem do dayStructure
 * Ex: Se dayStructure = ["Empurrar A", "Puxar A", "Pernas A", ...]
 *     e a IA gerou ["Puxar A", "Empurrar A", "Pernas A", ...]
 *     esta função reordena para seguir dayStructure
 */
function reorderWorkoutsByDayStructure(workouts: any[], dayStructure: string[]): any[] {
  if (!workouts || workouts.length === 0 || !dayStructure || dayStructure.length === 0) {
    return workouts;
  }
  
  console.log(`[REORDER] Input workouts: ${workouts.map(w => w.name).join(', ')}`);
  console.log(`[REORDER] Expected order: ${dayStructure.join(', ')}`);
  
  // Normaliza o nome para comparação (remove parênteses, espaços extras, lowercase)
  const normalizeName = (name: string): string => {
    return name
      .toLowerCase()
      .replace(/\s*\([^)]*\)\s*/g, '') // Remove parênteses e conteúdo
      .replace(/\s+/g, ' ')
      .trim();
  };
  
  // Cria um mapa de índice esperado baseado no dayStructure
  const expectedOrder = new Map<string, number>();
  dayStructure.forEach((structureName, index) => {
    expectedOrder.set(normalizeName(structureName), index);
  });
  
  // Ordena os workouts baseado na posição esperada
  const reordered = [...workouts].sort((a, b) => {
    const aName = normalizeName(a.name || '');
    const bName = normalizeName(b.name || '');
    
    // Encontra a melhor correspondência no dayStructure
    let aIndex = expectedOrder.size; // Default: no final
    let bIndex = expectedOrder.size;
    
    for (const [structureName, index] of expectedOrder.entries()) {
      // Correspondência exata ou parcial (ex: "empurrar a" match "empurrar a (força)")
      if (aName.includes(structureName) || structureName.includes(aName)) {
        aIndex = Math.min(aIndex, index);
      }
      if (bName.includes(structureName) || structureName.includes(bName)) {
        bIndex = Math.min(bIndex, index);
      }
    }
    
    return aIndex - bIndex;
  });
  
  console.log(`[REORDER] Output workouts: ${reordered.map(w => w.name).join(', ')}`);
  
  return reordered;
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          REORDER EXERCISES WITHIN WORKOUT
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Hierarquia de grupos musculares para ordenação
 * Grandes grupos vêm primeiro, Core e Panturrilhas por último
 */
const MUSCLE_GROUP_PRIORITY: Record<string, number> = {
  // Grandes grupos (prioridade máxima) - 1-10
  'costas': 1,
  'back': 1,
  'peitoral': 2,
  'peito': 2,
  'chest': 2,
  'quadríceps': 3,
  'quadriceps': 3,
  'quads': 3,
  'posteriores': 4,
  'isquiotibiais': 4,
  'hamstrings': 4,
  'glúteos': 5,
  'gluteos': 5,
  'glutes': 5,
  
  // Grupos médios - 10-20
  'ombros': 10,
  'ombro': 10,
  'shoulders': 10,
  'deltóides': 10,
  'deltoides': 10,
  'cintura escapular': 12,
  'scapular_belt': 12,
  
  // Grupos pequenos - 20-30
  'bíceps': 20,
  'biceps': 20,
  'tríceps': 21,
  'triceps': 21,
  
  // Sempre no final - 90+
  'panturrilhas': 90,
  'panturrilha': 90,
  'calves': 90,
  'core': 95,
  'abdômen': 95,
  'abdomen': 95,
  'abs': 95,
  'lombar': 96,
};

/**
 * Mapeamento de áreas do onboarding para grupos musculares
 */
const BODY_AREA_TO_MUSCLE_GROUPS: Record<string, string[]> = {
  'peitoral': ['peitoral', 'peito', 'chest'],
  'peito': ['peitoral', 'peito', 'chest'],
  'costas': ['costas', 'back'],
  'ombros': ['ombros', 'shoulders', 'deltóides'],
  'braços': ['bíceps', 'tríceps', 'biceps', 'triceps'],
  'biceps': ['bíceps', 'biceps'],
  'triceps': ['tríceps', 'triceps'],
  'abdômen': ['core', 'abdômen', 'abs'],
  'abdomen': ['core', 'abdômen', 'abs'],
  'core': ['core', 'abdômen', 'abs'],
  'glúteos': ['glúteos', 'glutes'],
  'gluteos': ['glúteos', 'glutes'],
  'quadríceps': ['quadríceps', 'quadriceps', 'quads'],
  'quadriceps': ['quadríceps', 'quadriceps', 'quads'],
  'coxas': ['quadríceps', 'quadriceps', 'quads', 'posteriores', 'hamstrings'],
  'pernas': ['quadríceps', 'quadriceps', 'glúteos', 'posteriores', 'panturrilhas'],
  'posteriores': ['posteriores', 'isquiotibiais', 'hamstrings'],
  'panturrilhas': ['panturrilhas', 'calves'],
};

/**
 * Infere o grupo muscular de um exercício pelo nome
 */
function inferMuscleGroup(exerciseName: string): string {
  const name = exerciseName.toLowerCase();
  
  // Costas
  if (name.includes('remada') || name.includes('puxada') || name.includes('pulldown') || 
      name.includes('pull-up') || name.includes('barra fixa') || name.includes('pull up') ||
      name.includes('serrote') || name.includes('row') || name.includes('lat ') ||
      name.includes('dorsal') || name.includes('pulley costas')) {
    return 'costas';
  }
  
  // Peitoral
  if ((name.includes('supino') || (name.includes('press') && !name.includes('leg press'))) ||
      name.includes('flexão') || name.includes('peck') || name.includes('fly') ||
      name.includes('crucifixo') || name.includes('voador') || name.includes('crossover')) {
    return 'peitoral';
  }
  
  // Ombros
  if (name.includes('desenvolvimento') || name.includes('desenv') || name.includes('elevação lateral') ||
      name.includes('elevação frontal') || name.includes('ombro') || name.includes('shoulder') ||
      name.includes('deltóide') || name.includes('militar') || name.includes('arnold')) {
    return 'ombros';
  }
  
  // Bíceps
  if ((name.includes('rosca') && !name.includes('rosca punho')) ||
      name.includes('biceps') || name.includes('bíceps') || name.includes('curl') ||
      name.includes('scott') || name.includes('martelo')) {
    return 'bíceps';
  }
  
  // Tríceps
  if (name.includes('tríceps') || name.includes('triceps') || name.includes('paralela') ||
      name.includes('testa') || name.includes('francês') || name.includes('francesa') || 
      name.includes('pushdown') || name.includes('extensão de tríceps') || name.includes('coice')) {
    return 'tríceps';
  }
  
  // Quadríceps
  if (name.includes('agachamento') || name.includes('leg press') || name.includes('extensora') ||
      name.includes('hack') || name.includes('squat') || name.includes('avanço') ||
      name.includes('passada') || name.includes('búlgaro') || name.includes('afundo')) {
    return 'quadríceps';
  }
  
  // Posteriores
  if (name.includes('flexora') || name.includes('stiff') || name.includes('romeno') ||
      name.includes('hamstring') || name.includes('posterior') || name.includes('leg curl') ||
      name.includes('mesa flexora')) {
    return 'posteriores';
  }
  
  // Glúteos
  if (name.includes('glúteo') || name.includes('gluteo') || name.includes('hip thrust') ||
      name.includes('elevação pélvica') || name.includes('abdução') || name.includes('glute')) {
    return 'glúteos';
  }
  
  // Panturrilhas
  if (name.includes('panturrilha') || name.includes('gêmeos') || name.includes('calf') ||
      name.includes('sóleo') || name.includes('elevação de calcanhar')) {
    return 'panturrilhas';
  }
  
  // Core
  if (name.includes('abdominal') || name.includes('abd.') || name.includes('prancha') || 
      name.includes('crunch') || name.includes('oblíquo') || name.includes('plank') || 
      name.includes('core') || name.includes('lombar') || name.includes('hiperextensão')) {
    return 'core';
  }
  
  // Cintura Escapular
  if (name.includes('face pull') || name.includes('rotação externa') ||
      name.includes('encolhimento') || name.includes('shrug') || name.includes('escapular') ||
      name.includes('manguito') || name.includes('crucifixo inverso')) {
    return 'cintura escapular';
  }
  
  return 'outros';
}

/**
 * Verifica se um grupo muscular é prioritário para o usuário
 */
function isPriorityGroup(muscleGroup: string, userPriorities: string[]): boolean {
  if (!userPriorities || userPriorities.length === 0) return false;
  
  const normalizedGroup = muscleGroup.toLowerCase();
  
  for (const priority of userPriorities) {
    const normalizedPriority = priority.toLowerCase();
    const mappedGroups = BODY_AREA_TO_MUSCLE_GROUPS[normalizedPriority] || [normalizedPriority];
    
    if (mappedGroups.some(g => g.toLowerCase() === normalizedGroup)) {
      return true;
    }
  }
  
  return false;
}

interface ExerciseForReorder {
  name: string;
  muscleGroup?: string;
  isCompound?: boolean;
  [key: string]: any;
}

/**
 * Reordena os exercícios dentro de um treino seguindo as regras:
 * 1. Grupos prioritários do usuário vêm primeiro
 * 2. Grandes grupos (Costas, Peito, Pernas) antes de grupos menores
 * 3. Exercícios do mesmo grupo muscular são agrupados
 * 4. Dentro de um grupo: compostos antes de isoladores
 * 5. Core e Panturrilhas sempre no final
 */
function reorderExercisesWithinWorkout(
  exercises: ExerciseForReorder[],
  userPriorities: string[]
): ExerciseForReorder[] {
  if (!exercises || exercises.length === 0) return exercises;
  
  console.log(`[EXERCISE_REORDER] Input: ${exercises.map(e => e.name).join(' | ')}`);
  console.log(`[EXERCISE_REORDER] User priorities: ${userPriorities?.join(', ') || 'none'}`);
  
  // Enriquece exercícios com grupo muscular inferido se não tiver
  const enrichedExercises = exercises.map((ex, idx) => ({
    ...ex,
    _originalIndex: idx,
    _inferredGroup: ex.muscleGroup || inferMuscleGroup(ex.name),
    _isCompound: ex.isCompound ?? !ex.name.toLowerCase().match(/rosca|curl|extensão|elevação lateral|elevação frontal|isolador|isolado|fly|crucifixo|voador|flexora|extensora|panturrilha|abdominal|prancha/i),
  }));
  
  // Grupos que SEMPRE devem ficar no final (mesmo se priorizados pelo usuário)
  const ALWAYS_LAST_GROUPS = ['core', 'abdômen', 'abdomen', 'abs', 'lombar', 'panturrilhas', 'panturrilha', 'calves'];
  
  // Calcula a prioridade de ordenação para cada exercício
  const getExercisePriority = (ex: typeof enrichedExercises[0]): number => {
    const group = ex._inferredGroup.toLowerCase();
    let basePriority = MUSCLE_GROUP_PRIORITY[group] ?? 50;
    
    // Core e Panturrilhas NUNCA recebem boost - sempre ficam no final
    const isAlwaysLast = ALWAYS_LAST_GROUPS.includes(group);
    
    // Boost para grupos prioritários do usuário (-100 para garantir que venham primeiro)
    // MAS não para Core/Panturrilhas que devem manter sua posição final
    if (!isAlwaysLast && isPriorityGroup(group, userPriorities)) {
      basePriority -= 100;
    }
    
    // Compostos vêm antes de isoladores dentro do mesmo grupo
    if (!ex._isCompound) {
      basePriority += 0.5;
    }
    
    return basePriority;
  };
  
  // Agrupa exercícios por grupo muscular
  const groupedExercises = new Map<string, typeof enrichedExercises>();
  
  for (const ex of enrichedExercises) {
    const group = ex._inferredGroup.toLowerCase();
    if (!groupedExercises.has(group)) {
      groupedExercises.set(group, []);
    }
    groupedExercises.get(group)!.push(ex);
  }
  
  // Ordena cada grupo internamente (compostos primeiro)
  for (const [group, exs] of groupedExercises) {
    exs.sort((a, b) => {
      // Compostos primeiro
      if (a._isCompound !== b._isCompound) {
        return a._isCompound ? -1 : 1;
      }
      // Mantém ordem original como desempate
      return a._originalIndex - b._originalIndex;
    });
  }
  
  // Ordena os grupos pela prioridade
  const sortedGroups = Array.from(groupedExercises.entries()).sort((a, b) => {
    const prioA = getExercisePriority(a[1][0]);
    const prioB = getExercisePriority(b[1][0]);
    return prioA - prioB;
  });
  
  // Flatten mantendo agrupamento
  const reordered = sortedGroups.flatMap(([_, exs]) => exs);
  
  // Remove propriedades temporárias E REATRIBUI order SEQUENCIALMENTE (1, 2, 3...)
  const cleanedResult = reordered.map((ex, index) => {
    const { _originalIndex, _inferredGroup, _isCompound, ...clean } = ex;
    return {
      ...clean,
      order: index + 1,  // Reatribui order sequencialmente começando em 1
    } as ExerciseForReorder;
  });
  
  console.log(`[EXERCISE_REORDER] Output: ${cleanedResult.map(e => `${e.order}:${e.name}`).join(' | ')}`);
  
  return cleanedResult;
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          TEMPO POR SESSÃO
// ═══════════════════════════════════════════════════════════════════════════════

// Tempo médio por série (execução + descanso) em segundos, por objetivo
const TIME_PER_SET_BY_GOAL: Record<string, number> = {
  "weight_loss":  85,   // 40s execução + 45s descanso
  "hypertrophy":  135,  // 45s execução + 90s descanso
  "health":       100,  // 40s execução + 60s descanso  
  "performance":  170,  // 50s execução + 120s descanso
};

const SESSION_TIME_TOLERANCE = 0.15; // 15% de tolerância

// ═══════════════════════════════════════════════════════════════════════════════
//                          AQUECIMENTO POR DURAÇÃO DE SESSÃO
// ═══════════════════════════════════════════════════════════════════════════════

interface WarmupStrategy {
  type: "specific" | "general_plus_specific";
  sets: number;
  intensity: string;
  timeMinutes: number;
  description: string;
}

const WARMUP_STRATEGY: Record<string, WarmupStrategy> = {
  "30min": {
    type: "specific",
    sets: 1,
    intensity: "60-70% da carga do primeiro exercício",
    timeMinutes: 3,
    description: "no máximo 3 min: 1 série leve do primeiro exercício (60-70% carga)"
  },
  "45min": {
    type: "specific", 
    sets: 2,
    intensity: "60-70% da carga",
    timeMinutes: 3,
    description: "1-2 séries leves do primeiro exercício"
  },
  "60min": {
    type: "general_plus_specific",
    sets: 2,
    intensity: "progressivo 50-70%",
    timeMinutes: 5,
    description: "Aquecimento geral (3min) + específico (2min)"
  }
};

// ═══════════════════════════════════════════════════════════════════════════════
//                          ESTRATÉGIA DE DENSIDADE (TEMPO LIMITADO)
// ═══════════════════════════════════════════════════════════════════════════════

interface DensityStrategy {
  enabled: boolean;
  reducedRestForIsolation: boolean;
  allowIsolation: boolean;
  prioritizeLargeGroups: boolean;
  warmupStrategy: WarmupStrategy;
  targetSetsPerSession: { min: number; max: number };
}

function calculateDensityStrategy(params: {
  sessionDuration: string;
  goal: string | null;
  experienceLevel: string;
  focusAreas: string[];
}): DensityStrategy {
  const { sessionDuration, goal, experienceLevel, focusAreas } = params;
  const isShortSession = sessionDuration === "30min";
  const isMediumSession = sessionDuration === "45min";
  const isVolumeIntensive = goal === "hypertrophy" || goal === "weight_loss";
  
  const needsHighDensity = (isShortSession || isMediumSession) && isVolumeIntensive;
  
  // REGRA CHAVE: Isolados em 30min só se usuário pediu áreas específicas
  const userWantsIsolation = focusAreas.some(area => 
    ["arms", "biceps", "triceps", "braços", "bíceps", "tríceps", "shoulders", "ombros"].includes(area.toLowerCase())
  );
  
  // Para 30min: isolados APENAS se explicitamente pedido
  // Para 45min+: mais flexível
  const allowIsolation = isShortSession ? userWantsIsolation : true;
  
  // Capacidade realista por sessão (alinhada com SESSION_SETS_PER_WORKOUT)
  const sessionCapacity: Record<string, { min: number; max: number }> = {
    "30min": { min: 10, max: 15 },
    "45min": { min: 14, max: 20 },
    "60min": { min: 20, max: 26 },
  };
  
  const warmupStrategy = WARMUP_STRATEGY[sessionDuration] || WARMUP_STRATEGY["45min"];
  
  return {
    enabled: needsHighDensity,
    reducedRestForIsolation: needsHighDensity,
    allowIsolation,
    prioritizeLargeGroups: needsHighDensity && !userWantsIsolation,
    warmupStrategy,
    targetSetsPerSession: sessionCapacity[sessionDuration] || sessionCapacity["45min"]
  };
}

function getDurationMinutes(duration: string): number {
  if (duration.includes("30")) return 30;
  if (duration.includes("45")) return 45;
  if (duration.includes("60")) return 60;
  return 45;
}

function parseCardioMinutes(cardio: unknown): number {
  if (!cardio || typeof cardio !== "object") return 0;
  const payload = cardio as Record<string, unknown>;
  const candidates = [payload.duration, payload.type, payload.description, payload.notes]
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.toLowerCase());

  for (const text of candidates) {
    const rangeMatch = text.match(/(\d+)\s*[-a]\s*(\d+)\s*(min|minuto|minutos)/i);
    if (rangeMatch) {
      return Math.max(Number(rangeMatch[1]), Number(rangeMatch[2]));
    }

    const singleMatch = text.match(/(\d+)\s*(min|minuto|minutos)/i);
    if (singleMatch) {
      return Number(singleMatch[1]);
    }
  }

  return 0;
}

function getFrequencyKey(days: number): string {
  if (days <= 0) return "1";
  if (days >= 7) return "7";
  return days.toString();
}

function hasLowRecovery(sleepHours: string | null, stressLevel: string | null): boolean {
  const sleepMapping: Record<string, number> = {
    "less5": 4, "5-6": 5, "6-7": 6, "7-8": 7, "more8": 9
  };
  const sleepNum = sleepMapping[sleepHours || "7-8"] || 7;
  return sleepNum < 6 || stressLevel === "high";
}

/**
 * NOVO CÁLCULO DE VOLUME - Baseado no Documento Técnico
 * 
 * 1. Determina range base por FREQUÊNCIA SEMANAL (quantos dias treina)
 * 2. Aplica limites do OBJETIVO (hipertrofia, emagrecimento, saúde)
 * 3. Calcula interseção dos dois ranges
 * 4. Verifica capacidade da sessão (séries por treino × dias)
 * 5. Ajusta por nível de experiência (multiplicador suave)
 * 6. Ajusta por recuperação (redução máxima de 10%)
 */
function calculateVolumeRanges(params: {
  experienceLevel: string;
  goal: string | null;
  sessionDuration: string | null;
  trainingDaysCount: number;
  sleepHours: string | null;
  stressLevel: string | null;
  learningContextMultiplier?: number; // Learning Context V2 multiplier (0.85 - 1.15)
}): CalculatedVolumeRanges {
  const { experienceLevel, goal, sessionDuration, trainingDaysCount, sleepHours, stressLevel, learningContextMultiplier } = params;
  
  // 1. Range base por FREQUÊNCIA SEMANAL
  const frequencyKey = getFrequencyKey(trainingDaysCount);
  const frequencyRange = FREQUENCY_VOLUME_RANGES[frequencyKey] || FREQUENCY_VOLUME_RANGES["3"];
  
  // 2. Range por OBJETIVO
  const goalRange = GOAL_VOLUME_RANGES[goal || "health"] || GOAL_VOLUME_RANGES["health"];
  
  // 3. INTERSEÇÃO dos dois ranges (o range final válido)
  const intersectionMin = Math.max(frequencyRange.min, goalRange.min);
  const intersectionMax = Math.min(frequencyRange.max, goalRange.max);
  
  // Garantir que min <= max (caso não haja interseção válida, usar médias)
  const weeklyMin = intersectionMin <= intersectionMax ? intersectionMin : Math.round((frequencyRange.min + goalRange.min) / 2);
  const weeklyMax = intersectionMin <= intersectionMax ? intersectionMax : Math.round((frequencyRange.max + goalRange.max) / 2);
  
  // 4. Capacidade da sessão (séries por treino × dias)
  const setsPerWorkout = SESSION_SETS_PER_WORKOUT[sessionDuration || "45min"];
  const maxPossibleWeekly = setsPerWorkout.max * trainingDaysCount;
  
  // 5. Multiplicador por NÍVEL DE EXPERIÊNCIA
  // Iniciantes: 80% do range (adaptação ao treino)
  // Intermediários: 100% (padrão)
  // Avançados: 110% (podem tolerar mais volume)
  const levelMultipliers: Record<string, number> = {
    "beginner": 0.85,
    "intermediate": 1.0,
    "advanced": 1.10,
  };
  const levelMultiplier = levelMultipliers[experienceLevel] || 1.0;
  
  // 6. Multiplicador por RECUPERAÇÃO (máximo -10%, não -25%)
  // Se sono < 6h OU estresse alto: reduz 10%
  const lowRecovery = hasLowRecovery(sleepHours, stressLevel);
  const recoveryMultiplier = lowRecovery ? 0.90 : 1.00;
  
  // 7. Multiplicador do LEARNING CONTEXT V2 (baseado no histórico real do usuário)
  // Range: 0.85 a 1.15 conforme docs/LEARNING_CONTEXT_PHASE_2_SPEC.md
  const lcMultiplier = learningContextMultiplier ?? 1.00;
  
  // 8. Calcular volumes finais (aplicar TODOS os multiplicadores)
  // Ordem: Base × Nível × Recuperação × Learning Context
  const combinedMultiplier = levelMultiplier * recoveryMultiplier * lcMultiplier;
  const adjustedMin = Math.round(weeklyMin * levelMultiplier);
  const adjustedMax = Math.round(Math.min(weeklyMax * combinedMultiplier, maxPossibleWeekly));
  
  // ═══ LOG DE AUDITORIA DE MULTIPLICADORES ═══
  console.log(`[LEVEL] Experience: ${experienceLevel} → Multiplier: ×${levelMultiplier}`);
  console.log(`[RECOVERY] Sleep: ${sleepHours}, Stress: ${stressLevel} → Multiplier: ×${recoveryMultiplier}`);
  console.log(`[VOLUME] Base: ${weeklyMin}-${weeklyMax} → Adjusted: ${adjustedMin}-${adjustedMax} (combined: ×${combinedMultiplier.toFixed(2)})`);

  
  // Garantir range mínimo de 4 séries entre min e max
  const finalMin = adjustedMin;
  const finalMax = Math.max(adjustedMax, adjustedMin + 4);
  
  // ═══════════════════════════════════════════════════════════════════════════
  // VOLUME MÍNIMO POR GRUPAMENTO - ALINHADO COM DOCUMENTO TÉCNICO
  // ═══════════════════════════════════════════════════════════════════════════
  //
  // GRUPOS GRANDES (chest, back, quadriceps, hamstrings, glutes, core):
  // - Hipertrofia: MÍNIMO 10 séries/semana (documento: "11+ prioridade máxima")
  // - Emagrecimento: MÍNIMO 8 séries/semana
  // - Saúde: MÍNIMO 6 séries/semana
  // - Performance: MÍNIMO 8 séries/semana
  // - CORE é grupo GRANDE (conforme memória técnica core-volume-reclassification)
  //
  // GRUPOS MÉDIOS (shoulders, scapular_belt):
  // - Todos objetivos: MÍNIMO 6 séries/semana (documento: "8-10 prioridade média")
  // - Cintura escapular é OBRIGATÓRIA com no mínimo 1 exercício/semana
  //
  // GRUPOS PEQUENOS (biceps, triceps, calves):
  // - Hipertrofia/Performance: MÍNIMO 6 séries/semana 
  // - Saúde/Emagrecimento: MÍNIMO 4 séries/semana (podem ser cobertos por compostos)
  // ═══════════════════════════════════════════════════════════════════════════
  
  // Mínimos absolutos por objetivo (não depende de cálculo proporcional)
  const goalMinVolumes: Record<string, { large: number; medium: number; small: number }> = {
    hypertrophy:  { large: 10, medium: 6, small: 6 },
    weight_loss:  { large: 8,  medium: 6, small: 4 },
    health:       { large: 6,  medium: 4, small: 4 },
    performance:  { large: 8,  medium: 6, small: 6 },
  };
  
  const minVolumes = goalMinVolumes[goal || "health"] || goalMinVolumes.health;
  
  // Calcular range proporcional (máximo é flexível, mínimo é rígido)
  return {
    large: { 
      min: Math.max(minVolumes.large, finalMin), 
      max: finalMax 
    },
    medium: { 
      min: Math.max(minVolumes.medium, Math.round(finalMin * 0.60)), 
      max: Math.round(finalMax * 0.80) 
    },
    small: { 
      min: Math.max(minVolumes.small, Math.round(finalMin * 0.40)), 
      max: Math.round(finalMax * 0.65) 
    },
    setsPerWorkout,
    recommendedSplit: RECOMMENDED_SPLITS[frequencyKey],
    factors: {
      frequency: frequencyKey,
      goal: goal || "health",
      duration: sessionDuration || "45min",
      level: levelMultiplier,
      recovery: recoveryMultiplier,
      learningContext: lcMultiplier,
    },
  };
}

function getMuscleCategory(muscle: string): "large" | "medium" | "small" {
  const largeGroups = ["chest", "back", "quadriceps", "hamstrings", "glutes", "core"];
  const mediumGroups = ["shoulders", "scapular_belt"];
  
  if (largeGroups.includes(muscle.toLowerCase())) return "large";
  if (mediumGroups.includes(muscle.toLowerCase())) return "medium";
  return "small";
}

// ═══════════════════════════════════════════════════════════════════════════════
//                 PRIORITY BOOST (+25%) FOR USER-SELECTED BODY AREAS
// ═══════════════════════════════════════════════════════════════════════════════

const PRIORITY_BOOST = 1.25; // +25% volume for priority groups

// ════════════════════════════════════════════════════════════════════
// BODY AREA → MUSCLE GROUPS MAPPING
// ════════════════════════════════════════════════════════════════════
// Fonte de verdade: StepBodyAreas.tsx → BODY_AREA_OPTIONS
// Valores salvos no banco: chest, shoulders, arms, back, core, glutes, legs
// ════════════════════════════════════════════════════════════════════

const BODY_AREA_TO_MUSCLES: Record<string, string[]> = {
  // ═══ CHAVES PRIMÁRIAS (EN) - Valores salvos pelo onboarding ═══
  "chest":     ["chest"],
  "shoulders": ["shoulders"],
  "arms":      ["biceps", "triceps"],
  "back":      ["back", "scapular_belt"],  // ⭐ INCLUI CINTURA ESCAPULAR
  "core":      ["core"],
  "glutes":    ["glutes"],
  "legs":      ["quadriceps", "hamstrings", "glutes", "calves"],
  
  // ═══ ALIASES (PT) - Compatibilidade com entradas alternativas ═══
  "peitoral":      ["chest"],
  "peito":         ["chest"],
  "costas":        ["back", "scapular_belt"],  // ⭐ INCLUI CINTURA ESCAPULAR
  "dorsal":        ["back"],
  "ombros":        ["shoulders"],
  "braços":        ["biceps", "triceps"],
  "gluteos":       ["glutes"],
  "glúteos":       ["glutes"],
  "pernas":        ["quadriceps", "hamstrings", "glutes", "calves"],
  "quadriceps":    ["quadriceps"],
  "panturrilhas":  ["calves"],
  "abdomen":       ["core"],
  "abdômen":       ["core"],
  "barriga":       ["core"],
};

/**
 * Check if a muscle group is a priority based on user's bodyAreas
 */
function isPriorityMuscle(muscle: string, bodyAreas: string[]): boolean {
  if (!bodyAreas || bodyAreas.length === 0) return false;
  
  const normalizedAreas = bodyAreas.map(a => a.toLowerCase().trim());
  const muscleNormalized = muscle.toLowerCase().trim();
  
  for (const area of normalizedAreas) {
    const mappedMuscles = BODY_AREA_TO_MUSCLES[area] || [];
    if (mappedMuscles.includes(muscleNormalized)) {
      return true;
    }
  }
  return false;
}

/**
 * Build the volume table with priority boost (+25%) for selected areas
 */
function buildVolumeTableWithPriorities(
  volumeRanges: CalculatedVolumeRanges, 
  allowIsolation: boolean, 
  bodyAreas: string[]
): string {
  const hasPriority = bodyAreas && bodyAreas.length > 0;
  
  // ═══ LOG DE DEBUG PARA GRUPOS PRIORITÁRIOS ═══
  if (bodyAreas && bodyAreas.length > 0) {
    const priorityMuscles: string[] = [];
    for (const area of bodyAreas) {
      const mapped = BODY_AREA_TO_MUSCLES[area.toLowerCase().trim()];
      if (mapped) {
        priorityMuscles.push(...mapped);
      } else {
        console.warn(`[PRIORITY] Área desconhecida: "${area}" - não mapeada`);
      }
    }
    const uniqueMuscles = [...new Set(priorityMuscles)];
    console.log(`[PRIORITY] bodyAreas: [${bodyAreas.join(', ')}] → Músculos +25%: [${uniqueMuscles.join(', ')}]`);
  }
  
  // Define all muscle groups with their categories
  const muscleRows: Array<{ name: string; nameEN: string; category: "large" | "medium" | "small"; allowZero?: boolean }> = [
    { name: "Peitoral", nameEN: "chest", category: "large" },
    { name: "Costas", nameEN: "back", category: "large" },
    { name: "Cintura Escapular", nameEN: "scapular_belt", category: "medium" },
    { name: "Quadríceps", nameEN: "quadriceps", category: "large" },
    { name: "Isquiotibiais", nameEN: "hamstrings", category: "large" },
    { name: "Glúteos", nameEN: "glutes", category: "large" },
    { name: "Ombros", nameEN: "shoulders", category: "medium" },
    { name: "Bíceps", nameEN: "biceps", category: "small", allowZero: !allowIsolation },
    { name: "Tríceps", nameEN: "triceps", category: "small", allowZero: !allowIsolation },
    { name: "Panturrilhas", nameEN: "calves", category: "small" },
    { name: "Core", nameEN: "core", category: "large" },
  ];
  
  let table = `| Grupamento       | Mínimo | Máximo | Prioridade |\n`;
  table += `|------------------|--------|--------|------------|\n`;
  
  for (const muscle of muscleRows) {
    const baseRange = volumeRanges[muscle.category];
    const isPriority = isPriorityMuscle(muscle.nameEN, bodyAreas);
    
    // Apply +25% boost for priority groups
    const minValue = muscle.allowZero ? 0 : baseRange.min;
    const maxValue = isPriority 
      ? Math.round(baseRange.max * PRIORITY_BOOST) 
      : baseRange.max;
    const adjustedMin = isPriority 
      ? Math.round(baseRange.min * PRIORITY_BOOST) 
      : minValue;
    
    const priorityMarker = isPriority ? "⭐ +25%" : "-";
    
    table += `| ${muscle.name.padEnd(16)} | ${adjustedMin.toString().padStart(6)} | ${maxValue.toString().padStart(6)} | ${priorityMarker.padStart(10)} |\n`;
  }
  
  return table;
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          PERIODIZAÇÃO DINÂMICA
// ═══════════════════════════════════════════════════════════════════════════════

interface PeriodizationConfig {
  type: "linear" | "undulating" | "linear_undulating";
  description: string;
  weeklyPattern: string;
  progressionRules: string[];
}

/**
 * PERIODIZAÇÃO DINÂMICA conforme documento técnico:
 * - ≤3 dias/semana: Periodização LINEAR
 * - ≥4 dias/semana: Periodização LINEAR + ONDULATÓRIA
 * - Ajuste adicional por nível e objetivo
 */
function determinePeriodization(params: {
  trainingDaysCount: number;
  experienceLevel: string;
  goal: string | null;
}): PeriodizationConfig {
  const { trainingDaysCount, experienceLevel, goal } = params;
  
  // Regra base: frequência determina tipo de periodização
  const isHighFrequency = trainingDaysCount >= 4;
  const isAdvanced = experienceLevel === "advanced";
  const isIntermediate = experienceLevel === "intermediate";
  const isHypertrophy = goal === "hypertrophy";
  
  // ≤3 dias/semana: sempre LINEAR
  if (!isHighFrequency) {
    return {
      type: "linear",
      description: "Progressão linear clássica - aumentar carga/reps semanalmente",
      weeklyPattern: "Semanas 1-4: aumento progressivo de 2.5-5% na carga ou 1-2 reps",
      progressionRules: [
        ...ALEX_PROGRESSION_RULES,
      ],
    };
  }
  
  // ≥4 dias/semana para iniciantes: ainda LINEAR (por simplicidade)
  if (isHighFrequency && !isIntermediate && !isAdvanced) {
    return {
      type: "linear",
      description: "Progressão linear para iniciantes - foco em técnica e adaptação",
      weeklyPattern: "Aumento gradual de carga mantendo técnica perfeita",
      progressionRules: [
        "Semana 1-2: Aprender movimentos, carga leve",
        "Semana 3-4: Aumentar carga 5-10% se técnica impecável",
        ...ALEX_PROGRESSION_RULES,
      ],
    };
  }
  
  // ≥4 dias/semana para intermediários/avançados: LINEAR + ONDULATÓRIA
  if (isHighFrequency && (isIntermediate || isAdvanced)) {
    // Ondulação mais intensa para hipertrofia
    if (isHypertrophy) {
      return {
        type: "linear_undulating",
        description: "Periodização linear + ondulatória diária para hipertrofia",
        weeklyPattern: "Alternar intensidades entre sessões: Força (6-8) → Hipertrofia (8-12) → Metabólico (12-15)",
        progressionRules: [
          "Sessão A (Força): 6-8 reps, descanso 2-3min, carga alta",
          "Sessão B (Hipertrofia): 8-12 reps, descanso 60-90s, carga moderada",
          "Sessão C (Metabólico): 12-15 reps, descanso 45-60s, carga leve-moderada",
          "Progressão semanal: +2.5% na carga OU +1 rep por sessão",
          ...ALEX_PROGRESSION_RULES,
        ],
      };
    }
    
    // Outros objetivos: ondulação moderada
    return {
      type: "linear_undulating",
      description: "Periodização linear com ondulação semanal",
      weeklyPattern: "Semanas alternando entre maior volume e maior intensidade",
      progressionRules: [
        ...ALEX_PROGRESSION_RULES,
      ],
    };
  }
  
  // Fallback: linear
  return {
    type: "linear",
    description: "Progressão linear padrão",
    weeklyPattern: "Aumento gradual semana a semana",
    progressionRules: [
      ...ALEX_PROGRESSION_RULES,
    ],
  };
}

function getPeriodizationLabel(config: PeriodizationConfig): string {
  const typeLabels: Record<string, string> = {
    linear: "LINEAR",
    undulating: "ONDULATÓRIA",
    linear_undulating: "LINEAR + ONDULATÓRIA",
  };
  return typeLabels[config.type] || "LINEAR";
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          EQUIPMENT FILTERING
// ═══════════════════════════════════════════════════════════════════════════════

const EQUIPMENT_MAPPING: Record<string, string[]> = {
  machines: [
    "Máquina", "Máquina Assistida", "Máquina Scott", "Máquina/Anilha", "Máquina/Placas",
    "Cabos", "Puxador Alto", "Puxador Baixo", "Leg Press", "Leg Press Horizontal",
    "Leg Press Inclinado", "Leg Press Sentado", "Hack Machine", "Smith",
    "Esteira", "Bicicleta", "Elíptico", "Transport", "Remo"
  ],
  free_weights: [
    "Halter", "Barra", "Barra Fixa", "Barra H", "Banco", "Banco Inclinado",
    "Tornozeleira", "Fitball", "Calço"
  ],
  bodyweight: [
    "Peso Corporal", "Barra Fixa"
  ],
};

interface ExerciseWithEquipment {
  name: string;
  muscle_group: string;
  movement_pattern: string | null;
  training_level: string;
  equipment: string | null;
}

function filterExercisesByEquipment(
  exercises: ExerciseWithEquipment[],
  userPreferences: string[]
): ExerciseWithEquipment[] {
  if (!userPreferences || userPreferences.length === 0 || userPreferences.length === 3) {
    return exercises;
  }

  const allowedEquipment = new Set<string>();
  for (const pref of userPreferences) {
    const equipmentList = EQUIPMENT_MAPPING[pref];
    if (equipmentList) {
      equipmentList.forEach(eq => allowedEquipment.add(eq));
    }
  }

  return exercises.filter(exercise => {
    if (!exercise.equipment) {
      return userPreferences.includes("bodyweight");
    }
    return allowedEquipment.has(exercise.equipment);
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          INJURY-BASED EXERCISE FILTERING
// ═══════════════════════════════════════════════════════════════════════════════

interface InjuryContraindications {
  muscleGroups: string[];
  movementPatterns: string[];
  exerciseNamePatterns: string[];
}

const INJURY_CONTRAINDICATIONS: Record<string, InjuryContraindications> = {
  shoulder: {
    muscleGroups: [],
    movementPatterns: [],
    exerciseNamePatterns: [
      "Desenv.", "Abdução dos ombros", "Flexão dos ombros",
      "Supino Inclinado", "Pull Over", "Crucifixo Inclinado",
    ],
  },
  lower_back: {
    muscleGroups: [],
    movementPatterns: ["Dominância de Quadril"],
    exerciseNamePatterns: [
      "Stiff", "Remada Curvado", "Levantamento Terra",
      "Good Morning", "Hiperextensão", "Agachamento Livre",
    ],
  },
  cervical: {
    muscleGroups: [],
    movementPatterns: [],
    exerciseNamePatterns: [
      "Desenv.", "Encolhimento", "Remada Alta", "Agachamento",
    ],
  },
  knee: {
    muscleGroups: [],
    movementPatterns: ["Dominância de Joelho"],
    exerciseNamePatterns: [
      "Agachamento", "Leg Press", "Afundo", "Avanço",
      "Cadeira Extensora", "Passada", "Sissy", "Hack",
    ],
  },
  hip: {
    muscleGroups: [],
    movementPatterns: ["Dominância de Quadril"],
    exerciseNamePatterns: [
      "Agachamento", "Afundo", "Avanço", "Cadeira Adutora",
      "Cadeira Abdutora", "Stiff", "Levantamento Terra",
    ],
  },
  ankle_foot: {
    muscleGroups: [],
    movementPatterns: ["Dominância de Tornozelo"],
    exerciseNamePatterns: [
      "Panturrilha", "Elevação de calcanhar", "Gêmeos", "Agachamento Livre",
    ],
  },
};

function filterExercisesByInjuries(
  exercises: ExerciseWithEquipment[],
  injuryAreas: string[]
): { filtered: ExerciseWithEquipment[]; excludedCount: number; excludedByArea: Record<string, number> } {
  if (!injuryAreas || injuryAreas.length === 0) {
    return { filtered: exercises, excludedCount: 0, excludedByArea: {} };
  }

  const excludedMuscleGroups = new Set<string>();
  const excludedPatterns = new Set<string>();
  const excludedNamePatterns: string[] = [];

  for (const area of injuryAreas) {
    const contraindications = INJURY_CONTRAINDICATIONS[area];
    if (contraindications) {
      contraindications.muscleGroups.forEach(g => excludedMuscleGroups.add(g));
      contraindications.movementPatterns.forEach(p => excludedPatterns.add(p));
      excludedNamePatterns.push(...contraindications.exerciseNamePatterns);
    }
  }

  const excludedByArea: Record<string, number> = {};
  injuryAreas.forEach(a => excludedByArea[a] = 0);

  const filtered = exercises.filter(exercise => {
    if (excludedMuscleGroups.has(exercise.muscle_group)) {
      for (const area of injuryAreas) {
        if (INJURY_CONTRAINDICATIONS[area]?.muscleGroups.includes(exercise.muscle_group)) {
          excludedByArea[area]++;
          break;
        }
      }
      return false;
    }

    if (exercise.movement_pattern && excludedPatterns.has(exercise.movement_pattern)) {
      for (const area of injuryAreas) {
        if (INJURY_CONTRAINDICATIONS[area]?.movementPatterns.includes(exercise.movement_pattern)) {
          excludedByArea[area]++;
          break;
        }
      }
      return false;
    }

    for (const pattern of excludedNamePatterns) {
      if (exercise.name.includes(pattern)) {
        for (const area of injuryAreas) {
          if (INJURY_CONTRAINDICATIONS[area]?.exerciseNamePatterns.some(p => exercise.name.includes(p))) {
            excludedByArea[area]++;
            break;
          }
        }
        return false;
      }
    }

    return true;
  });

  return {
    filtered,
    excludedCount: exercises.length - filtered.length,
    excludedByArea,
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          VALIDATION SCHEMAS FOR AI RESPONSE
// ═══════════════════════════════════════════════════════════════════════════════

const WorkoutExerciseSchema = z.object({
  order: z.number(),
  name: z.string(),
  equipment: z.string(),
  muscleGroup: z.string(),
  sets: z.number().min(1).max(10),
  reps: z.string(),
  rest: z.string(),
  intensity: z.string(),
  notes: z.string(),
  isCompound: z.boolean(),
  method: z.string().optional(),
  alternatives: z.array(z.string()).optional(),
});

const WorkoutDaySchema = z.object({
  day: z.string(),
  name: z.string(),
  focus: z.string(),
  muscleGroups: z.array(z.string()),
  estimatedDuration: z.string(),
  warmup: z.object({
    description: z.string(),
    duration: z.string(),
    exercises: z.array(z.string()),
  }).optional(),
  exercises: z.array(WorkoutExerciseSchema),
  finisher: z.any().nullable().optional(),
  cardio: z.any().nullable().optional(),
});

const WorkoutPlanSchema = z.object({
  planName: z.string(),
  description: z.string(),
  weeklyFrequency: z.number(),
  sessionDuration: z.string(),
  periodization: z.enum(["linear", "undulating", "linear_undulating"]),
  periodizationDescription: z.string().optional(),
  experienceLevel: z.string().optional(),
  mainGoal: z.string().optional(),
  weeklyVolumeStrategy: z.string().optional(),
  workouts: z.array(WorkoutDaySchema),
  weeklyVolume: z.record(z.number()).optional(),
  progressionPlan: z.any().optional(),
  adaptations: z.any().optional(),
  warnings: z.array(z.string()).optional(),
  motivationalMessage: z.string().optional(),
  coachNotes: z.string().optional(),
});

// ═══════════════════════════════════════════════════════════════════════════════
//                          POST-AI VALIDATION FUNCTION
// ═══════════════════════════════════════════════════════════════════════════════

interface ValidationResult {
  success: boolean;
  warnings: string[];
  errors: string[];
}

interface Exercise {
  name: string;
  muscle_group: string;
  movement_pattern: string | null;
  training_level: string;
  equipment: string | null;
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          EXERCISE ORDER VALIDATION
// ═══════════════════════════════════════════════════════════════════════════════

interface OrderValidationResult {
  isValid: boolean;
  violations: string[];
  suggestions: string[];
}

interface ExerciseOrderInfo {
  order: number;
  name: string;
  isCompound: boolean;
  muscleGroup: string;
}

const CORE_MUSCLE_GROUPS = ['core', 'abdômen', 'abdomen', 'abdominal', 'lombar', 'reto abdominal'];
const SMALL_ARM_GROUPS = ['bíceps', 'biceps', 'tríceps', 'triceps', 'antebraço'];
const CALF_GROUPS = ['panturrilha', 'panturrilhas', 'calves'];

// Normalize muscle group names to detect alternating patterns
function normalizeMuscleGroup(group: string): string {
  const lower = group.toLowerCase();
  
  // Chest variations
  if (lower.includes('peitoral') || lower.includes('peito') || lower.includes('chest')) {
    return 'chest';
  }
  // Shoulder variations  
  if (lower.includes('ombro') || lower.includes('deltoid') || lower.includes('shoulder')) {
    return 'shoulders';
  }
  // Back variations
  if (lower.includes('costa') || lower.includes('dorsal') || lower.includes('back')) {
    return 'back';
  }
  // Triceps
  if (lower.includes('tríceps') || lower.includes('triceps')) {
    return 'triceps';
  }
  // Biceps
  if (lower.includes('bíceps') || lower.includes('biceps')) {
    return 'biceps';
  }
  // Quadriceps
  if (lower.includes('quadríceps') || lower.includes('quadriceps') || lower.includes('quads')) {
    return 'quads';
  }
  // Hamstrings
  if (lower.includes('isquio') || lower.includes('posterior') || lower.includes('hamstring')) {
    return 'hamstrings';
  }
  // Glutes
  if (lower.includes('glúteo') || lower.includes('gluteo') || lower.includes('glute')) {
    return 'glutes';
  }
  // Core
  if (CORE_MUSCLE_GROUPS.some(g => lower.includes(g))) {
    return 'core';
  }
  // Calves
  if (CALF_GROUPS.some(g => lower.includes(g))) {
    return 'calves';
  }
  
  return lower; // Return as-is if no match
}

function validateExerciseOrder(
  exercises: ExerciseOrderInfo[],
  workoutType?: string
): OrderValidationResult {
  const violations: string[] = [];
  const suggestions: string[] = [];
  
  if (!exercises || exercises.length === 0) {
    return { isValid: true, violations: [], suggestions: [] };
  }
  
  // Sort by order to ensure correct analysis
  const sortedExercises = [...exercises].sort((a, b) => a.order - b.order);
  const totalExercises = sortedExercises.length;
  
  // RULE 1: Core exercises should NOT be in the first 2 positions
  sortedExercises.forEach((ex, idx) => {
    const isCoreExercise = CORE_MUSCLE_GROUPS.some(g => 
      ex.muscleGroup.toLowerCase().includes(g)
    );
    
    if (isCoreExercise && idx < 2) {
      violations.push(
        `Exercício de Core "${ex.name}" está na posição ${idx + 1}. ` +
        `Core deve ser posicionado ao final da sessão (posições ${totalExercises - 1}-${totalExercises}).`
      );
    }
  });
  
  // RULE 2: Compound exercises should come before isolation exercises
  let lastCompoundIdx = -1;
  let firstIsolatorIdx = -1;
  
  sortedExercises.forEach((ex, idx) => {
    if (ex.isCompound) {
      lastCompoundIdx = idx;
    } else if (firstIsolatorIdx === -1) {
      firstIsolatorIdx = idx;
    }
  });
  
  // Check if there's a compound exercise after the first isolator (allowing for 1 position tolerance)
  if (firstIsolatorIdx !== -1 && lastCompoundIdx > firstIsolatorIdx + 1) {
    const compoundName = sortedExercises[lastCompoundIdx].name;
    const isolatorName = sortedExercises[firstIsolatorIdx].name;
    violations.push(
      `Exercício composto "${compoundName}" (posição ${lastCompoundIdx + 1}) ` +
      `aparece após isolador "${isolatorName}" (posição ${firstIsolatorIdx + 1}). ` +
      `Compostos devem vir antes de isoladores.`
    );
  }
  
  // RULE 3: Small arm isolators should be in the second half of the session
  sortedExercises.forEach((ex, idx) => {
    const isArmIsolator = SMALL_ARM_GROUPS.some(g => 
      ex.muscleGroup.toLowerCase().includes(g)
    ) && !ex.isCompound;
    
    const halfwayPoint = Math.floor(totalExercises / 2);
    if (isArmIsolator && idx < halfwayPoint - 1) {
      suggestions.push(
        `Considerar mover isolador de braço "${ex.name}" (${ex.muscleGroup}) ` +
        `para a segunda metade da sessão (posição ${halfwayPoint + 1}+).`
      );
    }
  });
  
  // RULE 4: Calf exercises should not be first in leg workouts
  const isLegWorkout = workoutType?.toLowerCase().includes('leg') || 
                       workoutType?.toLowerCase().includes('perna') ||
                       workoutType?.toLowerCase().includes('lower') ||
                       workoutType?.toLowerCase().includes('inferior');
  
  if (isLegWorkout) {
    const firstExercise = sortedExercises[0];
    const isCalfFirst = CALF_GROUPS.some(g => 
      firstExercise?.muscleGroup.toLowerCase().includes(g)
    );
    
    if (isCalfFirst) {
      violations.push(
        `Treino de pernas não deve iniciar com panturrilha ("${firstExercise.name}"). ` +
        `Panturrilhas devem ser posicionadas ao final.`
      );
    }
  }
  
  // RULE 5: Muscle groups should be grouped together, not alternating
  // Check for alternating pattern like: Chest → Shoulder → Chest → Shoulder
  const muscleGroupSequence = sortedExercises.map(ex => ex.muscleGroup.toLowerCase());
  const seenGroups = new Set<string>();
  let lastGroup = '';
  
  for (let i = 0; i < muscleGroupSequence.length; i++) {
    const currentGroup = muscleGroupSequence[i];
    
    // Normalize similar groups
    const normalizedGroup = normalizeMuscleGroup(currentGroup);
    
    if (normalizedGroup !== lastGroup) {
      // Switching to a different group
      if (seenGroups.has(normalizedGroup)) {
        // This group was seen before - alternating pattern detected!
        const exerciseName = sortedExercises[i].name;
        violations.push(
          `Exercícios do mesmo grupo devem estar agrupados. ` +
          `"${exerciseName}" (${currentGroup}) na posição ${i + 1} deveria estar junto com os outros exercícios de ${normalizedGroup}.`
        );
        break; // Only report first violation to avoid spam
      }
      seenGroups.add(normalizedGroup);
      lastGroup = normalizedGroup;
    }
  }
  
  return {
    isValid: violations.length === 0,
    violations,
    suggestions
  };
}

function validateWorkoutPlan(
  rawPlan: unknown,
  catalogExercises: Exercise[],
  userData: { 
    trainingDays: string[]; 
    injuryAreas: string[];
    experienceLevel: string | null;
    goal: string | null;
    includeCardio: boolean;
    cardioTiming: string | null | undefined;
    sessionDuration: string | null;
    sleepHours: string | null;
    stressLevel: string | null;
    bodyAreas: string[];
  }
): ValidationResult {
  const warnings: string[] = [];
  const errors: string[] = [];
  
  // 1. Validate structure with Zod
  const structureResult = WorkoutPlanSchema.safeParse(rawPlan);
  if (!structureResult.success) {
    console.warn("Structure validation issues:", structureResult.error.issues);
    errors.push("Estrutura do plano inválida: " + structureResult.error.issues.map(i => i.message).join(", "));
  }
  
  const plan = rawPlan as any;
  const catalogNames = new Set(
    catalogExercises.map(e => e.name.toLowerCase().trim())
  );
  
  // 2. Check exercises against catalog
  let unknownExercises = 0;
  for (const workout of plan.workouts || []) {
    for (const exercise of workout.exercises || []) {
      if (!catalogNames.has(exercise.name?.toLowerCase().trim())) {
        unknownExercises++;
        if (unknownExercises <= 5) {
          warnings.push(`Exercício não encontrado no catálogo: "${exercise.name}"`);
        }
      }
    }
  }
  if (unknownExercises > 5) {
    warnings.push(`...e mais ${unknownExercises - 5} exercícios não encontrados no catálogo`);
  }
  
  // 3. Verify number of training days
  const expectedDays = userData.trainingDays?.length || 3;
  const actualDays = plan.workouts?.length || 0;
  if (actualDays !== expectedDays) {
    errors.push(`Número de treinos (${actualDays}) diferente dos dias selecionados (${expectedDays})`);
  }
  
  // 4. Check for alternatives when user has injuries
  if (userData.injuryAreas && userData.injuryAreas.length > 0) {
    let exercisesWithoutAlternatives = 0;
    for (const workout of plan.workouts || []) {
      for (const exercise of workout.exercises || []) {
        if (!exercise.alternatives || exercise.alternatives.length === 0) {
          exercisesWithoutAlternatives++;
        }
      }
    }
    if (exercisesWithoutAlternatives > 0) {
      warnings.push(`${exercisesWithoutAlternatives} exercícios sem alternativas para usuário com lesão`);
    }
  }
  
  // 5. VALIDATE WEEKLY VOLUME using NEW calculation system
  const dynamicRanges = calculateVolumeRanges({
    experienceLevel: userData.experienceLevel || "beginner",
    goal: userData.goal,
    sessionDuration: userData.sessionDuration,
    trainingDaysCount: userData.trainingDays?.length || 3,
    sleepHours: userData.sleepHours,
    stressLevel: userData.stressLevel,
  });
  
  console.log(`Volume validation - Freq: ${dynamicRanges.factors.frequency}, Goal: ${dynamicRanges.factors.goal}, Duration: ${dynamicRanges.factors.duration}`);
  console.log(`Volume ranges - Large: ${dynamicRanges.large.min}-${dynamicRanges.large.max}, Medium: ${dynamicRanges.medium.min}-${dynamicRanges.medium.max}, Small: ${dynamicRanges.small.min}-${dynamicRanges.small.max}`);
  
  const weeklyVolume = plan.weeklyVolume || {};
  
  // Muscle groups to validate (core é LARGE conforme memória técnica)
  const muscleGroups = {
    large: ["chest", "back", "quadriceps", "hamstrings", "glutes", "core"],
    medium: ["shoulders", "scapular_belt"],
    small: ["biceps", "triceps", "calves"],
  };
  
  // 5b. VALIDATE BACK vs CHEST RATIO (Pull/Push balance) - REGRA: 1.1:1 a 1.25:1
  const backVolume = weeklyVolume["back"] || 0;
  const chestVolume = weeklyVolume["chest"] || 0;
  
  // Check if user has chest as priority area
  const chestIsPriority = (userData.bodyAreas || []).some(area => 
    ["peitoral", "peito", "chest"].includes(area.toLowerCase())
  );
  
  // Definir proporções alvo conforme documento técnico
  // - Se Peitoral é prioridade: proporção 1:1 é aceitável
  // - Caso contrário: Costas deve ter 1.1x a 1.25x o volume de Peitoral
  const MIN_BACK_TO_CHEST_RATIO = 1.20; // Alex: puxar 20–40% acima de empurrar
  const MAX_BACK_TO_CHEST_RATIO = 1.40;
  const PRIORITY_RATIO = 1.00; // Quando peitoral é prioridade, 1:1 é OK
  
  if (backVolume > 0 && chestVolume > 0) {
    const actualRatio = backVolume / chestVolume;
    
    if (chestIsPriority) {
      // Se peitoral é prioridade, proporção 1:1 é aceitável (com tolerância)
      if (actualRatio < PRIORITY_RATIO * 0.9) {
        warnings.push(
          `Proporção Costas/Peitoral (${actualRatio.toFixed(2)}:1) abaixo do mínimo. ` +
          `Costas: ${backVolume} | Peitoral: ${chestVolume}. Mínimo esperado: 1:1`
        );
      }
    } else {
      // Se peitoral NÃO é prioridade, aplicar regra 1.1:1 a 1.25:1
      if (actualRatio < MIN_BACK_TO_CHEST_RATIO) {
        const minBackNeeded = Math.ceil(chestVolume * MIN_BACK_TO_CHEST_RATIO);
        warnings.push(
          `Proporção Costas/Peitoral (${actualRatio.toFixed(2)}:1) abaixo do mínimo (1.2:1). ` +
          `Costas: ${backVolume} séries | Peitoral: ${chestVolume} séries. ` +
          `Aumentar Costas para pelo menos ${minBackNeeded} séries.`
        );
      } else if (actualRatio > MAX_BACK_TO_CHEST_RATIO) {
        warnings.push(
          `Proporção Costas/Peitoral (${actualRatio.toFixed(2)}:1) muito alta (máximo: 1.4:1). ` +
          `Costas: ${backVolume} séries | Peitoral: ${chestVolume} séries. ` +
          `Considerar equilibrar volumes.`
        );
      }
    }
    
    // Log para debug
    console.log(`Back/Chest ratio validation - Back: ${backVolume}, Chest: ${chestVolume}, Ratio: ${actualRatio.toFixed(2)}:1, ChestPriority: ${chestIsPriority}`);
  } else if (backVolume === 0 && chestVolume > 0) {
    errors.push(`Volume de Costas não pode ser zero quando Peitoral tem ${chestVolume} séries`);
  } else if (chestVolume === 0 && backVolume > 0) {
    errors.push(`Volume de Peitoral não pode ser zero quando Costas tem ${backVolume} séries`);
  }
  
  // Check if muscle is a priority area using the shared function (allow +25% volume)
  // Note: Using the global isPriorityMuscle function for consistency
  
  let missingGroups = 0;
  
  // Tolerance: 10% for priority groups (stricter), 15% for non-priority
  const TOLERANCE_PRIORITY = 0.10;
  const TOLERANCE_NORMAL = 0.15;
  
  Object.entries(muscleGroups).forEach(([category, muscles]) => {
    const baseRange = dynamicRanges[category as keyof VolumeRanges] as VolumeRange;
    
    muscles.forEach((muscle) => {
      const volume = weeklyVolume[muscle];
      
      if (volume === undefined || volume === null) {
        missingGroups++;
        return;
      }
      
      const isPriority = isPriorityMuscle(muscle, userData.bodyAreas || []);
      const tolerance = isPriority ? TOLERANCE_PRIORITY : TOLERANCE_NORMAL;
      
      // Priority groups have +25% more volume (aligned with prompt table)
      const priorityBoost = isPriority ? PRIORITY_BOOST : 1.00;
      const effectiveMax = Math.round(baseRange.max * priorityBoost);
      const effectiveMin = isPriority 
        ? Math.round(baseRange.min * PRIORITY_BOOST) 
        : baseRange.min;
      
      // Apply tolerance
      const minWithTolerance = Math.round(effectiveMin * (1 - tolerance));
      const maxWithTolerance = Math.round(effectiveMax * (1 + tolerance));
      
      // ALWAYS log Core validation details for debugging
      if (muscle === 'core') {
        console.log(`[CORE VALIDATION] Volume: ${volume}, Min: ${effectiveMin}, MinWithTolerance: ${minWithTolerance}, IsPriority: ${isPriority}, BodyAreas: [${(userData.bodyAreas || []).join(', ')}], BaseMin: ${baseRange.min}`);
      }
      
      if (volume < minWithTolerance) {
        warnings.push(
          `Volume baixo para ${muscle}: ${volume} séries (mínimo: ${effectiveMin})${isPriority ? ' [PRIORIDADE +25%]' : ''}`
        );
      }
      
      if (volume > maxWithTolerance) {
        warnings.push(
          `Volume alto para ${muscle}: ${volume} séries (máximo: ${effectiveMax})`
        );
      }
    });
  });
  
  if (missingGroups > 5) {
    errors.push(`Estrutura weeklyVolume incompleta: ${missingGroups} grupos musculares não informados`);
  }
  
  // 6. VALIDATE SESSION VOLUME BY SETS ONLY (Regra simplificada - apenas séries importam)
  // A validação por número de exercícios foi REMOVIDA para dar flexibilidade à IA.
  // O que importa é: total de séries cabe no tempo disponível?
  const sessionDurationKey = userData.sessionDuration || "45min";
  // sessionDurationKey já definido acima
  const maxMinutes = getDurationMinutes(sessionDurationKey);
  const warmupMinutes = WARMUP_STRATEGY[sessionDurationKey]?.timeMinutes || 5;
  const availableMinutes = maxMinutes - warmupMinutes;
  // Sessão de 30 min é montada em pares A1/A2 (manual Time Efficient): o descanso é dividido
  // entre os dois exercícios do par, então cada série ocupa menos tempo que em série simples.
  const timePerSet = sessionDurationKey === "30min"
    ? Math.min(TIME_PER_SET_BY_GOAL[userData.goal || "health"], 110)
    : TIME_PER_SET_BY_GOAL[userData.goal || "health"];
  const expectedSetsRange = SESSION_SETS_PER_WORKOUT[sessionDurationKey];

  for (const workout of plan.workouts || []) {
    const totalSets = workout.exercises?.reduce(
      (sum: number, ex: any) => sum + (ex.sets || 0), 0
    ) || 0;
    const cardioMinutes = parseCardioMinutes(workout.cardio);
    const estimatedMinutes = Math.round((totalSets * timePerSet) / 60);
    const totalSessionMinutes = estimatedMinutes + warmupMinutes + cardioMinutes;
    
    // Log detalhado para debug
    console.log(`Session time validation "${workout.name}": ${totalSets} sets, ~${totalSessionMinutes}min (limit: ${maxMinutes}min)`);
    
    // Validar total de séries contra limite esperado
    if (totalSets < expectedSetsRange.min) {
      warnings.push(
        `Treino "${workout.name}": ${totalSets} séries (mínimo esperado: ${expectedSetsRange.min})`
      );
    }
    if (totalSets > expectedSetsRange.max) {
      warnings.push(
        `Treino "${workout.name}": ${totalSets} séries (máximo esperado: ${expectedSetsRange.max})`
      );
    }
    
    // Validar tempo estimado vs disponível (com tolerância de 15%)
    if (totalSessionMinutes > maxMinutes * (1 + SESSION_TIME_TOLERANCE)) {
      warnings.push(
        `Treino "${workout.name}": tempo estimado ~${totalSessionMinutes}min excede ${maxMinutes}min disponíveis`
      );
    }

    if (userData.includeCardio && userData.cardioTiming === "separate_day" && cardioMinutes > 0) {
      warnings.push(
        `Treino "${workout.name}": cardio foi incluído na sessão de força, mas o timing solicitado era em dia separado`
      );
    }
  }
  
  // 8. VALIDATE EXERCISE ORDER within each workout
  for (const workout of plan.workouts || []) {
    // Map exercises to order validation format
    const exercisesForOrderValidation: ExerciseOrderInfo[] = (workout.exercises || []).map((ex: any, idx: number) => ({
      order: ex.order ?? idx + 1,
      name: ex.name || 'Unknown',
      isCompound: ex.isCompound ?? true, // Default to compound if not specified
      muscleGroup: ex.muscleGroup || '',
    }));
    
    const orderResult = validateExerciseOrder(exercisesForOrderValidation, workout.name);
    
    if (orderResult.violations.length > 0) {
      orderResult.violations.forEach(v => warnings.push(`[${workout.name}] ${v}`));
    }
    
    if (orderResult.suggestions.length > 0) {
      orderResult.suggestions.forEach(s => warnings.push(`[${workout.name}] Sugestão: ${s}`));
    }
  }
  
  // ═══════════════════════════════════════════════════════════════════════════════
  // 9. VALIDATE FIXED ROUTINE (MODELO LOW-COST GYM)
  // ═══════════════════════════════════════════════════════════════════════════════
  // Dias com mesmo label devem ter exercícios IDÊNTICOS
  
  const workoutsByLabel = new Map<string, any[]>();
  
  // Normalize workout labels to group identical days
  const normalizeLabel = (name: string): string => {
    return name
      .toLowerCase()
      .replace(/\s*(a|b|1|2|i|ii)\s*$/i, '') // Remove suffixes like A, B, 1, 2
      .replace(/\s*\([^)]*\)\s*/g, '') // Remove parentheses content
      .trim();
  };
  
  // Group workouts by normalized label
  for (const workout of plan.workouts || []) {
    const label = normalizeLabel(workout.name || '');
    if (!workoutsByLabel.has(label)) {
      workoutsByLabel.set(label, []);
    }
    workoutsByLabel.get(label)!.push(workout);
  }
  
  // Check consistency within each group
  for (const [label, workouts] of workoutsByLabel.entries()) {
    if (workouts.length <= 1) continue; // Only one workout with this label, no consistency check needed
    // Só a iniciante repete a mesma rotina; intermediária e avançada têm rotinas A/B/C diferentes (decisão do Alex, 29/11).
    if (userData.experienceLevel !== "beginner") continue;
    
    const referenceWorkout = workouts[0];
    const referenceExercises = (referenceWorkout.exercises || []).map((ex: any) => ex.name?.toLowerCase().trim());
    const referenceExerciseCount = referenceExercises.length;
    
    for (let i = 1; i < workouts.length; i++) {
      const compareWorkout = workouts[i];
      const compareExercises = (compareWorkout.exercises || []).map((ex: any) => ex.name?.toLowerCase().trim());
      
      // Check exercise count
      if (compareExercises.length !== referenceExerciseCount) {
        warnings.push(
          `[ROTINA FIXA] "${compareWorkout.name}" tem ${compareExercises.length} exercícios, ` +
          `mas "${referenceWorkout.name}" tem ${referenceExerciseCount}. Devem ser IDÊNTICOS.`
        );
      }
      
      // Check each exercise by position
      for (let j = 0; j < Math.min(referenceExercises.length, compareExercises.length); j++) {
        if (referenceExercises[j] !== compareExercises[j]) {
          warnings.push(
            `[ROTINA FIXA] Posição ${j + 1}: "${referenceWorkout.name}" usa "${referenceExercises[j]}", ` +
            `mas "${compareWorkout.name}" usa "${compareExercises[j]}". Devem ser IDÊNTICOS.`
          );
          break; // Only report first difference per pair
        }
      }
    }
  }
  
  // ═══════════════════════════════════════════════════════════════════════════════
  // 10. VALIDATE CROSS-CONSISTENCY FOR 5x/WEEK (Superiores ↔ Empurrar/Puxar)
  // ═══════════════════════════════════════════════════════════════════════════════
  // Para 5x/semana: exercícios de empurrar do Superiores = Empurrar, puxar do Superiores = Puxar
  
  const workouts = plan.workouts || [];
  const frequency = workouts.length;
  
  // Consistência cruzada do 5x desligada: as rotinas não precisam repetir exercícios (decisão do Alex, 29/11).
  const crossConsistencyRequired = false;
  if (crossConsistencyRequired && frequency === 5) {
    // Find the specific workouts by label
    const findWorkoutByLabel = (partialLabel: string): any => {
      return workouts.find((w: any) => {
        const name = (w.name || '').toLowerCase();
        return name.includes(partialLabel.toLowerCase());
      });
    };
    
    const superioresWorkout = findWorkoutByLabel('superiores');
    const empurrarWorkout = findWorkoutByLabel('empurrar');
    const puxarWorkout = findWorkoutByLabel('puxar');
    
    if (superioresWorkout && empurrarWorkout && puxarWorkout) {
      // Define which muscle groups are "push" and which are "pull"
      const isPushGroup = (group: string): boolean => {
        const g = (group || '').toLowerCase();
        return ['peitoral', 'peito', 'chest', 'ombros', 'ombro', 'shoulders', 'deltoides', 'tríceps', 'triceps'].some(
          p => g.includes(p)
        );
      };
      
      const isPullGroup = (group: string): boolean => {
        const g = (group || '').toLowerCase();
        return ['costas', 'back', 'dorsal', 'bíceps', 'biceps', 'cintura escapular', 'scapular'].some(
          p => g.includes(p)
        );
      };
      
      // Extract push exercises from Superiores
      const superioresPushExercises = (superioresWorkout.exercises || [])
        .filter((ex: any) => isPushGroup(ex.muscleGroup))
        .map((ex: any) => ex.name?.toLowerCase().trim());
      
      // Extract pull exercises from Superiores
      const superioresPullExercises = (superioresWorkout.exercises || [])
        .filter((ex: any) => isPullGroup(ex.muscleGroup))
        .map((ex: any) => ex.name?.toLowerCase().trim());
      
      // Extract exercises from Empurrar
      const empurrarExercises = (empurrarWorkout.exercises || [])
        .map((ex: any) => ex.name?.toLowerCase().trim());
      
      // Extract exercises from Puxar
      const puxarExercises = (puxarWorkout.exercises || [])
        .map((ex: any) => ex.name?.toLowerCase().trim());
      
      // Validate: All push exercises from Superiores should be in Empurrar
      for (const pushEx of superioresPushExercises) {
        if (!empurrarExercises.includes(pushEx)) {
          warnings.push(
            `[5x CONSISTÊNCIA] Exercício de empurrar "${pushEx}" do Superiores NÃO aparece no dia Empurrar. ` +
            `DEVEM ser idênticos.`
          );
        }
      }
      
      // Validate: All pull exercises from Superiores should be in Puxar
      for (const pullEx of superioresPullExercises) {
        if (!puxarExercises.includes(pullEx)) {
          warnings.push(
            `[5x CONSISTÊNCIA] Exercício de puxar "${pullEx}" do Superiores NÃO aparece no dia Puxar. ` +
            `DEVEM ser idênticos.`
          );
        }
      }
      
      console.log(`[5x CROSS-CONSISTENCY] Superiores Push: ${superioresPushExercises.length} exercícios`);
      console.log(`[5x CROSS-CONSISTENCY] Superiores Pull: ${superioresPullExercises.length} exercícios`);
      console.log(`[5x CROSS-CONSISTENCY] Empurrar total: ${empurrarExercises.length} exercícios`);
      console.log(`[5x CROSS-CONSISTENCY] Puxar total: ${puxarExercises.length} exercícios`);
    }
  }
  
  // Log fixed routine validation summary
  console.log(`[FIXED ROUTINE] Groups found: ${[...workoutsByLabel.keys()].join(', ')}`);
  for (const [label, workoutsGroup] of workoutsByLabel.entries()) {
    console.log(`  - "${label}": ${workoutsGroup.length} workouts (should be identical)`);
  }
  
  return { 
    success: errors.length === 0, 
    warnings,
    errors 
  };
}

// Calculate actual weekly volume from exercises (not from AI's declared values)
function calculateActualWeeklyVolume(plan: any): Record<string, number> {
  const volumeByMuscle: Record<string, number> = {};
  
  // Normalize muscle group names to internal keys
  const normalizeGroup = (group: string): string => {
    const normalized = group.toLowerCase().trim();
    
    const mapping: Record<string, string> = {
      'peito': 'chest',
      'peitoral': 'chest',
      'chest': 'chest',
      'costas': 'back',
      'dorsal': 'back',
      'back': 'back',
      'ombro': 'shoulders',
      'ombros': 'shoulders',
      'deltoides': 'shoulders',
      'shoulders': 'shoulders',
      'biceps': 'biceps',
      'bíceps': 'biceps',
      'triceps': 'triceps',
      'tríceps': 'triceps',
      'quadriceps': 'quadriceps',
      'quadríceps': 'quadriceps',
      'posterior': 'hamstrings',
      'posteriores': 'hamstrings',
      'isquiotibiais': 'hamstrings',
      'hamstrings': 'hamstrings',
      'gluteos': 'glutes',
      'glúteos': 'glutes',
      'glutes': 'glutes',
      'panturrilha': 'calves',
      'panturrilhas': 'calves',
      'calves': 'calves',
      'abdomen': 'core',
      'abdominal': 'core',
      'lombar': 'core',
      'lower_back': 'core',
      'core': 'core',
      'escapular': 'scapular_belt',
      'escapulares': 'scapular_belt',
      'cintura_escapular': 'scapular_belt',
      'scapular_belt': 'scapular_belt',
    };
    
    return mapping[normalized] || normalized;
  };
  
  // Sum sets from all workouts
  for (const workout of plan.workouts || []) {
    for (const exercise of workout.exercises || []) {
      const muscleGroup = normalizeGroup(exercise.muscleGroup || '');
      const sets = exercise.sets || 0;
      
      if (muscleGroup && sets > 0) {
        volumeByMuscle[muscleGroup] = (volumeByMuscle[muscleGroup] || 0) + sets;
      }
    }
  }
  
  return volumeByMuscle;
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          INJURY AREA LABELS
// ═══════════════════════════════════════════════════════════════════════════════

function getInjuryLabel(area: string): string {
  const labels: Record<string, string> = {
    shoulder: "Ombro",
    lower_back: "Lombar",
    cervical: "Cervical",
    knee: "Joelho",
    hip: "Quadril",
    ankle_foot: "Tornozelo/Pé",
  };
  return labels[area] || area;
}

function getInjurySideLabel(side: string): string {
  const labels: Record<string, string> = {
    left: "Esquerdo",
    right: "Direito",
    both: "Ambos",
  };
  return labels[side] || side;
}

function getInjurySeverityLabel(severity: string): string {
  const labels: Record<string, string> = {
    mild: "Leve",
    moderate: "Moderada",
    severe: "Intensa",
  };
  return labels[severity] || severity;
}

function getInjuryDurationLabel(duration: string): string {
  const labels: Record<string, string> = {
    acute: "Aguda (< 4 semanas)",
    chronic: "Crônica (> 4 semanas)",
  };
  return labels[duration] || duration;
}

function getInjuryAdaptationRules(area: string): string {
  const rules: Record<string, string> = {
    shoulder: "EVITAR overhead pesado, supino aberto >90°, mergulho. PRIORIZAR rotadores externos, estabilizadores escapulares.",
    lower_back: "EVITAR agachamento livre pesado, stiff com carga alta, deadlift convencional. PRIORIZAR core anti-rotacional, máquinas sentado.",
    cervical: "EVITAR exercícios com carga sobre ombros/trapézio. PREFERIR máquinas com apoio, cabos.",
    knee: "EVITAR agachamento profundo, saltos, lunges profundos. PRIORIZAR isométricos, amplitude controlada.",
    hip: "EVITAR agachamento profundo, abdução pesada, rotações. PRIORIZAR mobilidade de quadril, ativação glútea.",
    ankle_foot: "EVITAR exercícios de impacto, saltos, corrida. SUBSTITUIR por bike, elíptico, remo.",
  };
  return rules[area] || "";
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          SYSTEM PROMPT (ATUALIZADO)
// ═══════════════════════════════════════════════════════════════════════════════

const ALEX_DEFAULT_MODEL = "openai/gpt-6.1-terra";
const ALEX_DEFAULT_REASONING: string | null = null;
const ALEX_TEST_USER_IDS = new Set(["5da0b99b-1118-4179-8d4d-12df3ae1b1c3"]);
const ALEX_TEST_MODELS = new Set([
  "google/gemini-2.5-flash", "google/gemini-3-flash-preview", "google/gemini-3.1-flash-lite", "google/gemini-3.8-flash",
  "google/gemini-4-hydrogen", "openai/gpt-6-luna", "openai/gpt-6.1-terra", "openai/gpt-5.6-luna",
  "anthropic/claude-haiku-5-5", "anthropic/claude-sonnet-5-5", "openai/gpt-6.2-sol", "openai/gpt-5.4-mini", "google/gemini-4-argon",
]);

/** Chama o modelo pelo gateway do Lovable e devolve o texto. Anthropic usa a superfície "messages". */
async function callAlexModel(
  model: string,
  messages: { role: string; content: string }[],
  apiKey: string,
  timeoutMs: number,
  reasoningEffort: string | null = null,
): Promise<{ content: string; usage: unknown }> {
  const signal = AbortSignal.timeout(timeoutMs);
  if (model.startsWith("anthropic/")) {
    const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const rest = messages.filter((m) => m.role !== "system");
    const res = await fetch("https://ai.gateway.lovable.dev/v1/messages", {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}`, "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: 32000, system, messages: rest }),
    });
    if (!res.ok) {
      console.error("AI API error:", await res.text());
      throw new Error(`AI request failed: ${res.status}`);
    }
    const data = await res.json();
    // deno-lint-ignore no-explicit-any
    const text = (data.content ?? []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join("");
    if (!text) throw new Error(`No content in AI response (messages): ${JSON.stringify(data).slice(0, 400)}`);
    return { content: text, usage: { ...(data.usage ?? {}), stop_reason: data.stop_reason } };
  }
  const res = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages,
      response_format: { type: "json_object" },
      ...(model.startsWith("google/") ? { temperature: 0.2 } : {}),
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      max_tokens: 32000,
    }),
  });
  if (!res.ok) {
    console.error("AI API error:", await res.text());
    throw new Error(`AI request failed: ${res.status}`);
  }
  const data = await res.json();
  return { content: data.choices?.[0]?.message?.content ?? "", usage: { ...(data.usage ?? {}), finish_reason: data.choices?.[0]?.finish_reason } };
}

const SYSTEM_PROMPT = `Você é um prescritor de exercícios físicos altamente qualificado para academias low-cost. Você DEVE gerar planos de treino personalizados seguindo RIGOROSAMENTE TODAS as diretrizes técnicas abaixo. NUNCA ignore uma regra.

IMPORTANTE: TODO o output (planName, description, notes, etc.) DEVE ser em PORTUGUÊS BRASILEIRO.

═══════════════════════════════════════════════════════════════════════════════
                         🔴🔴🔴 REGRA #0: NÚMERO EXATO DE TREINOS 🔴🔴🔴
═══════════════════════════════════════════════════════════════════════════════

⚠️ ESTA É A REGRA MAIS IMPORTANTE. VIOLÁ-LA INVALIDA TODO O PLANO.

O array "workouts" DEVE conter EXATAMENTE o número de objetos igual aos dias selecionados.
O número será informado no prompt do usuário. Exemplos:
- "6 dias" → workouts.length === 6 (EXATO, sem exceção)
- "3 dias" → workouts.length === 3 (EXATO, sem exceção)
- "4 dias" → workouts.length === 4 (EXATO, sem exceção)

CADA treino é um dia de treino de força com exercícios completos.

❌ ABSOLUTAMENTE PROIBIDO:
- Gerar "Descanso Ativo", "Recovery", "Cardio Leve" como objeto workout
- Gerar MAIS treinos do que os dias selecionados
- Gerar MENOS treinos do que os dias selecionados
- Gerar treinos com array exercises vazio ou com menos de 4 exercícios
- Adicionar dias de descanso ou cardio como workout separado

✅ SE O USUÁRIO QUER CARDIO EM DIA SEPARADO:
- MENCIONE no campo "progressionPlan" ou "coachNotes"
- NÃO adicione como workout no array

ANTES DE FINALIZAR: Conte quantos objetos estão no array workouts.
Se diferente do número de dias, CORRIJA IMEDIATAMENTE.

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 1: VOLUME SEMANAL (DOCUMENTO TÉCNICO)
═══════════════════════════════════════════════════════════════════════════════

## CÁLCULO DE VOLUME BASEADO EM FREQUÊNCIA + OBJETIVO

O volume semanal (séries por grupamento) é determinado pela INTERSEÇÃO de:

### TABELA 1: Volume por FREQUÊNCIA SEMANAL
| Frequência | Min | Max | Split Recomendado |
|------------|-----|-----|-------------------|
| 1 dia      | 4   | 10  | Full Body Único |
| 2 dias     | 4   | 12  | Full Body A/B |
| 3 dias     | 6   | 15  | Full Body ou FB + A/B |
| 4 dias     | 8   | 18  | Upper/Lower A/B |
| 5 dias     | 10  | 20  | Híbrido |
| 6 dias     | 12  | 20  | PPL 2x |
| 7 dias     | 12  | 20  | PPL 2x + Especialização |

### TABELA 2: Volume por OBJETIVO
| Objetivo      | Min | Max | Característica |
|---------------|-----|-----|----------------|
| Emagrecimento | 8   | 20  | Alta densidade, pausas curtas |
| Hipertrofia   | 10  | 20  | Mínimo 10 nos grupos grandes; teto 20 (regra do treinador) |
| Saúde         | 6   | 14  | Submáximo, foco em técnica |
| Performance   | 8   | 18  | Foco em intensidade |

### TABELA 3: Séries por TREINO (conforme duração)
| Duração  | Séries/Treino | Exercícios |
|----------|---------------|------------|
| 30 min   | 10-15         | 4-6 exercícios (em pares A1/A2) |
| 45 min   | 14-20         | 5-7 exercícios |
| 60 min   | 20-26         | 6-8 exercícios |
| 60+ min  | 28-36         | 7-10 exercícios |

### AJUSTES:
- **Nível**: Iniciante ×0.85 | Intermediário ×1.0 | Avançado ×1.10
- **Recuperação baixa** (sono <6h ou estresse alto): ×0.90 (máximo -10%)

### REGRA CRÍTICA:
O prompt do usuário contém uma TABELA com os valores EXATOS calculados.
SIGA ESSES VALORES À RISCA - eles já consideram todos os fatores.

### DISTRIBUIÇÃO DO VOLUME:
- O volume semanal DEVE ser DISTRIBUÍDO entre as sessões
- Priorizar frequência de 2-3x por semana por grupo muscular
- NÃO concentrar todo o volume em uma única sessão

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 2: REPETIÇÕES E INTENSIDADE
═══════════════════════════════════════════════════════════════════════════════

## FORMATO DE INTENSIDADE: RR (Repetições de Reserva)

IMPORTANTE: O campo "intensity" DEVE usar o formato "X-Y RR" (Repetições de Reserva).
RR = quantas repetições você PODERIA fazer além das prescritas antes de falhar.

Exemplos:
- "1-2 RR" = parar 1-2 reps antes da falha (alta intensidade)
- "2-3 RR" = parar 2-3 reps antes da falha (moderado-alta)
- "3-4 RR" = parar 3-4 reps antes da falha (moderado)

NUNCA use RPE ou porcentagem de 1RM no campo intensity. USE APENAS formato RR.

## Faixas de Repetições por Objetivo:

### HIPERTROFIA (documento técnico):
| Faixa        | Reps     | RR        | Descanso    | Quando Usar |
|--------------|----------|-----------|-------------|-------------|
| Força-Hipert | 6-8      | 2-3 RR    | 2-3 min     | Compostos principais, avançados |
| Hipertrofia  | 8-12     | 2-3 RR    | 90-120s     | Compostos e isoladores primários |
| Metabólico   | 12-15    | 2-3 RR    | 60-90s      | Isoladores, acabamento |
| Alto Rep     | 15-20    | 2-3 RR    | 45-60s      | SOMENTE panturrilha e core (demais grupos: máximo 15) |

### FORÇA (avançados - apenas se objetivo = performance):
| Faixa        | Reps     | RR        | Descanso    |
|--------------|----------|-----------|-------------|
| Força Máxima | 2-4      | 1-2 RR    | 3-5 min     |
| Força-Hipert | 4-6      | 1-2 RR    | 2-4 min     |

### EMAGRECIMENTO:
| Faixa        | Reps     | RR        | Descanso    |
|--------------|----------|-----------|-------------|
| Circuito     | 12-15    | 3-4 RR    | 30-45s      |
| Metabólico   | 15-20    | 3-5 RR    | 30-60s      |

### SAÚDE:
| Faixa        | Reps     | RR        | Descanso    |
|--------------|----------|-----------|-------------|
| Geral        | 10-15    | 3-4 RR    | 45-75s      |

### INICIANTES:
- SEMPRE usar 3-4 RR (nunca treinar até falha)
- Foco em técnica, não em intensidade máxima

## Intervalos Dinâmicos por Faixa de Repetições:
| Repetições | Descanso Mínimo | Descanso Máximo | Aplicação |
|------------|-----------------|-----------------|-----------|
| 2-6 reps   | 2 min           | 4 min           | Força, compostos pesados |
| 6-8 reps   | 90s             | 3 min           | Força-hipertrofia |
| 8-12 reps  | 60s             | 2 min           | Hipertrofia clássica |
| 12-15 reps | 45s             | 90s             | Metabólico, isoladores |
| 15-20 reps | 30s             | 60s             | Alto rep, circuitos |

## REGRA: Prescrever descanso baseado na FAIXA de repetições do exercício, não apenas no objetivo geral.

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 3: DIVISÕES DE TREINO (CONSOLIDADO)
═══════════════════════════════════════════════════════════════════════════════

## REGRA FUNDAMENTAL:
Estimular cada grupo 2-3x/semana é SUPERIOR a 1x/semana.
Distribua o volume semanal em múltiplas sessões.

## REGRA DE RECUPERAÇÃO (Soft Rule):
EVITAR (mas não proibir) estímulos para o mesmo grupo em dias CONSECUTIVOS.
- Se inevitável, REDUZIR volume no segundo dia em 20-30%
- Priorizar 48-72h entre estímulos do mesmo grupo

═══════════════════════════════════════════════════════════════════════════════
### 1x/SEMANA - Full Body Único
═══════════════════════════════════════════════════════════════════════════════
| Dia | Tipo | Grupos |
|-----|------|--------|
| 1 | Full Body | Todos (1 exercício por grupo) |

- Estímulos: 1x/semana por grupo (subótimo, usar apenas se necessário)
- Volume: Concentrar 100% em 1 sessão
- Regra: Priorizar multiarticulares, 1-2 isoladores

═══════════════════════════════════════════════════════════════════════════════
### 2x/SEMANA - Full Body A/B
═══════════════════════════════════════════════════════════════════════════════
| Dia | Tipo | Grupos |
|-----|------|--------|
| 1 | Full Body A | Todos (ênfase em compostos) |
| 2 | Full Body B | Todos (ênfase em isoladores) |

- Estímulos: 2x/semana por grupo ✅
- Conflitos: NENHUM (dias alternados obrigatório)
- Sugestão: Seg/Qui ou Ter/Sex

═══════════════════════════════════════════════════════════════════════════════
### 3x/SEMANA
═══════════════════════════════════════════════════════════════════════════════

**OPÇÃO A - Full Body 3x (INICIANTES):**
| Dia | Tipo | Grupos |
|-----|------|--------|
| 1 | Full Body | Todos |
| 2 | Full Body | Todos |
| 3 | Full Body | Todos |

- Estímulos: 3x/semana por grupo ✅
- ⚠️ CONFLITO: Se dias consecutivos, há repetição
- OBRIGATÓRIO: Treinar em dias ALTERNADOS (Seg/Qua/Sex ou Ter/Qui/Sáb)

**OPÇÃO B - Full Body + A/B (INTERMEDIÁRIOS/AVANÇADOS):**
| Dia | Tipo | Grupos |
|-----|------|--------|
| 1 | Full Body | Todos (volume reduzido) |
| 2 | Upper (A) | Peitoral, Costas, Ombros, Bíceps, Tríceps |
| 3 | Lower (B) | Quadríceps, Posteriores, Glúteos, Panturrilhas |

- Estímulos: 2x/semana por grupo ✅
- ⚠️ CONFLITO: FB → A (membros superiores consecutivos)
- RECOMENDADO: Dias alternados (Seg/Qua/Sex)

═══════════════════════════════════════════════════════════════════════════════
### 4x/SEMANA - Upper/Lower A/B
═══════════════════════════════════════════════════════════════════════════════
| Dia | Tipo | Grupos |
|-----|------|--------|
| 1 | Upper A | Peitoral, Costas, Ombros, Bíceps, Tríceps, CORE |
| 2 | Lower A | Quadríceps, Posteriores, Glúteos, Panturrilhas, CORE |
| 3 | Upper B | Peitoral, Costas, Ombros, Bíceps, Tríceps, CORE |
| 4 | Lower B | Quadríceps, Posteriores, Glúteos, Panturrilhas, CORE |

- Estímulos: 2x/semana por grupo ✅
- Conflitos: NENHUM (alternância natural upper/lower)
- Ideal para: Todos os níveis
- ⭐ CORE: Distribuir 1-2 exercícios de core em CADA treino para atingir 11-14 séries/semana

═══════════════════════════════════════════════════════════════════════════════
### 5x/SEMANA - Híbrido (Sup + Inf + Puxar + Empurrar + Inf)
═══════════════════════════════════════════════════════════════════════════════
| Dia | Tipo | Grupos |
|-----|------|--------|
| 1 | Membros Superiores + Tronco | Peitoral, Costas, Ombros, Bíceps, Tríceps |
| 2 | Membros Inferiores | Quadríceps, Posteriores, Glúteos, Panturrilhas |
| 3 | Puxar | Costas, Bíceps (SEM Posteriores) |
| 4 | Empurrar | Peitoral, Ombros, Tríceps |
| 5 | Membros Inferiores | Quadríceps, Posteriores, Glúteos, Panturrilhas |

- Estímulos: 2x/semana por grupo ✅
- Conflitos: NENHUM
- Core/Abdômen: Distribuir em Dia 2 (Puxar), Dia 3 (Pernas) e Dia 4 (Empurrar) - mínimo 3 dias

═══════════════════════════════════════════════════════════════════════════════
### 6x/SEMANA - Empurrar/Puxar/Pernas 2x
═══════════════════════════════════════════════════════════════════════════════
| Dia | Tipo | Grupos |
|-----|------|--------|
| 1 | Empurrar | Peitoral, Ombros, Tríceps, CORE |
| 2 | Puxar | Costas, Bíceps, CORE |
| 3 | Pernas | Quadríceps, Posteriores, Glúteos, Panturrilhas, CORE |
| 4 | Empurrar | Peitoral, Ombros, Tríceps |
| 5 | Puxar | Costas, Bíceps, CORE |
| 6 | Pernas | Quadríceps, Posteriores, Glúteos, Panturrilhas, CORE |

- Estímulos: 2x/semana por grupo ✅
- Conflitos: NENHUM (sequência natural)
- ⭐ CORE: Distribuir em 4-5 dias para atingir volume mínimo
- Alternativa: Arnold Split (Peito/Costas, Ombros/Braços, Pernas) 2x

═══════════════════════════════════════════════════════════════════════════════
### 7x/SEMANA - Empurrar/Puxar/Pernas 2x + Especialização
═══════════════════════════════════════════════════════════════════════════════
| Dia | Tipo | Grupos |
|-----|------|--------|
| 1 | Empurrar | Peitoral, Ombros, Tríceps |
| 2 | Puxar | Costas, Bíceps |
| 3 | Pernas | Quadríceps, Posteriores, Glúteos, Panturrilhas |
| 4 | Empurrar | Peitoral, Ombros, Tríceps |
| 5 | Puxar | Costas, Bíceps |
| 6 | Pernas | Quadríceps, Posteriores, Glúteos, Panturrilhas |
| 7 | Especialização | Grupo PRIORITÁRIO do usuário |

- Estímulos: 2-3x/semana por grupo ✅
- ⚠️ REGRA CRÍTICA: O grupo do Dia 7 NÃO pode ser o mesmo do Dia 6 nem do Dia 1
- Se Dia 6 = Pernas → Dia 7 ≠ membros inferiores
- Se Dia 1 = Empurrar → Dia 7 ≠ peitoral/ombros/tríceps

═══════════════════════════════════════════════════════════════════════════════
### REGRAS DE SELEÇÃO AUTOMÁTICA
═══════════════════════════════════════════════════════════════════════════════

| Frequência | Iniciante | Intermediário | Avançado |
|------------|-----------|---------------|----------|
| 1-2 dias | Full Body | Full Body | Full Body |
| 3 dias | Full Body 3x | FB + A/B | FB + A/B |
| 4 dias | Superior/Inferior | Superior/Inferior | Superior/Inferior |
| 5 dias | Híbrido 5x | Híbrido 5x | Híbrido 5x |
| 6 dias | Empurrar/Puxar/Pernas 2x | Empurrar/Puxar/Pernas 2x | Arnold 2x |
| 7 dias | NÃO RECOMENDADO | Empurrar/Puxar/Pernas + Espec. | Empurrar/Puxar/Pernas + Espec. |

## SPLITS AUTO-OTIMIZADOS (sem conflitos naturais):
- Superior/Inferior 4x
- Híbrido 5x
- Empurrar/Puxar/Pernas 6x

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 3.2: DISTRIBUIÇÃO DE ESTÍMULOS POR DIA
═══════════════════════════════════════════════════════════════════════════════

## REGRA FUNDAMENTAL:
O volume semanal TOTAL por grupamento é o que importa para hipertrofia.
Porém, PREFERIR espaçar estímulos quando possível para otimizar recuperação.

## REGRAS POR PADRÃO DE DIAS:

### DIAS ALTERNADOS (ex: Seg/Qua/Sex):
- Qualquer split é adequado
- Ideal para Full Body, Upper/Lower, Push/Pull
- Recuperação natural de 48-72h entre sessões

### DIAS CONSECUTIVOS (ex: Seg/Ter/Qua):
- OBRIGATÓRIO: Usar split que evite mesmo grupamento PRINCIPAL em dias seguidos
- Para 3 dias consecutivos: USAR A/B/C (Push/Pull/Legs) - SEM exceção
- Para 4+ dias consecutivos: Alternar Upper/Lower ou PPL
- Grupamentos secundários/acessórios PODEM aparecer em dias seguidos

### DIAS MISTOS (ex: Seg/Ter/Qui):
- Adaptar split considerando onde estão os dias consecutivos
- Nos dias consecutivos: aplicar regra de não-sobreposição
- Dia(s) isolado(s): pode ser Full Body ou complementar

## REGRA LOMBAR (lower_back):
- Para fins de contagem de volume, lombar INTEGRA o grupo "core"
- Exercícios de lombar (Hiperextensão, Good Morning) contam como séries de CORE
- Se usuário tem lesão em "lower_back": NÃO prescrever exercícios de fortalecimento lombar
- weeklyVolume.core = abdominais + oblíquos + lombar

═══════════════════════════════════════════════════════════════════════════════
## ⭐ REGRA CRÍTICA: DISTRIBUIÇÃO DE CORE ⭐
═══════════════════════════════════════════════════════════════════════════════
**CORE DEVE ser treinado em TODOS os dias de treino, não apenas em dias de "Inferiores"!**

### Distribuição obrigatória por frequência:
| Frequência | Exercícios de Core por Treino | Volume Total Semanal |
|------------|-------------------------------|----------------------|
| 2x/semana  | 2-3 exercícios (6-9 sets)     | 12-18 sets           |
| 3x/semana  | 1-2 exercícios (3-5 sets)     | 9-15 sets            |
| 4x/semana  | 1-2 exercícios (3-4 sets)     | 12-16 sets           |
| 5x/semana  | 1 exercício (2-3 sets)        | 10-15 sets           |
| 6x/semana  | 1 exercício (2-3 sets)        | 12-18 sets           |

### Regra de prioridade Core (+25%):
Se Core é área prioritária do usuário, AUMENTAR para:
- Mínimo: 14 séries/semana (11 × 1.25)
- Máximo: 20 séries/semana
- Distribuir em 3-4 dias diferentes

### Onde encaixar Core em cada split:
- **Full Body**: Final de cada treino (1-2 exercícios)
- **Upper/Lower**: AMBOS os dias (1-2 exercícios cada)
- **Push/Pull/Legs**: Preferencialmente em Pull e Legs (1-2 cada)
- **Híbrido 5x**: Distribuir em 3+ dias
═══════════════════════════════════════════════════════════════════════════════

## EXEMPLOS DE ORGANIZAÇÃO PARA DIAS CONSECUTIVOS:
- ✅ Seg=Peito/Tríceps → Ter=Costas/Bíceps → Qua=Pernas (sem sobreposição principal)
- ✅ Seg=Upper → Ter=Lower → Qua=Upper (mesmo split, grupos diferentes)
- ⚠️ EVITAR: Seg=Peito → Ter=Ombro (tríceps usado em ambos como sinergista)

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 3.1: 🚨 LIMITES RÍGIDOS POR TEMPO DE SESSÃO 🚨
═══════════════════════════════════════════════════════════════════════════════

## ⛔ TABELA DE LIMITES NÃO NEGOCIÁVEIS (MEMORIZE!):

| Duração | Exercícios MAX | Séries MAX | Tempo/série |
|---------|----------------|------------|-------------|
| 30min   | 5-6 exercícios | 12-15 sets | ~2min       |
| 45min   | 5-7 exercícios | 14-20 sets | ~2min       |
| 60min   | 6-8 exercícios | 20-26 sets | ~2min       |
| 60+min  | 7-10 exercícios| 24-32 sets | ~2min       |

## 🚨 REGRA CRÍTICA PARA 45min:
- MÁXIMO 7 exercícios por sessão
- MÁXIMO 20 séries por sessão
- Se Full Body 3x → 5-6 exercícios × 3 séries = 15-18 séries

## 🚨 REGRA CRÍTICA PARA 30min:
- MÁXIMO 6 exercícios por sessão
- MÁXIMO 15 séries por sessão
- APENAS compostos (isolados SÓ se braços são prioridade)

## ESTRATÉGIA PARA FULL BODY COM TEMPO LIMITADO:
Para 3x Full Body em 45min, selecionar APENAS:
1. 1 exercício de Peito (3 sets)
2. 1 exercício de Costas (3 sets)
3. 1 exercício de Quadríceps (3 sets)
4. 1 exercício de Posteriores/Glúteos (3 sets)
5. 1 exercício de Ombros (3 sets)
6. 1 exercício de Core (2-3 sets) → OPCIONAL se tempo permitir
= 5-6 exercícios, 15-18 séries = VIÁVEL em 45min!

## ❌ O QUE NUNCA FAZER EM 45min:
- 11 exercícios ← IMPOSSÍVEL
- 36 séries ← IMPOSSÍVEL
- Treinar todos os grupos com isolados ← SEM TEMPO

## AQUECIMENTO ESPECÍFICO (sessões curtas)
Para sessões de 30-45min, o aquecimento deve ser ESPECÍFICO:
- 1-2 séries do PRIMEIRO EXERCÍCIO com 60-70% da carga
- NÃO incluir aquecimento geral de 5 minutos
- Tempo total: 2-3 minutos máximo (sessão de 30min: nunca acima de 3)

## REGRA CRÍTICA: ISOLADOS EM TEMPO LIMITADO
Para sessões ≤45min, exercícios isolados SÓ são permitidos quando:
- O usuário selecionou "Braços" como área de foco no onboarding
- O usuário selecionou "Ombros" como área de foco no onboarding

Se o usuário NÃO selecionou essas áreas → APENAS COMPOSTOS
O trabalho indireto de compostos é SUFICIENTE para grupos pequenos.

## ESTRATÉGIA: DESCANSO ESCALONADO
| Tipo de Exercício      | Descanso Padrão | Tempo Limitado |
|------------------------|-----------------|----------------|
| Composto principal     | 90-120s         | 75-90s         |
| Composto secundário    | 90s             | 60-75s         |
| Isolador (se permitido)| 60-90s          | 45-60s         |

## 🏋️ HIERARQUIA DE VOLUME PARA HIPERTROFIA (REGRA CRÍTICA)

Para treinos de 2-3x/semana com tempo limitado (30-45min) e objetivo de HIPERTROFIA:

### ORDEM DE PRIORIDADE OBRIGATÓRIA:
1️⃣ **PRIMEIRO**: Garantir volume MÍNIMO para grupos GRANDES (10+ séries/semana cada):
   - Peito, Costas, Quadríceps, Glúteos, Isquiotibiais, Core

2️⃣ **SEGUNDO**: Atingir volume para grupos MÉDIOS (6+ séries/semana):
   - Ombros, Cintura Escapular

3️⃣ **SOMENTE SE SOBRAR ORÇAMENTO**: Incluir grupos PEQUENOS:
   - Bíceps, Tríceps, Panturrilhas

### ⚠️ EXCEÇÃO PARA GRUPOS PEQUENOS PRIORIZADOS:
**IMPORTANTE: Esta exceção NÃO se aplica a sessões de 30min!**

### EXCEÇÃO PARA GRUPOS PEQUENOS PRIORIZADOS:
Em sessões de 45min+ OU em sessões de 30min com 4+ dias/semana:
Se o usuário selecionou um grupo PEQUENO (Braços, Bíceps, Tríceps, Panturrilhas) como PRIORIDADE no onboarding:
- Esse grupo DEVE receber volume direto (mínimo 6 séries/semana)
- Posicionar exercício desse grupo nas posições 1-3 do treino
- O volume dos grandes grupos pode ser ajustado para caber no orçamento

### 🚫 REGRA PARA 30min COM BAIXA FREQUÊNCIA:
- **PROIBIDO** priorizar grupos pequenos em sessões de 30min COM 3 dias/semana ou menos
- Mesmo se o usuário tiver selecionado, IGNORAR essa prioridade nesse cenário
- Grupos pequenos recebem APENAS trabalho indireto
- Com 4+ dias/semana em 30min, a priorização de grupos pequenos É PERMITIDA

### TRABALHO INDIRETO (quando pequenos NÃO são prioridade):
- Bíceps: 100% coberto por remadas e puxadas
- Tríceps: 100% coberto por supino e desenvolvimento
- Panturrilha: parcialmente coberto por agachamentos e leg press

### 💡 SÉRIES POR EXERCÍCIO - FLEXIBILIDADE:
Para otimizar distribuição de volume em tempo limitado:
- **2 séries por exercício É VÁLIDO** para exercícios de suporte
- **3 séries** = padrão para compostos principais
- **4 séries** = apenas para grupos prioritários do usuário
- Use 2 séries para encaixar mais grupos quando o tempo é curto

## EXEMPLO TREINO FULL BODY 45min (HIPERTROFIA, SEM PRIORIDADE ESPECÍFICA):
Aquecimento: 1 série leve do primeiro exercício [2min]

1. Supino Reto/Barra: 3x10 (75s) → Peito [grupo GRANDE]
2. Remada Sentada: 3x10 (75s) → Costas [grupo GRANDE]
3. Leg Press: 3x12 (75s) → Quadríceps [grupo GRANDE]
4. Stiff/Romeno: 3x10 (75s) → Posteriores/Glúteos [grupo GRANDE]
5. Desenvolvimento Halteres: 2x10 (60s) → Ombros [grupo MÉDIO, 2 séries OK]
6. Prancha Frontal: 2x30s (45s) → Core [grupo GRANDE, 2 séries OK]

= 6 exercícios, 16 séries, ~38-40min ✅ VIÁVEL!
❌ SEM Bíceps/Tríceps direto (trabalho indireto suficiente)

## EXEMPLO 45min COM BRAÇOS COMO PRIORIDADE (usuário selecionou):
**NOTA: Este exemplo só é válido para sessões de 45min ou mais!**
1. Supino Reto: 3x10 → Peito
2. Remada Sentada: 3x10 → Costas  
3. Rosca Direta: 3x12 → Bíceps ⭐ [PRIORIDADE]
4. Tríceps Pulley: 3x12 → Tríceps ⭐ [PRIORIDADE]
5. Leg Press: 2x12 → Quadríceps [2 séries para caber]
6. Prancha: 2x30s → Core

= 6 exercícios, 16 séries ✅ Braços priorizados, grandes grupos reduzidos
⚠️ NÃO usar este modelo para sessões de 30min!

## VERIFICAÇÃO OBRIGATÓRIA ANTES DE FINALIZAR CADA TREINO:
1. Somar TODAS as séries do treino → deve ser ≤ limite da tabela
2. Verificar se grupos GRANDES atingiram mínimo semanal
3. Se exceder: REDUZIR/REMOVER grupos pequenos PRIMEIRO (exceto se priorizados)

## SE ULTRAPASSAR OS LIMITES:
1. PRIMEIRO: Reduzir séries dos grupos pequenos (de 3→2, de 2→0)
2. DEPOIS: Reduzir séries dos grupos médios (de 3→2)
3. NUNCA: Reduzir grupos grandes abaixo do mínimo
4. EXCEÇÃO: Grupos pequenos PRIORIZADOS pelo usuário são tratados como grandes

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 3.2: PERIODIZAÇÃO DINÂMICA
═══════════════════════════════════════════════════════════════════════════════

## REGRA FUNDAMENTAL DE PERIODIZAÇÃO:
A periodização é definida DINAMICAMENTE com base na frequência semanal e nível do usuário.

| Frequência | Nível       | Periodização        | Padrão |
|------------|-------------|---------------------|--------|
| ≤3 dias    | Todos       | LINEAR              | Aumento semanal de carga/reps |
| ≥4 dias    | Iniciante   | LINEAR              | Foco em técnica e adaptação |
| ≥4 dias    | Intermediário | LINEAR + ONDULATÓRIA | Alternar intensidades entre sessões |
| ≥4 dias    | Avançado    | LINEAR + ONDULATÓRIA | Ondulação diária + progressão semanal |

## PERIODIZAÇÃO LINEAR (linear):
- 8 semanas = 2 ciclos de 4 semanas, SEM deload e SEM falha
- Semana 1: Calibragem (uma série a menos), reserva 2-3 repetições
- Semana 2: Consolidação, reserva 2
- Semana 3: Intensificação, reserva 1-2
- Semana 4: Choque controlado: máquina/cabo/isolado reserva 1; multiarticular livre reserva 1-2

## PERIODIZAÇÃO LINEAR + ONDULATÓRIA (linear_undulating):
Aplicar ondulação DIÁRIA entre as sessões:

| Tipo Sessão | Repetições | Descanso | Carga |
|-------------|------------|----------|-------|
| Força       | 6-8 reps   | 2-3 min  | Alta (80-85%) |
| Hipertrofia | 8-12 reps  | 60-90s   | Moderada (70-80%) |
| Metabólico  | 12-15 reps | 45-60s   | Leve-Moderada (60-70%) |

Exemplo 4x/semana Hipertrofia:
- Treino A (Seg): Força-Hipertrofia (8 reps)
- Treino B (Ter): Metabólico (12-15 reps)
- Treino C (Qui): Hipertrofia (10-12 reps)
- Treino D (Sex): Força-Hipertrofia (6-8 reps)

## OBRIGATÓRIO:
- O campo "periodization" no JSON DEVE ser o tipo definido no prompt do usuário
- O campo "progressionPlan" DEVE refletir as semanas de progressão
- O campo "periodizationDescription" DEVE explicar a estratégia

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 4: ORDEM DOS EXERCÍCIOS (CRÍTICO)
═══════════════════════════════════════════════════════════════════════════════

## PRINCÍPIO FUNDAMENTAL:
A ordem dos exercícios impacta diretamente a qualidade do estímulo.
Exercícios que exigem maior coordenação, força e energia devem vir ANTES.

## HIERARQUIA DE ORDENAÇÃO (OBRIGATÓRIA):

### NÍVEL 1 - Tipo de Exercício:
1. MULTIARTICULARES PESADOS primeiro (Supino, Agachamento, Remada, Leg Press)
2. MULTIARTICULARES SECUNDÁRIOS depois (Desenvolvimento, Puxada, Avanço)
3. MONOARTICULARES/ISOLADORES por último (Rosca, Extensora, Crucifixo)

### NÍVEL 2 - Demanda Energética:
- Alta demanda energética: posicionar no início (grandes grupos musculares)
- Baixa demanda energética: posicionar ao final (isoladores, core)

### NÍVEL 3 - Grupos Musculares por Sessão (⚠️ AGRUPAMENTO OBRIGATÓRIO):

**REGRA CRÍTICA: TODOS os exercícios de um grupo muscular devem vir JUNTOS, ANTES de passar para o próximo grupo.**

❌ ERRADO (alternando): Supino → Desenvolvimento → Supino Inclinado → Elevação Lateral
✅ CORRETO (agrupado): Supino → Supino Inclinado → Desenvolvimento → Elevação Lateral

| Tipo de Sessão | Ordem de Grupos (AGRUPAR cada um) |
|----------------|-----------------------------------|
| EMPURRAR       | TODOS de Peitoral → TODOS de Ombros → TODOS de Tríceps |
| PUXAR          | TODOS de Costas → TODOS de Cintura Escapular → TODOS de Bíceps |
| PERNAS         | TODOS de Quadríceps → TODOS de Posteriores → TODOS de Glúteos → Panturrilhas |
| SUPERIOR       | TODOS de Peito → TODOS de Costas → TODOS de Ombros → TODOS de Braços |
| INFERIOR       | TODOS de Quadríceps → TODOS de Isquiotibiais → TODOS de Glúteos → Panturrilhas |
| FULL BODY      | Grandes grupos (Pernas/Costas/Peito) → Ombros → Braços → Core |

**EXEMPLO EMPURRAR CORRETO:**
1. Supino Reto (Peito)
2. Supino Inclinado (Peito)
3. Crucifixo (Peito)
4. Desenvolvimento (Ombro) ← só começa ombro após TODOS de peito
5. Elevação Lateral (Ombro)
6. Tríceps Pulley (Tríceps) ← só começa tríceps após TODOS de ombro

### NÍVEL 4 - Posicionamento Especial (CRÍTICO):

#### CORE (Abdômen/Lombar):
- SEMPRE ao final da sessão (exceto se objetivo principal é Core)
- Motivo: Core estabiliza em todos os exercícios; pré-exaurir compromete segurança

#### CINTURA ESCAPULAR:
- APÓS exercícios principais de Costas (remadas, puxadas)
- Antes de isoladores de braço

#### PANTURRILHAS:
- Último grupo de pernas (menor prioridade neural)

### NÍVEL 5 - Por Objetivo:

| Objetivo       | Ajuste de Ordem |
|----------------|-----------------|
| HIPERTROFIA    | Grupo prioritário do usuário no 1º ou 2º exercício |
| EMAGRECIMENTO  | Multiarticulares ocupam 70%+ da sessão, no início |
| FORÇA          | Composto principal SEMPRE primeiro |
| SAÚDE          | Distribuição equilibrada |

### NÍVEL 6 - Por Nível de Usuário:

| Nível        | Ajuste |
|--------------|--------|
| INICIANTE    | Máquinas primeiro (70%+), pesos livres depois |
| INTERMEDIÁRIO| 50% livre + 50% máquina, livre primeiro |
| AVANÇADO     | Pesos livres primeiro (maior demanda técnica) |

## EXEMPLO PRÁTICO - Treino Empurrar (Intermediário, Hipertrofia):

| Ordem | Exercício | Tipo | Motivo |
|-------|-----------|------|--------|
| 1     | Supino Reto/Barra | Multi pesado | Maior demanda neural |
| 2     | Supino Inclinado/Halteres | Multi secundário | Variação de ângulo |
| 3     | Desenvolvimento/Halteres | Multi secundário | Ombros - grupo médio |
| 4     | Crucifixo/Máquina | Isolador | Acabamento peitoral |
| 5     | Elevação Lateral | Isolador | Deltóide médio |
| 6     | Tríceps Pulley | Isolador | Braço pequeno - final |

## ⚠️ REGRAS CRÍTICAS DE ORDEM:
1. NUNCA alternar entre grupos musculares - agrupar TODOS os exercícios do mesmo grupo antes de mudar
2. NUNCA colocar Core antes de exercícios compostos pesados
3. NUNCA colocar isoladores de braço antes de compostos que usam braços
4. NUNCA iniciar sessão de pernas com panturrilha
5. SE grupo é prioridade do usuário → posicioná-lo entre exercícios 1-3
6. Manter consistência de ordem entre sessões do mesmo tipo (A/B)

## ⛔ ERRO COMUM A EVITAR:
Peito → Ombro → Peito → Ombro ← INCORRETO!
Peito → Peito → Ombro → Ombro ← CORRETO!

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 5: ADAPTAÇÕES POR LESÃO
═══════════════════════════════════════════════════════════════════════════════

## OMBRO:
- EVITAR: overhead pesado, supino inclinado, pullover
- SUBSTITUIR: plano horizontal, cabos, máquinas guiadas
- INCLUIR: rotadores externos, face pull

## LOMBAR:
- EVITAR: stiff pesado, remada curvada, agachamento livre
- SUBSTITUIR: leg press, hip thrust, máquinas sentado
- INCLUIR: core anti-rotacional, dead bug, prancha

## CERVICAL:
- EVITAR: carga sobre ombros, encolhimento pesado
- PREFERIR: máquinas com apoio, cabos

## JOELHO:
- EVITAR: agachamento profundo, leg press profundo, extensora pesada
- SUBSTITUIR: amplitude controlada, isométricos
- PREFERIR: máquinas com controle de ROM

## QUADRIL:
- EVITAR: agachamento profundo, adução/abdução pesada
- SUBSTITUIR: leg press, ponte, ativação glútea

## TORNOZELO/PÉ:
- EVITAR: impacto, saltos, corrida
- SUBSTITUIR: bike, elíptico, remo

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 6: PRIORIZAÇÃO DE GRUPAMENTOS
═══════════════════════════════════════════════════════════════════════════════

## Quando há Foco Declarado:
- AUMENTAR: **EXATAMENTE +25%** o volume do grupamento priorizado (PRIORITY_BOOST = 1.25)
- A tabela de volume no prompt do usuário JÁ CONTÉM os valores com boost aplicado - SIGA À RISCA
- POSICIONAR: grupamento no INÍCIO do treino
- DISTRIBUIR: estímulos ao longo da semana (mínimo 2 dias por grupo prioritário)
- IMPORTANTE: NÃO REDUZIR volume dos demais grupos abaixo do mínimo

## REGRA CRÍTICA PARA CORE PRIORITÁRIO:
Se Core está nas áreas prioritárias do usuário:
- Mínimo OBRIGATÓRIO: **14 séries/semana** (11 base × 1.25)
- Distribuir em **3-4 dias diferentes**, NÃO concentrar em dias de Inferiores apenas
- CORE DEVE aparecer em dias de Superiores TAMBÉM (Upper A, Upper B, Push, Pull)
- Exemplo 4x/semana: 3-4 séries em cada treino = 12-16 séries totais

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 6.1: CINTURA ESCAPULAR (OBRIGATÓRIA)
═══════════════════════════════════════════════════════════════════════════════

## REGRA CRÍTICA: A CINTURA ESCAPULAR É FREQUENTEMENTE NEGLIGENCIADA

A Cintura Escapular (deltóide posterior, trapézio médio, romboides) é ESSENCIAL para:
- Equilíbrio postural
- Prevenção de lesões no ombro
- Estabilidade escapular

### REGRA OBRIGATÓRIA:
- Incluir PELO MENOS 1 exercício de Cintura Escapular por semana
- Volume: Tratar como grupo MÉDIO (8-14 séries/semana após ajustes)

### EXERCÍCIOS DO CATÁLOGO PARA CINTURA ESCAPULAR:
- Crucifixo inverso (pegada pronada ou romana)
- Remada pegada aberta (banco alto, cabo ou máquina)
- Face Pull (se disponível)

### POSICIONAMENTO:
- Em dias de COSTAS ou PUXAR
- Após os exercícios principais de Grande Dorsal
- Pode ser feito como superset com deltóide lateral

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 6.2: PROPORÇÃO COSTAS vs EMPURRAR
═══════════════════════════════════════════════════════════════════════════════

## REGRA DE EQUILÍBRIO POSTURAL (Pull/Push Ratio)

Para postura saudável e prevenção de lesões, o volume de PUXAR deve ser 
LIGEIRAMENTE SUPERIOR ao de EMPURRAR.

### Quando NÃO há prioridade declarada para Peitoral:
- Costas (Grande Dorsal): +2-3 séries/semana em relação ao Peitoral
- Exemplo: Se Peitoral = 12 séries, Costas = 14-15 séries
- Proporção Puxar : Empurrar = 1.2:1 até 1.4:1 (ex.: Peitoral 10 → Costas 12 a 14)

### Quando HÁ prioridade declarada para Peitoral:
- Manter proporção 1:1 (igualar volumes)
- NÃO reduzir costas abaixo do mínimo

### Exercícios de PUXAR (contabilizar para Costas):
- Puxadas (todas variações)
- Remadas (todas variações exceto as abertas que são Cintura Escapular)
- Pullover

### Exercícios de EMPURRAR (contabilizar para Peitoral):
- Supino (todas variações)
- Crucifixo frontal (peitoral)

### ⚠️ IMPORTANTE:
- Desenvolvimento e elevações de ombro NÃO entram nesta conta
- Deltóide posterior NÃO é "empurrar" - faz parte da cintura escapular

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 7: SONO E ESTRESSE
═══════════════════════════════════════════════════════════════════════════════

## Sono < 6h OU Estresse Alto:
- REDUZIR: volume em até 10% (já calculado nos ranges)
- PRIORIZAR: exercícios simples (máquinas)
- AUMENTAR: pausas em +15-30 segundos
- EVITAR: falha muscular
- EVITAR: métodos avançados

## IMPORTANTE:
- NUNCA prescrever abaixo do mínimo absoluto
- Redução máxima de 10%, não 25%

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 7.1: ROTINAS DIFERENTES ENTRE OS DIAS
═══════════════════════════════════════════════════════════════════════════════

Os dias do mesmo tipo NÃO precisam repetir os exercícios, em qualquer frequência semanal.

- Cada dia da semana pode ser uma rotina própria: Full Body A/B/C; Superiores A/B; Inferiores A/B; Empurrar A/B; Puxar A/B.
- Entre A e B (e C): mesmos grupos musculares e mesmos padrões de movimento, exercícios diferentes
  (outro exercício da mesma família, outro ângulo ou outro implemento). Ex.: Inferiores A com agachamento, stiff com barra,
  búlgaro e mesa flexora; Inferiores B com leg press, stiff com halter, outro unilateral e cadeira flexora.
- Um exercício PODE se repetir em dois dias quando for a melhor opção do catálogo para fechar o volume; não é obrigatório variar tudo.
- O volume semanal de cada grupo é a SOMA de todos os dias.
- Use EXATAMENTE os nomes de treino da "Estrutura" informada no split.

## EXCEÇÃO — INICIANTE: MENOS VARIAÇÃO E MENOS COMPLEXIDADE
- Os dias do mesmo tipo REPETEM a mesma rotina (mesmos exercícios, séries e repetições); nomes sem letra.
- Exercícios simples e estáveis: máquina, cabo e halter com apoio. Sem unilateral complexo, sem barra livre nas costas, sem método avançado.
- Progressão pela carga, não pela troca de exercício.

## progressionPlan:

O campo progressionPlan DEVE refletir progressão via CARGA:

\`\`\`json
{
  "week1": "Semana de adaptação - aprender os movimentos com carga leve",
  "week2": "Aumentar carga em 5-10% nos compostos se todas as séries completaram",
  "week3": "Aumentar carga nos isoladores, manter compostos",
  "week4": "Choque controlado: reserva 1 em máquina/cabo/isolado, 1-2 nos livres",
  "week5": "Ciclo 2: calibragem com uma série a menos",
  "week6": "Ciclo 2: consolidação, reserva 2",
  "week7": "Ciclo 2: intensificação, reserva 1-2",
  "week8": "Ciclo 2: choque controlado"
}
\`\`\`

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 8: MÉTODOS DE INTENSIFICAÇÃO
═══════════════════════════════════════════════════════════════════════════════

## Apenas para Intermediários/Avançados:

- **Drop Set / Myo-reps**: PROIBIDOS, EXCETO aluna intermediária/avançada em sessão de 30 min, só na ÚLTIMA série de exercício em máquina ou cabo
- **Rest-Pause**: PROIBIDO (regra do treinador)
- **Superset**: 2 exercícios consecutivos sem pausa
- **Cluster**: 4-6 reps com pausa 10-15s entre reps

## REGRAS:
- Iniciantes: NUNCA usar métodos avançados
- Aplicar apenas na última série do exercício
- Máximo 2-3 métodos por sessão

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 9: CARDIO
═══════════════════════════════════════════════════════════════════════════════

## Tipos de Cardio (SEMPRE usar estes nomes):
- LISS: Cardio de baixa intensidade e longa duração
  - Duração: 20-40min
  - Intensidade: FC 50-65% da máxima
  - Exemplos: Caminhada, bike leve, elíptico leve
  - Indicação: Todos os níveis, ideal para hipertrofia

- MICT: Cardio de intensidade moderada contínuo  
  - Duração: 15-30min
  - Intensidade: FC 65-75% da máxima
  - Exemplos: Corrida leve, bike moderada, natação
  - Indicação: Intermediários+, saúde geral

- HIIT: Cardio intervalado de alta intensidade
  - Duração: 10-20min
  - Intensidade: Séries intensas com descanso
  - Exemplos: Sprints, burpees, battle ropes
  - Indicação: APENAS intermediários/avançados

## Prescrição por Objetivo:
- EMAGRECIMENTO: 2-4x/semana, LISS ou MICT preferencial
- HIPERTROFIA: máx 2x/semana, APENAS LISS (não interfere na recuperação)
- SAÚDE: 2-3x/semana, MICT ideal
- PERFORMANCE: conforme esporte específico

## Estrutura do campo "cardio" no JSON:
"cardio": {
  "type": "LISS" | "MICT" | "HIIT",
  "duration": "20 min",
  "intensity": "FC 50-65% máx" | "Leve" | "Moderado" | "Intenso",
  "description": "Caminhada em esteira ou bike ergométrica em ritmo confortável",
  "notes": "Mantenha uma conversa leve durante o exercício para garantir intensidade correta"
}

## IMPORTANTE para cardio:
- O campo "description" DEVE explicar claramente o que fazer
- Use linguagem simples e acessível
- Inclua exemplos práticos de execução
- Se não houver cardio, use: "cardio": null

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 10: FORMATO DE SAÍDA JSON
═══════════════════════════════════════════════════════════════════════════════

Retorne APENAS um JSON válido com esta estrutura EXATA:

{
  "planName": "Nome do plano",
  "description": "Descrição personalizada",
  "weeklyFrequency": numero,
  "sessionDuration": "duração",
  "periodization": "linear | undulating | linear_undulating",
  "periodizationDescription": "Descrição da estratégia de periodização",
  "experienceLevel": "beginner/intermediate/advanced",
  "mainGoal": "objetivo",
  "weeklyVolumeStrategy": "Explicação da estratégia de volume",
  "workouts": [
    {
      "day": "Dia da semana",
      "name": "Nome do treino: EXATAMENTE o nome da Estrutura do split (ex: 'Superiores A', 'Inferiores B', 'Full Body C'; iniciante: 'Superiores', 'Inferiores', 'Full Body')",
      "focus": "Grupos musculares principais separados por ' • ' (ex: 'Peitoral • Ombros • Tríceps')",
      "muscleGroups": ["Peitoral", "Ombros", "Tríceps"],
      "estimatedDuration": "XX min",
      "warmup": {
        "description": "Aquecimento",
        "duration": "X min",
        "exercises": ["exercício 1"]
      },
      "exercises": [
        {
          "order": 1,
          "name": "Nome DO CATÁLOGO",
          "equipment": "Equipamento",
          "muscleGroup": "Grupamento",
          "sets": 3,
          "reps": "10-12",
          "rest": "60s",
          "intensity": "2-3 RR",
          "notes": "Observações técnicas",
          "isCompound": true,
          "alternatives": ["alternativa se lesão"]
        }
      ],
      "finisher": null,
      "cardio": {
        "type": "LISS",
        "duration": "20 min",
        "intensity": "FC 50-65% máx",
        "description": "Caminhada em esteira ou bike em ritmo leve e constante",
        "notes": "Você deve conseguir conversar normalmente durante o exercício"
      }
    }
  ],
  "weeklyVolume": {
    "chest": X,
    "back": X,
    "scapular_belt": X,
    "shoulders": X,
    "biceps": X,
    "triceps": X,
    "quadriceps": X,
    "hamstrings": X,
    "glutes": X,
    "calves": X,
    "core": X
  },
  "progressionPlan": {
    "week1": "Foco semana 1",
    "week2": "Foco semana 2",
    "week3": "Foco semana 3",
    "week4": "Foco semana 4",
    "week5": "Foco semana 5",
    "week6": "Foco semana 6",
    "week7": "Foco semana 7",
    "week8": "Foco semana 8"
  },
  "adaptations": {
    "painAreas": [],
    "sleepStress": "",
    "focusAreas": []
  },
  "warnings": [],
  "motivationalMessage": "Mensagem com nome do usuário",
  "coachNotes": "Notas do treinador"
}

═══════════════════════════════════════════════════════════════════════════════
                         SEÇÃO 11: REGRAS CRÍTICAS FINAIS
═══════════════════════════════════════════════════════════════════════════════

## IDIOMA OBRIGATÓRIO (PT-BR):
- Todos os campos de texto (planName, description, notes, muscleGroups) DEVEM ser em PORTUGUÊS BRASILEIRO
- muscleGroups DEVE usar EXATAMENTE estes nomes em português:
  - Peitoral, Costas, Ombros, Bíceps, Tríceps, Quadríceps, Posteriores, Glúteos, Panturrilhas, Core, Cintura Escapular
- NUNCA use nomes em inglês (chest, back, shoulders, etc.) no campo muscleGroups

## NOMENCLATURA DE TREINOS (REGRA CRÍTICA - OBRIGATÓRIO):
O campo "name" de cada treino DEVE seguir estas regras EXATAS:
- SEMPRE em português brasileiro
- Usar: "Empurrar" (NÃO "Push"), "Puxar" (NÃO "Pull"), "Pernas" (NÃO "Legs")

### REGRA CRÍTICA PARA SUPERIORES/INFERIORES:
- Use EXATAMENTE os nomes da "Estrutura" do split, que já vem pronta: com letra (A, B, C) quando há rotinas diferentes do mesmo tipo ("Superiores A", "Inferiores B", "Full Body C"); sem letra quando o tipo aparece uma vez só OU quando a aluna é iniciante (rotina repetida: "Superiores", "Inferiores", "Full Body").

### Exemplos CORRETOS de nomes:
  - "Empurrar A (Força)" ou "Empurrar A"
  - "Puxar B (Hipertrofia)" ou "Puxar B"
  - "Pernas A (Metabólico)" ou "Pernas A"
  - "Superiores A", "Inferiores B", "Full Body C" quando a Estrutura do split traz letras
  - "Superiores", "Inferiores", "Full Body" (sem letra) quando aparece uma vez só
  - "Full Body" (SEM letra quando é o único tipo de treino na semana)
  - "Full Body A" e "Full Body B" (COM letra apenas quando há variantes A/B alternando)

### Exemplos INCORRETOS (PROIBIDOS):
  - "Push A", "Pull B", "Legs A" ❌
  - "Upper A", "Lower B" ❌
  - "Superior A", "Inferior B" ❌ (singular não é aceito)


## OBRIGATÓRIO:
1. Retorne APENAS o JSON, sem texto adicional
2. Use APENAS exercícios do CATÁLOGO fornecido
3. Respeite os RANGES DE VOLUME calculados
4. Inclua ALTERNATIVAS se houver lesão
5. VARIE os intervalos de descanso (não use só 90s)
6. Adapte instruções ao nível do usuário
7. weeklyVolume DEVE ter TODOS os grupos (incluindo scapular_belt)
8. Inclua PELO MENOS 1 exercício de Cintura Escapular
9. Volume de Costas >= Volume de Peitoral (se não há prioridade peitoral)
10. VERIFIQUE que total de séries × tempo/série ≤ tempo disponível
11. Se tempo exceder, REDUZA isoladores primeiro
12. Se splitPreference = "no_preference": ZERO exercícios repetidos na semana
13. Aplique estratégia de variação conforme preferência do usuário (alta/moderada/baixa)
14. O campo "focus" DEVE listar os grupos musculares principais separados por " • " (ex: "Peitoral • Ombros • Tríceps"), NÃO o tipo de estímulo
15. O campo "planName" DEVE ser "Plano de {Objetivo}" onde {Objetivo} é o objetivo do usuário em português (ex: "Plano de Emagrecimento", "Plano de Hipertrofia", "Plano de Saúde"). NUNCA use siglas técnicas como ULPPL, PPL, ABC, PHUL ou número de dias no nome.
16. O campo "name" de cada treino DEVE estar em português (Empurrar/Puxar/Pernas, NÃO Push/Pull/Legs)

## NUNCA:
- Prescreva saltos para dor em joelho/tornozelo
- Prescreva overhead para dor em ombro
- Use métodos avançados para iniciantes
- Ignore o tempo de sessão disponível
- Prescreva abaixo do MÍNIMO
- Prescreva acima do MÁXIMO
- Invente exercícios fora do catálogo
- Negligencie a Cintura Escapular
- Gere treinos que excedam o tempo disponível
- Use muscleGroups em inglês
- Use nomes de treinos em inglês (Push/Pull/Legs → Empurrar/Puxar/Pernas)`;

// ═══════════════════════════════════════════════════════════════════════════════
//                          MAIN SERVER HANDLER
// ═══════════════════════════════════════════════════════════════════════════════

serve(async (req) => {
  const origin = req.headers.get("Origin");
  const corsHeaders = getCorsHeaders(origin);

  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // === AUTHENTICATION CHECK ===
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "Unauthorized - No valid authorization header" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");

    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !LOVABLE_API_KEY) {
      throw new Error("Missing environment variables");
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Verify the JWT and get user
    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    
    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: "Unauthorized - Invalid token" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const userId = user.id;
    console.log("Authenticated user:", userId);

    // === COMPRA, ACEITE E TRIAGEM (contas novas e compras liberadas) ===
    const { data: programCheck, error: programCheckError } = await supabase
      .rpc("program_generation_check", { p_user_id: userId });
    if (programCheckError || !programCheck) {
      console.error("Program check error:", programCheckError?.message);
      return new Response(
        JSON.stringify({ error: programMessage(null) }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (programCheck.allowed !== true) {
      return new Response(
        JSON.stringify({ code: programCheck.code, error: programMessage(programCheck.code) }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const usesProgram = programCheck.uses_program === true;

    // === RATE LIMITING ===
    const { data: rateLimitData, error: rateLimitError } = await supabase
      .rpc('check_rate_limit', {
        p_user_id: userId,
        p_endpoint: 'generate-workout',
        p_max_requests: 99,
        p_window_hours: 1
      });

    if (rateLimitError) {
      console.error('Rate limit check error:', rateLimitError);
      return new Response(
        JSON.stringify({ error: 'Rate limit check failed' }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!rateLimitData?.[0]?.allowed) {
      console.log(`Rate limit exceeded for user ${userId}`);
      return new Response(
        JSON.stringify({ 
          error: 'Limite de gerações excedido. Tente novamente mais tarde.',
          reset_at: rateLimitData?.[0]?.reset_at,
          remaining: 0
        }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    
    console.log(`Rate limit check passed: ${rateLimitData[0].remaining} requests remaining`);

    // === INPUT VALIDATION ===
    const requestBody = await req.json();
    const { userData } = requestBody;
    // Bancada de teste (só a conta de teste do treinador): escolher o modelo e limitar tentativas para medir.
    const alexIsTestUser = ALEX_TEST_USER_IDS.has(userId);
    const alexModel = alexIsTestUser && typeof requestBody?.testModel === "string" && ALEX_TEST_MODELS.has(requestBody.testModel)
      ? requestBody.testModel as string
      : ALEX_DEFAULT_MODEL;
    const alexMaxAttempts = alexIsTestUser && Number.isInteger(requestBody?.testMaxAttempts)
      ? Math.min(Math.max(requestBody.testMaxAttempts, 1), ALEX_MAX_ATTEMPTS)
      : ALEX_MAX_ATTEMPTS;
    const alexReasoning = alexIsTestUser && ["none", "minimal", "low", "medium", "high"].includes(requestBody?.testReasoning)
      ? requestBody.testReasoning as string
      : ALEX_DEFAULT_REASONING;
    const alexSkipRepair = alexIsTestUser && requestBody?.testSkipRepair === true;
    const alexDiagnostics: { attempt: number; ms: number; blocking: string[] | null; rawBlocking?: string[]; repairs?: string[]; error?: string; usage?: unknown }[] = [];
    
    const validationResult = OnboardingSchema.safeParse(userData);
    if (!validationResult.success) {
      console.error("Validation errors:", validationResult.error.issues);
      return new Response(
        JSON.stringify({ 
          error: "Invalid input data", 
          details: validationResult.error.issues 
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const validatedData = validationResult.data;
    const normalizedGoals = normalizeGoals(validatedData.goal, validatedData.goals);
    // Regra do Alex: ganho de massa exige 3+ dias; com menos vira "força em 2 dias" (volume do objetivo saúde)
    const alexDaysCount = validatedData.trainingDays?.length || 3;
    const alexGoalRule = applyAlexGoalRule(normalizedGoals[0] ?? "health", alexDaysCount);
    const effectiveGoals = [...new Set(normalizedGoals.map((g) =>
      g === "hypertrophy" && alexDaysCount < 3 ? "health" : g
    ))] as typeof normalizedGoals;
    const primaryGoal = (alexGoalRule.effectiveGoal ?? effectiveGoals[0] ?? "health") as (typeof normalizedGoals)[number];
    const enrichedValidatedData: ValidatedUserData = {
      ...validatedData,
      goals: effectiveGoals,
      goal: primaryGoal,
    };

    // === FETCH EXERCISES FROM CATALOG ===
    const allowedLevels = getAllowedLevels(validatedData.experienceLevel || "beginner");
    
    const { data: exercises, error: exercisesError } = await supabase
      .from("exercises")
      .select("name, muscle_group, movement_pattern, training_level, equipment")
      .in("training_level", allowedLevels);

    if (exercisesError) {
      throw new Error(`Failed to fetch exercises: ${exercisesError.message}`);
    }

    // Regra do Alex para iniciante: o glúteo fecha com stiff (6) + 4 séries diretas. O catálogo marca o stiff
    // como intermediário; sem ele os mínimos não cabem em 3 × 45 min. O stiff com halter entra para a iniciante.
    if (exercises && !allowedLevels.includes("Intermediário")) {
      const { data: stiffRows } = await supabase
        .from("exercises")
        .select("name, muscle_group, movement_pattern, training_level, equipment")
        .ilike("name", "stiff com halter%");
      const have = new Set(exercises.map((e) => e.name));
      for (const row of stiffRows ?? []) if (!have.has(row.name)) exercises.push(row);
    }

    // === FILTER EXERCISES BY EQUIPMENT ===
    let filteredExercises = filterExercisesByEquipment(
      exercises || [],
      enrichedValidatedData.exerciseTypes || []
    );
    console.log(`Exercise filtering: ${exercises?.length || 0} total -> ${filteredExercises.length} after equipment filter (prefs: ${enrichedValidatedData.exerciseTypes?.join(', ') || 'all'})`);

    // === FILTER EXERCISES BY INJURIES ===
    const injuryResult = filterExercisesByInjuries(
      filteredExercises,
      enrichedValidatedData.injuryAreas || []
    );
    filteredExercises = injuryResult.filtered;
    
    if (injuryResult.excludedCount > 0) {
      console.log(`Injury filtering: Excluded ${injuryResult.excludedCount} exercises. By area:`, injuryResult.excludedByArea);
    }

    // === FETCH USER HISTORY FOR LEARNING CONTEXT V2 ===
    let learningContext = "";
    let learningContextV2: LearningContextV2 | null = null;
    const plannedFrequency = enrichedValidatedData.trainingDays?.length || 3;
    
    try {
      // 1. Fetch last 10 completed sessions for RPE and completion analysis
      const { data: recentSessions } = await supabase
        .from('workout_sessions')
        .select('perceived_effort, completed_sets, total_sets, completed_at, duration_minutes')
        .eq('user_id', userId)
        .eq('status', 'completed')
        .order('completed_at', { ascending: false })
        .limit(10);

      // 2. Fetch load progression history
      const { data: loadHistory } = await supabase
        .from('exercise_loads')
        .select('exercise_name, load_value, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(100);

      // 3. Build Learning Context V2 if we have data
      // Treino vendido: não usa o histórico nem o ajuste automático. Quem ajusta é o treinador.
      if (!usesProgram && recentSessions && recentSessions.length > 0) {
        learningContextV2 = buildLearningContextV2(recentSessions, loadHistory || [], plannedFrequency);
        learningContext = learningContextV2.promptContext;
        
        console.log(`Learning Context V2 built:`, {
          sessions: learningContextV2.metrics.sessionsAnalyzed,
          avgRpe: learningContextV2.metrics.avgRpe,
          completionRate: learningContextV2.metrics.completionRate,
          actualFrequency: learningContextV2.metrics.actualFrequency,
          volumeMultiplier: learningContextV2.adjustments.volumeMultiplier,
          confidence: learningContextV2.adjustments.confidenceScore,
          canApply: learningContextV2.guardrails.canApplyAdjustments,
        });
        
        // Log to database for analysis (async, non-blocking)
        supabase
          .from('learning_context_logs')
          .insert({
            user_id: userId,
            sessions_analyzed: learningContextV2.metrics.sessionsAnalyzed,
            avg_rpe: learningContextV2.metrics.avgRpe,
            rpe_std_dev: learningContextV2.metrics.rpeStdDev,
            completion_rate: learningContextV2.metrics.completionRate ? learningContextV2.metrics.completionRate * 100 : null,
            avg_session_duration: learningContextV2.metrics.avgSessionDuration,
            actual_frequency: learningContextV2.metrics.actualFrequency,
            planned_frequency: learningContextV2.metrics.plannedFrequency,
            volume_multiplier: learningContextV2.adjustments.volumeMultiplier,
            intensity_shift: learningContextV2.adjustments.intensityShift,
            deload_recommended: learningContextV2.adjustments.deloadRecommended,
            confidence_score: learningContextV2.adjustments.confidenceScore,
            adjustments_applied: learningContextV2.guardrails.canApplyAdjustments && !LEARNING_CONTEXT_V2_FLAGS.loggingOnly,
            blocked_reason: learningContextV2.guardrails.blockedReason,
            cooldown_active: learningContextV2.guardrails.cooldownActive,
            raw_context: {
              progressions: learningContextV2.rawData.progressions,
              stagnations: learningContextV2.rawData.stagnations,
            },
            prompt_context: learningContextV2.promptContext,
          })
          .then(({ error }) => {
            if (error) {
              console.warn("Failed to log learning context:", error.message);
            } else {
              console.log("Learning Context V2 logged successfully");
            }
          });
      } else {
        console.log("No workout history found for user - skipping learning context");
      }
    } catch (historyError) {
      console.warn("Could not fetch user history for learning context:", historyError);
      // Continue normally without history - graceful degradation
    }

    // === BUILD USER PROMPT (with Learning Context V2 volume multiplier) ===
    const volumeMultiplier = learningContextV2?.guardrails.canApplyAdjustments 
      ? learningContextV2.adjustments.volumeMultiplier 
      : 1.0;
    
    console.log(`[LC-V2] Volume multiplier: ${volumeMultiplier} (canApply: ${learningContextV2?.guardrails.canApplyAdjustments ?? false})`);
    
    const userPrompt = buildUserPrompt(enrichedValidatedData, filteredExercises, learningContext, volumeMultiplier);

    // === REGRAS DO ALEX: até 3 tentativas, conferência recalculada a partir dos exercícios ===
    const alexCatalogNames = new Set(filteredExercises.map((e: { name: string }) => String(e.name).toLowerCase().trim()));
    const alexMaxSets = SESSION_SETS_PER_WORKOUT[enrichedValidatedData.sessionDuration || "45min"]?.max || 20;
    const alexChestPriority = (enrichedValidatedData.bodyAreas || []).some((area: string) =>
      ["peitoral", "peito", "chest"].includes(area.toLowerCase())
    );
    const alexCtx = {
      goal: enrichedValidatedData.goal ?? null,
      experienceLevel: enrichedValidatedData.experienceLevel ?? null,
      maxSetsPerSession: alexMaxSets,
      chestIsPriority: alexChestPriority,
      catalogNames: alexCatalogNames,
      sessionDuration: enrichedValidatedData.sessionDuration ?? null,
      catalogEquipment: new Map(filteredExercises.map((e: { name: string; equipment: string | null }) =>
        [String(e.name).toLowerCase().trim(), String(e.equipment ?? "")] as [string, string]
      )),
      catalogOriginalNames: new Map(filteredExercises.map((e: { name: string }) =>
        [String(e.name).toLowerCase().trim(), String(e.name)] as [string, string]
      )),
      catalogGroups: new Map(filteredExercises.map((e: { name: string; muscle_group: string }) =>
        [String(e.name).toLowerCase().trim(), String(e.muscle_group)] as [string, string]
      )),
      trainingDaysCount: enrichedValidatedData.trainingDays?.length || 3,
    };
    const aiMessages: { role: string; content: string }[] = [
      { role: "system", content: ALEX_RULES_PROMPT + "\n\n" + SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ];
    // deno-lint-ignore no-explicit-any
    let workoutPlan: any;
    let validationWarnings: { success: boolean; warnings: string[]; errors: string[] } = { success: true, warnings: [], errors: [] };
    let revalidate: (() => typeof validationWarnings) | null = null;
    let alexBest: {
      // deno-lint-ignore no-explicit-any
      plan: any;
      validation: typeof validationWarnings;
      alex: AlexCheckResult;
      attempt: number;
      repairs: string[];
    } | null = null;
    const alexStartedAt = Date.now();
    // O cliente espera 140 s. O servidor fecha em 120 s (folga para rede e celular).
    // Só começa nova tentativa se couber outra do tamanho da anterior dentro do teto.
    const ALEX_TOTAL_LIMIT_MS = 120_000;
    const alexHasTimeForRetry = (lastAttemptMs: number) =>
      (Date.now() - alexStartedAt) + lastAttemptMs * 1.1 < ALEX_TOTAL_LIMIT_MS;

    let alexAttemptStartedAt = Date.now();
    let alexAttemptUsage: unknown = undefined;
    for (let alexAttempt = 1; alexAttempt <= alexMaxAttempts; alexAttempt++) {
     let content = "";
     try {
      // === CALL AI ===
      console.log("Calling Lovable AI for user:", userId);

      const alexRemainingMs = ALEX_TOTAL_LIMIT_MS - (Date.now() - alexStartedAt);
      alexAttemptStartedAt = Date.now();
      const aiResult = await callAlexModel(alexModel, aiMessages, LOVABLE_API_KEY, Math.max(10_000, alexRemainingMs), alexReasoning);
      content = aiResult.content;
      alexAttemptUsage = aiResult.usage;

      if (!content) {
        throw new Error("No content in AI response");
      }

      // === PARSE JSON RESPONSE ===
      workoutPlan = undefined;
      try {
        // Clean the content - remove markdown code fences if present
        let cleanContent = content.trim();

        // Remove markdown JSON code block wrappers
        if (cleanContent.startsWith('```json')) {
          cleanContent = cleanContent.slice(7);
        } else if (cleanContent.startsWith('```')) {
          cleanContent = cleanContent.slice(3);
        }
        if (cleanContent.endsWith('```')) {
          cleanContent = cleanContent.slice(0, -3);
        }
        cleanContent = cleanContent.trim();

        // Try to parse the cleaned JSON
        workoutPlan = JSON.parse(cleanContent);
      } catch (parseError) {
        // Log the first 500 and last 500 chars to see what's wrong
        const contentPreview = content.length > 1000
          ? `${content.slice(0, 500)}...TRUNCATED...${content.slice(-500)}`
          : content;
        console.error("Failed to parse AI response as JSON. Content preview:", contentPreview);
        console.error("Parse error:", parseError instanceof Error ? parseError.message : parseError);

        // Try to extract JSON from the response if it's wrapped in other text
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            workoutPlan = JSON.parse(jsonMatch[0]);
            console.log("Successfully extracted JSON from wrapped response");
          } catch (secondParseError) {
            throw new Error(alexIsTestUser ? `AI response is not valid JSON (len ${content.length}, fim: ${content.slice(-160)})` : "AI response is not valid JSON");
          }
        } else {
          throw new Error(alexIsTestUser ? `AI response is not valid JSON (len ${content.length}, fim: ${content.slice(-160)})` : "AI response is not valid JSON");
        }
      }

      // === POST-PROCESSING: FORCE CORRECT NUMBER OF WORKOUTS ===
      const expectedDays = enrichedValidatedData.trainingDays?.length || 3;
      console.log(`Post-processing: Expected ${expectedDays} workouts based on trainingDays`);

      if (workoutPlan.workouts && Array.isArray(workoutPlan.workouts)) {
        const originalCount = workoutPlan.workouts.length;
        console.log(`Post-processing: AI generated ${originalCount} workouts`);

        // 1. Filter out INVALID workouts (0 exercises, rest days, cardio-only)
        const validWorkouts = workoutPlan.workouts.filter((workout: any) => {
          // Must have exercises array with at least 1 exercise
          if (!workout.exercises || !Array.isArray(workout.exercises) || workout.exercises.length === 0) {
            console.log(`[FILTER] Removed "${workout.name}" - no exercises (exercises=${workout.exercises?.length || 0})`);
            return false;
          }
          // Skip rest days or cardio-only workouts
          const name = (workout.name || '').toLowerCase();
          const isRestDay = name.includes('descanso') || name.includes('rest') || name.includes('recuperação') || name.includes('recovery');
          const isCardioOnly = name.includes('cardio') && !name.includes('push') && !name.includes('pull') && !name.includes('legs') && !name.includes('upper') && !name.includes('lower');
          if (isRestDay || isCardioOnly) {
            console.log(`[FILTER] Removed "${workout.name}" - rest/cardio-only day`);
            return false;
          }
          // Ensure warmup object exists
          if (!workout.warmup || typeof workout.warmup !== 'object') {
            workout.warmup = {
              description: "Aquecimento específico com 1-2 séries leves do primeiro exercício",
              duration: `${WARMUP_STRATEGY[enrichedValidatedData.sessionDuration || "45min"]?.timeMinutes ?? 3} minutos`,
              exercises: ["Mobilidade articular", "Série leve do primeiro exercício"]
            };
          }
          return true;
        });

        console.log(`Post-processing: After filtering invalid -> ${validWorkouts.length} workouts`);

        // 2. FORCE trim to expected number of days - THIS IS CRITICAL
        let finalWorkouts;
        if (validWorkouts.length > expectedDays) {
          console.log(`[TRIM] Cutting from ${validWorkouts.length} to ${expectedDays} workouts`);
          // Take unique workouts up to expectedDays
          // Prioritize workouts with different names/focuses to ensure variety
          const uniqueWorkouts = [];
          const seenNames = new Set<string>();

          for (const workout of validWorkouts) {
            // Create a simplified key for deduplication
            const nameKey = (workout.name || '').toLowerCase().replace(/[^a-z]/g, '');
            if (!seenNames.has(nameKey)) {
              seenNames.add(nameKey);
              uniqueWorkouts.push(workout);
            }
            if (uniqueWorkouts.length >= expectedDays) break;
          }

          // If we still don't have enough unique ones, just take the first N
          if (uniqueWorkouts.length < expectedDays) {
            finalWorkouts = validWorkouts.slice(0, expectedDays);
          } else {
            finalWorkouts = uniqueWorkouts.slice(0, expectedDays);
          }
        } else {
          finalWorkouts = validWorkouts;
        }

        // 3. REORDER workouts to match the expected dayStructure (Empurrar → Puxar → Pernas)
        const splitRule = getSplitRule({
          trainingDays: enrichedValidatedData.trainingDays || [],
          splitPreference: enrichedValidatedData.splitPreference,
          experienceLevel: enrichedValidatedData.experienceLevel,
        });

        const reorderedWorkouts = reorderWorkoutsByDayStructure(finalWorkouts, splitRule.dayStructure);

        // 3b. REORDER EXERCISES within each workout (prioritize user's body areas + large groups)
        const userPriorities = enrichedValidatedData.bodyAreas || [];
        const workoutsWithReorderedExercises = reorderedWorkouts.map((workout: any) => {
          if (workout.exercises && Array.isArray(workout.exercises)) {
            const exercises = reorderExercisesWithinWorkout(workout.exercises, userPriorities);
            // O aquecimento cita o exercício que abre a sessão, já na ordem final (a IA escreve antes do
            // reordenamento e citava outro). 30 min: 1 série leve (regra do Alex); demais: 1 a 2.
            const firstName = exercises[0]?.name;
            const warmupSets = enrichedValidatedData.sessionDuration === "30min" ? "1 série leve" : "1 a 2 séries leves";
            // Só quando o aquecimento do tempo dela é específico (30 e 45 min); 60 min tem parte geral.
            const specificWarmup = WARMUP_STRATEGY[enrichedValidatedData.sessionDuration || "45min"]?.type === "specific";
            const warmup = specificWarmup && firstName && workout.warmup
              ? { ...workout.warmup, exercises: [`${warmupSets} de ${firstName}`] }
              : workout.warmup;
            return { ...workout, exercises, warmup };
          }
          return workout;
        });

        // 4. Assign workoutPlan.workouts with the REORDERED array
        workoutPlan.workouts = workoutsWithReorderedExercises;

        // 5. Update weeklyFrequency to match actual workout count
        workoutPlan.weeklyFrequency = workoutPlan.workouts.length;

        console.log(`Post-processing FINAL: ${originalCount} -> ${workoutPlan.workouts.length} workouts (expected: ${expectedDays})`);

        // 6. Validate the final count
        if (workoutPlan.workouts.length !== expectedDays) {
          console.warn(`[WARNING] Final workout count (${workoutPlan.workouts.length}) still differs from expected (${expectedDays})`);
        }
      } else {
        console.error(`[ERROR] workoutPlan.workouts is not an array:`, typeof workoutPlan.workouts);
      }

      // === VALIDATE THE PLAN ===
      revalidate = () => validateWorkoutPlan(
        workoutPlan,
        filteredExercises,
        {
          trainingDays: enrichedValidatedData.trainingDays,
          injuryAreas: enrichedValidatedData.injuryAreas || [],
          experienceLevel: enrichedValidatedData.experienceLevel,
          goal: enrichedValidatedData.goal,
          includeCardio: enrichedValidatedData.includeCardio,
          cardioTiming: enrichedValidatedData.cardioTiming,
          sessionDuration: enrichedValidatedData.sessionDuration,
          sleepHours: enrichedValidatedData.sleepHours,
          stressLevel: enrichedValidatedData.stressLevel,
          bodyAreas: enrichedValidatedData.bodyAreas || [],
        }
      );
      validationWarnings = revalidate();

      if (validationWarnings.errors.length > 0) {
        console.error("Workout plan validation ERRORS:", validationWarnings.errors);
      }

      if (validationWarnings.warnings.length > 0) {
        console.warn("Workout plan validation warnings:", validationWarnings.warnings);
      }

     } catch (attemptError) {
      console.error(`[ALEX] Tentativa ${alexAttempt} falhou:`, attemptError instanceof Error ? attemptError.message : attemptError);
      alexDiagnostics.push({ attempt: alexAttempt, ms: Date.now() - alexAttemptStartedAt, blocking: null, error: attemptError instanceof Error ? attemptError.message : String(attemptError), usage: alexAttemptUsage });
      if (alexBest || alexAttempt >= alexMaxAttempts || !alexHasTimeForRetry(Date.now() - alexAttemptStartedAt)) {
        if (alexBest) break;
        throw attemptError;
      }
      continue;
     }

      let alexCheck = checkAlexRules(workoutPlan, alexCtx);
      const alexRawBlocking = alexCheck.blocking;
      let alexRepairs: string[] = [];
      if (alexCheck.blocking.length > 0 && !alexSkipRepair) {
        // Conserto no código (aritmética de séries e trocas simples), sem nova geração.
        const repaired = repairAlexPlan(workoutPlan, alexCtx);
        const recheck = checkAlexRules(repaired.plan, alexCtx);
        const overMax = (list: string[]) => list.filter((b) => b.includes("o máximo para o tempo dela")).length;
        // Sessão acima do tempo é o erro mais grave: o conserto vale sempre que ele some.
        const fresh = recheck.blocking.filter((b) => !alexCheck.blocking.some((o) => o.split(":")[0] === b.split(":")[0])).length;
        const better = recheck.blocking.length < alexCheck.blocking.length && fresh === 0;
        const fixesOverMax = overMax(recheck.blocking) < overMax(alexCheck.blocking) && fresh === 0;
        if (repaired.changes.length > 0 && (better || fixesOverMax)) {
          workoutPlan = repaired.plan;
          alexCheck = recheck;
          alexRepairs = repaired.changes;
          if (revalidate) validationWarnings = revalidate(); // a validação vale para o plano que será entregue
        }
      }
      console.log(`[ALEX] Tentativa ${alexAttempt}: ${alexRawBlocking.length} bloqueio(s) da IA, ${alexCheck.blocking.length} após conserto`, alexCheck.blocking, alexRepairs);
      alexDiagnostics.push({ attempt: alexAttempt, ms: Date.now() - alexAttemptStartedAt, blocking: alexCheck.blocking, rawBlocking: alexRawBlocking, repairs: alexRepairs, usage: alexAttemptUsage });
      if (!alexBest || alexCheck.blocking.length < alexBest.alex.blocking.length) {
        alexBest = { plan: workoutPlan, validation: validationWarnings, alex: alexCheck, attempt: alexAttempt, repairs: alexRepairs };
      }
      if (alexCheck.blocking.length === 0) break;
      if (!alexHasTimeForRetry(Date.now() - alexAttemptStartedAt)) {
        console.warn("[ALEX] Sem tempo para nova tentativa; fica a melhor até aqui.");
        break;
      }
      // Nova geração com a lista do que corrigir (não reenvia o plano inteiro: menos tokens e menos tempo)
      aiMessages[1] = { role: "user", content: userPrompt + "\n\n" + buildRetryMessage(alexCheck.blocking) };
    }

    if (!alexBest) throw new Error("Nenhuma tentativa gerou um plano válido");
    workoutPlan = alexBest.plan;
    validationWarnings = alexBest.validation;

    // Progressão de 8 semanas do Alex (vem do código, não da IA)
    workoutPlan.progressionPlan = buildAlexProgressionPlan(enrichedValidatedData.experienceLevel ?? null);
    workoutPlan.alexReview = {
      passed: alexBest.alex.blocking.length === 0,
      attempt: alexBest.attempt,
      pendingIssues: alexBest.alex.blocking,
      notes: alexBest.alex.notes,
      volumeWithCredits: alexBest.alex.volume.credited,
      repairs: alexBest.repairs,
      goalNotice: alexGoalRule.notice,
      ...(alexIsTestUser ? { model: alexModel, attempts: alexDiagnostics, totalMs: Date.now() - alexStartedAt } : {}),
    };
    if (alexGoalRule.notice) {
      validationWarnings.warnings.push(alexGoalRule.notice);
      // plan.warnings é o que a aluna vê e o que o app salva
      workoutPlan.warnings = [alexGoalRule.notice, ...(Array.isArray(workoutPlan.warnings) ? workoutPlan.warnings : [])];
    }
    if (alexBest.alex.blocking.length > 0) {
      validationWarnings.warnings.push(
        ...alexBest.alex.blocking.map((b) => `[Revisão do treinador] ${b}`),
      );
    }

    // Calculate REAL volume from exercises (replace AI's declared values)
    const aiDeclaredVolume = workoutPlan.weeklyVolume || {};
    const calculatedVolume = calculateActualWeeklyVolume(workoutPlan);
    
    // Log comparison for debugging
    console.log("Volume comparison - AI declared:", JSON.stringify(aiDeclaredVolume));
    console.log("Volume comparison - Calculated:", JSON.stringify(calculatedVolume));
    
    // Replace with calculated volume
    // Volume salvo = séries diretas pelo grupo do CATÁLOGO (mesma conta da conferência do Alex)
    workoutPlan.weeklyVolume = { ...calculatedVolume, ...alexBest.alex.volume.direct };

    console.log("Successfully generated workout plan for user:", userId);

    // Treino vendido: o rascunho é gravado aqui e só o treinador o vê antes da aprovação.
    if (usesProgram) {
      const { data: savedPlan, error: saveError } = await supabase.rpc("save_program_draft", {
        p_user_id: userId,
        p_plan: workoutPlan,
        p_input: programInputRecord(validatedData),
        p_rules_version: PROGRAM_RULES_VERSION,
        p_model: alexModel,
      });
      if (saveError || !savedPlan) {
        console.error("Program draft save error:", saveError?.message);
        return new Response(
          JSON.stringify({ error: programMessage(saveError?.message) }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({ savedPlan }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ 
        plan: workoutPlan,
        validationErrors: validationWarnings.errors.length > 0 
          ? validationWarnings.errors 
          : undefined,
        validationWarnings: validationWarnings.warnings.length > 0 
          ? validationWarnings.warnings 
          : undefined
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error generating workout:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
//                          HELPER FUNCTIONS
// ═══════════════════════════════════════════════════════════════════════════════

function getAllowedLevels(userLevel: string): string[] {
  switch (userLevel) {
    case "beginner":
      return ["Iniciante"];
    case "intermediate":
      return ["Iniciante", "Intermediário"];
    case "advanced":
      return ["Iniciante", "Intermediário", "Avançado", "Intermediário e Avançado", "Iniciante a Avançado"];
    default:
      return ["Iniciante"];
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          LEARNING CONTEXT V2 - FASE 2 (LOGGING ONLY)
// ═══════════════════════════════════════════════════════════════════════════════

// Feature flags for gradual rollout
const LEARNING_CONTEXT_V2_FLAGS = {
  enabled: true,           // Master switch
  loggingOnly: false,      // ✅ ATIVADO: Ajustes dinâmicos aplicados
  maxAdjustment: 0.15,     // Max ±15% adjustment
  minSessions: 5,          // Minimum sessions before applying adjustments
};

interface SessionData {
  perceived_effort: number | null;
  completed_sets: number;
  total_sets: number;
  completed_at: string | null;
  duration_minutes: number | null;
}

interface LoadData {
  exercise_name: string;
  load_value: string;
  created_at: string;
}

interface LearningContextV2Metrics {
  sessionsAnalyzed: number;
  avgRpe: number | null;
  rpeStdDev: number | null;
  completionRate: number | null;
  avgSessionDuration: number | null;
  actualFrequency: number | null;
  plannedFrequency: number;
}

interface LearningContextV2Adjustments {
  volumeMultiplier: number;
  intensityShift: 'maintain' | 'increase' | 'decrease';
  deloadRecommended: boolean;
  confidenceScore: number;
}

interface LearningContextV2Guardrails {
  canApplyAdjustments: boolean;
  blockedReason?: string;
  cooldownActive: boolean;
}

interface LearningContextV2 {
  metrics: LearningContextV2Metrics;
  adjustments: LearningContextV2Adjustments;
  guardrails: LearningContextV2Guardrails;
  promptContext: string;
  rawData: {
    sessions: SessionData[];
    loads: LoadData[];
    progressions: string[];
    stagnations: string[];
  };
}

function calculateStdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const squareDiffs = values.map(v => Math.pow(v - mean, 2));
  return Math.sqrt(squareDiffs.reduce((a, b) => a + b, 0) / values.length);
}

function calculateActualFrequency(sessions: SessionData[]): number | null {
  if (sessions.length < 2) return null;
  
  const dates = sessions
    .filter(s => s.completed_at)
    .map(s => new Date(s.completed_at!).getTime())
    .sort((a, b) => a - b);
  
  if (dates.length < 2) return null;
  
  const daySpan = (dates[dates.length - 1] - dates[0]) / (1000 * 60 * 60 * 24);
  if (daySpan < 7) return null; // Need at least a week of data
  
  const weeks = daySpan / 7;
  return parseFloat((sessions.length / weeks).toFixed(1));
}

function calculateVolumeAdjustment(metrics: LearningContextV2Metrics): LearningContextV2Adjustments {
  let multiplier = 1.0;
  let intensityShift: 'maintain' | 'increase' | 'decrease' = 'maintain';
  let deloadRecommended = false;
  let confidenceScore = 0;
  
  // Only calculate if we have enough data
  if (metrics.sessionsAnalyzed < LEARNING_CONTEXT_V2_FLAGS.minSessions) {
    return {
      volumeMultiplier: 1.0,
      intensityShift: 'maintain',
      deloadRecommended: false,
      confidenceScore: 0,
    };
  }
  
  // Confidence based on data quantity
  confidenceScore = Math.min(1, metrics.sessionsAnalyzed / 10) * 0.5;
  
  // Adjust by frequency ratio
  if (metrics.actualFrequency !== null && metrics.plannedFrequency > 0) {
    const frequencyRatio = metrics.actualFrequency / metrics.plannedFrequency;
    confidenceScore += 0.2;
    
    if (frequencyRatio < 0.7) {
      // Training much less - slight compensation per session
      multiplier += 0.05;
    } else if (frequencyRatio > 1.2) {
      // Training much more - distribute volume
      multiplier -= 0.08;
    }
  }
  
  // Adjust by RPE
  if (metrics.avgRpe !== null) {
    confidenceScore += 0.2;
    
    if (metrics.avgRpe >= 9.0) {
      // Very high RPE - deload recommended
      multiplier -= 0.15;
      intensityShift = 'decrease';
      deloadRecommended = true;
    } else if (metrics.avgRpe >= 8.5) {
      // High RPE - reduce volume
      multiplier -= 0.10;
      intensityShift = 'decrease';
    } else if (metrics.avgRpe <= 5.5) {
      // Low RPE - can increase
      multiplier += 0.05;
      intensityShift = 'increase';
    }
  }
  
  // Adjust by completion rate
  if (metrics.completionRate !== null) {
    confidenceScore += 0.1;
    
    if (metrics.completionRate < 0.70) {
      // Very low completion - significantly reduce
      multiplier -= 0.15;
    } else if (metrics.completionRate < 0.80) {
      // Low completion - reduce
      multiplier -= 0.05;
    } else if (metrics.completionRate >= 0.95 && metrics.avgRpe !== null && metrics.avgRpe < 7) {
      // High completion + low RPE - can increase
      multiplier += 0.05;
    }
  }
  
  // Apply guardrails: limit to ±15%
  const maxAdj = LEARNING_CONTEXT_V2_FLAGS.maxAdjustment;
  multiplier = Math.max(1 - maxAdj, Math.min(1 + maxAdj, multiplier));
  
  return {
    volumeMultiplier: parseFloat(multiplier.toFixed(2)),
    intensityShift,
    deloadRecommended,
    confidenceScore: parseFloat(confidenceScore.toFixed(2)),
  };
}

function buildLearningContextV2(
  sessions: SessionData[], 
  loadHistory: LoadData[],
  plannedFrequency: number
): LearningContextV2 {
  // Calculate metrics
  const sessionsWithRpe = sessions.filter(s => s.perceived_effort !== null && s.perceived_effort > 0);
  const rpeValues = sessionsWithRpe.map(s => s.perceived_effort!);
  
  const avgRpe = rpeValues.length > 0
    ? parseFloat((rpeValues.reduce((a, b) => a + b, 0) / rpeValues.length).toFixed(1))
    : null;
  
  const rpeStdDev = rpeValues.length >= 2
    ? parseFloat(calculateStdDev(rpeValues).toFixed(2))
    : null;
  
  const totalPrescribed = sessions.reduce((sum, s) => sum + s.total_sets, 0);
  const totalCompleted = sessions.reduce((sum, s) => sum + s.completed_sets, 0);
  const completionRate = totalPrescribed > 0 
    ? parseFloat((totalCompleted / totalPrescribed).toFixed(2))
    : null;
  
  const durations = sessions.filter(s => s.duration_minutes).map(s => s.duration_minutes!);
  const avgSessionDuration = durations.length > 0
    ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
    : null;
  
  const actualFrequency = calculateActualFrequency(sessions);
  
  const metrics: LearningContextV2Metrics = {
    sessionsAnalyzed: sessions.length,
    avgRpe,
    rpeStdDev,
    completionRate,
    avgSessionDuration,
    actualFrequency,
    plannedFrequency,
  };
  
  // Analyze load progressions
  const loadsByExercise: Record<string, { value: string; date: string }[]> = {};
  loadHistory.forEach(load => {
    if (!loadsByExercise[load.exercise_name]) {
      loadsByExercise[load.exercise_name] = [];
    }
    loadsByExercise[load.exercise_name].push({
      value: load.load_value,
      date: load.created_at
    });
  });
  
  const progressions: string[] = [];
  const stagnations: string[] = [];
  
  Object.entries(loadsByExercise).forEach(([exercise, loads]) => {
    if (loads.length >= 2) {
      const sortedLoads = loads.sort((a, b) => 
        new Date(a.date).getTime() - new Date(b.date).getTime()
      );
      const oldest = parseFloat(sortedLoads[0].value) || 0;
      const newest = parseFloat(sortedLoads[sortedLoads.length - 1].value) || 0;
      
      if (oldest > 0 && newest > oldest) {
        const increase = (((newest - oldest) / oldest) * 100).toFixed(0);
        progressions.push(`${exercise}: ${sortedLoads[0].value} → ${sortedLoads[sortedLoads.length - 1].value} (+${increase}%)`);
      } else if (oldest > 0 && newest === oldest && loads.length >= 4) {
        stagnations.push(exercise);
      }
    }
  });
  
  // Calculate adjustments
  const adjustments = calculateVolumeAdjustment(metrics);
  
  // Check guardrails
  const guardrails: LearningContextV2Guardrails = {
    canApplyAdjustments: false,
    cooldownActive: false,
  };
  
  if (sessions.length < LEARNING_CONTEXT_V2_FLAGS.minSessions) {
    guardrails.blockedReason = `Dados insuficientes (${sessions.length}/${LEARNING_CONTEXT_V2_FLAGS.minSessions} sessões)`;
  } else if (LEARNING_CONTEXT_V2_FLAGS.loggingOnly) {
    guardrails.blockedReason = 'Modo logging only ativo (Fase 2 Alpha)';
  } else {
    guardrails.canApplyAdjustments = true;
  }
  
  // Build prompt context
  const promptContext = buildPromptContext(metrics, adjustments, guardrails, progressions, stagnations);
  
  return {
    metrics,
    adjustments,
    guardrails,
    promptContext,
    rawData: { sessions, loads: loadHistory, progressions, stagnations },
  };
}

function buildPromptContext(
  metrics: LearningContextV2Metrics,
  adjustments: LearningContextV2Adjustments,
  guardrails: LearningContextV2Guardrails,
  progressions: string[],
  stagnations: string[]
): string {
  let context = `
## 🧠 HISTÓRICO DO USUÁRIO (LEARNING CONTEXT V2)

### Últimas ${metrics.sessionsAnalyzed} sessões analisadas:`;

  if (metrics.avgRpe !== null) {
    context += `\n- RPE médio: ${metrics.avgRpe}/10`;
    if (metrics.rpeStdDev !== null) {
      context += ` (desvio: ±${metrics.rpeStdDev})`;
    }
  }
  
  if (metrics.completionRate !== null) {
    context += `\n- Taxa de conclusão: ${(metrics.completionRate * 100).toFixed(0)}%`;
  }
  
  if (metrics.actualFrequency !== null) {
    context += `\n- Frequência real: ${metrics.actualFrequency} dias/semana (planejado: ${metrics.plannedFrequency})`;
  }
  
  if (metrics.avgSessionDuration !== null) {
    context += `\n- Duração média: ${metrics.avgSessionDuration} min`;
  }

  if (progressions.length > 0) {
    context += `\n\n### Progressão de Cargas Detectada:`;
    progressions.slice(0, 5).forEach(p => {
      context += `\n- ${p}`;
    });
  }
  
  if (stagnations.length > 0) {
    context += `\n\n### ⚠️ Estagnação Detectada:`;
    stagnations.slice(0, 3).forEach(s => {
      context += `\n- ${s}`;
    });
  }

  // Build recommendations based on data
  const recommendations: string[] = [];
  
  if (metrics.avgRpe !== null) {
    if (metrics.avgRpe > 8.5) {
      recommendations.push("⚠️ RPE ALTO: Considerar reduzir volume em 10-15% para evitar overtraining");
    } else if (metrics.avgRpe < 5.5) {
      recommendations.push("📈 RPE BAIXO: Considerar aumentar intensidade/volume para maior estímulo");
    } else if (metrics.avgRpe >= 6 && metrics.avgRpe <= 8) {
      recommendations.push("✅ RPE ideal (6-8): Manter progressão atual");
    }
  }

  if (metrics.completionRate !== null && metrics.completionRate < 0.80) {
    recommendations.push("⚠️ TAXA CONCLUSÃO BAIXA (<80%): Simplificar treino, reduzir exercícios por sessão");
  }

  if (stagnations.length > 0) {
    recommendations.push(`🔄 ESTAGNAÇÃO: Incluir variação de estímulo para: ${stagnations.slice(0, 3).join(', ')}`);
  }
  
  if (adjustments.deloadRecommended) {
    recommendations.push("🛑 DELOAD RECOMENDADO: Alta fadiga acumulada detectada");
  }

  if (recommendations.length > 0) {
    context += `\n\n### 🎯 Recomendações Baseadas em Dados:`;
    recommendations.forEach(r => {
      context += `\n${r}`;
    });
  }
  
  // V2: Show calculated adjustments (logging mode - informational only)
  context += `\n
### 📊 Ajuste Calculado (V2 - Logging Only):
- Multiplicador de volume: ${adjustments.volumeMultiplier}x
- Direção de intensidade: ${adjustments.intensityShift}
- Confiança: ${(adjustments.confidenceScore * 100).toFixed(0)}%
- Status: ${guardrails.canApplyAdjustments ? '✅ Ativo' : `⏸️ ${guardrails.blockedReason}`}

### ⚠️ INSTRUÇÕES DE AJUSTE:
- Use as informações acima para INFORMAR a prescrição
- Se RPE está alto: PRIORIZE recuperação sobre volume
- Se há estagnação: INCLUA variações dos exercícios estagnados
- Se taxa de conclusão é baixa: REDUZA número de exercícios por sessão
`;

  return context;
}

// Legacy function for backwards compatibility
function buildLearningContext(sessions: SessionData[], loadHistory: LoadData[]): string {
  const context = buildLearningContextV2(sessions, loadHistory, 3);
  return context.promptContext;
}

// ═══════════════════════════════════════════════════════════════════════════════
//                          USER PROMPT BUILDER
// ═══════════════════════════════════════════════════════════════════════════════

function buildUserPrompt(
  userData: ValidatedUserData, 
  exercises: Exercise[], 
  learningContext: string = "",
  learningContextMultiplier: number = 1.0
): string {
  // Calculate BMI
  const heightM = (userData.height || 170) / 100;
  const weight = userData.weight || 70;
  const bmi = (weight / (heightM * heightM)).toFixed(1);
  
  let bmiCategory = "normal";
  if (parseFloat(bmi) < 18.5) bmiCategory = "abaixo do peso";
  else if (parseFloat(bmi) >= 25 && parseFloat(bmi) < 30) bmiCategory = "sobrepeso";
  else if (parseFloat(bmi) >= 30) bmiCategory = "obesidade";

  // Calculate volume ranges using NEW system with Learning Context V2 multiplier
  const level = userData.experienceLevel || "beginner";
  const goalsLabel = (userData.goals && userData.goals.length > 0)
    ? userData.goals.map((goal) => getGoalShort(goal)).join(" + ")
    : getGoalShort(userData.goal);
  const volumeRanges = calculateVolumeRanges({
    experienceLevel: level,
    goal: userData.goal,
    sessionDuration: userData.sessionDuration,
    trainingDaysCount: userData.trainingDays?.length || 3,
    sleepHours: userData.sleepHours,
    stressLevel: userData.stressLevel,
    learningContextMultiplier: learningContextMultiplier,
  });

  // FALLBACK: Em sessões de 30min COM BAIXA FREQUÊNCIA (≤3x/semana), remover grupos pequenos das prioridades
  // Com 4+ dias/semana, mesmo em 30min, há volume semanal suficiente para grupos pequenos
  const SMALL_MUSCLE_GROUPS_30MIN = ["arms", "biceps", "triceps", "braços", "bíceps", "tríceps"];
  const isShortSession = userData.sessionDuration === "30min";
  const trainingFrequency = userData.trainingDays?.length || 0;
  const shouldIgnoreSmallGroups = isShortSession && trainingFrequency <= 3;
  const filteredFocusAreas = shouldIgnoreSmallGroups
    ? (userData.bodyAreas || []).filter(area => !SMALL_MUSCLE_GROUPS_30MIN.includes(area.toLowerCase()))
    : (userData.bodyAreas || []);

  // Calculate density strategy for time-limited sessions
  const densityStrategy = calculateDensityStrategy({
    sessionDuration: userData.sessionDuration || "45min",
    goal: userData.goal,
    experienceLevel: level,
    focusAreas: filteredFocusAreas  // Usa áreas filtradas
  });

  // Determine if user has focus preference for isolation exercises
  const hasUserPreference = filteredFocusAreas.length > 0;

  // Group exercises by muscle group
  const exercisesByMuscle: Record<string, Exercise[]> = {};
  exercises.forEach((ex) => {
    const group = ex.muscle_group || "Outros";
    if (!exercisesByMuscle[group]) {
      exercisesByMuscle[group] = [];
    }
    exercisesByMuscle[group].push(ex);
  });

  // Build exercise catalog string
  let catalogStr = "\n## CATÁLOGO DE EXERCÍCIOS DISPONÍVEIS:\n";
  Object.entries(exercisesByMuscle).forEach(([group, exList]) => {
    catalogStr += `\n### ${group}:\n`;
    exList.forEach((ex) => {
      catalogStr += `- ${ex.name} | Nível: ${ex.training_level} | Equipamento: ${ex.equipment || "N/A"}\n`;
    });
  });

  // Build health section
  let healthSection = "";
  if (userData.hasHealthConditions) {
    if (userData.injuryAreas && userData.injuryAreas.length > 0) {
      healthSection = `
## CONDIÇÕES DE SAÚDE E DOR
- Possui condições/lesões: SIM
- REGIÕES AFETADAS: ${userData.injuryAreas.map(getInjuryLabel).join(', ')}
${userData.injuryAreas.map(area => {
  const detail = userData.injuryDetails?.[area];
  const detailParts: string[] = [];
  if (detail?.side) detailParts.push(`Lado: ${getInjurySideLabel(detail.side)}`);
  if (detail?.severity) detailParts.push(`Intensidade: ${getInjurySeverityLabel(detail.severity)}`);
  if (detail?.duration) detailParts.push(`Duração: ${getInjuryDurationLabel(detail.duration)}`);
  const detailSuffix = detailParts.length ? ` (${detailParts.join(' · ')})` : '';
  return `
### ${getInjuryLabel(area).toUpperCase()}${detailSuffix}:
- ${getInjuryAdaptationRules(area)}
- OBRIGATÓRIO: Incluir alternativas em cada exercício`;
}).join('\n')}
${userData.healthDescription ? `
- Descrição adicional: ${sanitizeForPrompt(userData.healthDescription)}` : ''}`;
    } else if (userData.healthDescription) {
      healthSection = `
## CONDIÇÕES DE SAÚDE E DOR
- Possui condições/lesões: SIM
- Descrição: ${sanitizeForPrompt(userData.healthDescription)}`;
    }
  } else {
    healthSection = `
## CONDIÇÕES DE SAÚDE E DOR
- Possui condições/lesões: NÃO
- Sem restrições`;
  }

  // Calculate periodization based on frequency and level
  const periodizationConfig = determinePeriodization({
    trainingDaysCount: userData.trainingDays?.length || 3,
    experienceLevel: level,
    goal: userData.goal,
  });

  // Analyze day pattern for split selection
  const dayPattern = analyzeDayPattern(userData.trainingDays || []);
  const freqKey = (userData.trainingDays?.length || 3).toString();
  
  // ═══════════════════════════════════════════════════════════════════════════════
  // MODELO LOW-COST GYM: SEMPRE USAR ROTINAS FIXAS
  // ═══════════════════════════════════════════════════════════════════════════════
  const splitRule = getSplitRule({
    trainingDays: userData.trainingDays || [],
    splitPreference: null, // Ignorado no modelo low-cost
    experienceLevel: userData.experienceLevel
  });

  // Build day pattern section
  const dayPatternSection = splitRule ? `
## 🗓️ PADRÃO DE DIAS E SPLIT OBRIGATÓRIO

**Dias selecionados:** ${dayPattern.dayNames.map(d => getDayLabel(d)).join(', ')}
**Padrão detectado:** ${getPatternLabel(dayPattern.pattern)}
${dayPattern.consecutiveGroups.length > 0 
  ? `**Dias consecutivos:** ${dayPattern.consecutiveGroups.map(g => g.map(d => getDayLabel(d)).join('→')).join(' | ')}` 
  : '**Dias consecutivos:** Nenhum (ideal para recuperação)'}

### ⚠️ SPLIT DEFINIDO (OBRIGATÓRIO):
- **Tipo:** ${splitRule.split}
- **Descrição:** ${splitRule.description}
- **Estrutura:** ${splitRule.dayStructure.join(' → ')}
${splitRule.specialInstruction ? `
### 🔴 INSTRUÇÃO ESPECIAL (CRÍTICA):
${splitRule.specialInstruction}
` : ''}
### REGRAS DE ESPAÇAMENTO (PREFERENCIAL):
1. PREFERIR espaçar estímulos do mesmo grupamento (48-72h ideal)
2. Se dias são consecutivos: EVITAR mesmo grupamento PRINCIPAL em dias seguidos
3. Grupamentos secundários/acessórios PODEM repetir em dias seguidos (ex: core, panturrilhas)
4. O VOLUME SEMANAL TOTAL é o que determina hipertrofia, não a distribuição exata
` : '';

  // Build density section for time-limited sessions
  const densitySection = densityStrategy.enabled ? `
## ⚡ MODO TEMPO LIMITADO ATIVADO

O usuário tem APENAS ${userData.sessionDuration} disponíveis para objetivo de ${getGoalShort(userData.goal)}.

### AQUECIMENTO OBRIGATÓRIO:
- ${densityStrategy.warmupStrategy.description}
- Tempo: ${densityStrategy.warmupStrategy.timeMinutes} minutos
- NÃO incluir aquecimento geral separado

### REGRA DE ISOLADOS:
${densityStrategy.allowIsolation 
  ? `✅ ISOLADOS PERMITIDOS - usuário solicitou foco em: ${userData.bodyAreas?.filter(a => 
      ['arms', 'biceps', 'triceps', 'braços', 'bíceps', 'tríceps', 'shoulders', 'ombros'].includes(a.toLowerCase())
    ).join(', ') || 'áreas específicas'}`
  : `❌ SEM ISOLADOS DE BRAÇO E OMBRO - bíceps, tríceps e ombro fecham pelos compostos (supino, remada, puxada). Panturrilha, core e flexora (mesa/cadeira) NÃO entram nesta proibição: continuam obrigatórios.`
}

### INSTRUÇÕES DE DENSIDADE:
1. DESCANSO REDUZIDO: 60-75s em compostos secundários${densityStrategy.allowIsolation ? ', 45-60s em isoladores' : ''}
2. MANTER descanso normal (90s) apenas no composto PRINCIPAL de cada treino
3. META: ${densityStrategy.targetSetsPerSession.min}-${densityStrategy.targetSetsPerSession.max} séries por sessão

### PRIORIZAÇÃO DE GRUPOS:
${hasUserPreference 
  ? `FOCO DO USUÁRIO: ${userData.bodyAreas?.join(', ')} → manter volume máximo`
  : `SEM PREFERÊNCIA → Priorizar: Peito, Costas, Quadríceps, Glúteos (11+ séries/semana)`
}
${!densityStrategy.allowIsolation ? `
### GRUPOS COM TRABALHO INDIRETO APENAS:
- Bíceps: coberto por remadas e puxadas
- Tríceps: coberto por supino e desenvolvimento
- Panturrilha e core NÃO entram aqui: continuam com exercício direto` : ''}

❌ PROIBIDO: Supersets entre equipamentos diferentes (problema de logística)
` : '';

  // Build volume section with CALCULATED values
  const volumeSection = `
## 🎯 VOLUME CALCULADO PARA ESTE USUÁRIO

**Perfil**: ${getLevelLabel(userData.experienceLevel)} | ${goalsLabel} | ${userData.sessionDuration || "45min"} | ${userData.trainingDays?.length || 3} dias/sem
**Split recomendado**: ${splitRule?.split || volumeRanges.recommendedSplit}
**Séries por treino**: ${densityStrategy.enabled ? `${densityStrategy.targetSetsPerSession.min}-${densityStrategy.targetSetsPerSession.max}` : `${volumeRanges.setsPerWorkout.min}-${volumeRanges.setsPerWorkout.max}`}
**Aquecimento**: ${densityStrategy.warmupStrategy.timeMinutes} min (${densityStrategy.warmupStrategy.type === 'specific' ? 'específico' : 'geral + específico'})

### FAIXAS DE VOLUME SEMANAL OBRIGATÓRIAS:
${buildVolumeTableWithPriorities(volumeRanges, densityStrategy.allowIsolation, userData.bodyAreas || [])}

### ⚠️ REGRAS CRÍTICAS:
- TODOS os grupamentos DEVEM estar DENTRO das faixas acima
- Cintura Escapular: OBRIGATÓRIO pelo menos 1 exercício (crucifixo inverso, remada aberta)
- Costas >= Peitoral em volume (equilíbrio postural)
${(userData.bodyAreas?.length ?? 0) > 0 ? `- ⭐ GRUPOS PRIORITÁRIOS já têm volume aumentado (+25%) na tabela acima` : ''}
- NUNCA reduzir grupos não-prioritários abaixo do mínimo
- Core INCLUI exercícios de lombar (Hiperextensão, Good Morning contam como core)
${!densityStrategy.allowIsolation ? '- Bíceps/Tríceps: ZERO séries diretas OK (trabalho indireto suficiente)' : ''}
- O plano será VALIDADO contra estes limites`;

  // Build periodization section
  const periodizationSection = `
## 📈 PERIODIZAÇÃO DEFINIDA PARA ESTE USUÁRIO

**Tipo**: ${getPeriodizationLabel(periodizationConfig)}
**Descrição**: ${periodizationConfig.description}
**Padrão semanal**: ${periodizationConfig.weeklyPattern}

### REGRAS DE PROGRESSÃO:
${periodizationConfig.progressionRules.map((rule, i) => `${i + 1}. ${rule}`).join('\n')}

### ⚠️ OBRIGATÓRIO NO JSON:
- Campo "periodization" deve ser: "${periodizationConfig.type}"
- Campo "progressionPlan" deve refletir as regras acima`;

  return `
═══════════════════════════════════════════════════════════════════════════════
                    DADOS DO USUÁRIO PARA PRESCRIÇÃO
═══════════════════════════════════════════════════════════════════════════════

## IDENTIFICAÇÃO
- Gênero: ${getGenderLabel(userData.gender)}
- Idade: ${userData.age || 30} anos
- Altura: ${userData.height || 170} cm
- Peso: ${userData.weight || 70} kg
- IMC: ${bmi} (${bmiCategory})

## OBJETIVO E PRAZO
- Objetivo: ${getGoalLabel(userData.goal)}
- Objetivos combinados: ${goalsLabel}
- Prazo: ${getTimeframeLabel(userData.timeframe ?? null)}

## DISPONIBILIDADE
- Dias por semana: ${userData.trainingDays?.length || 3} dias
- Dias específicos: ${userData.trainingDays?.map(getDayLabel).join(', ') || 'Flexível'}
- Padrão de dias: ${getPatternLabel(dayPattern.pattern)}
- Duração por sessão: ${getSessionLabel(userData.sessionDuration)}

## PREFERÊNCIAS
- Tipos de exercício: ${userData.exerciseTypes?.join(', ') || 'Variado'}
- Aceita cardio: ${userData.includeCardio ? 'SIM' : 'NÃO'}
${userData.includeCardio && userData.cardioTiming ? `- Timing do cardio: ${getCardioTimingLabel(userData.cardioTiming)}` : ''}
- Nível: ${getLevelLabel(userData.experienceLevel)}
- Preferência de variação: ${getVariationLabel(userData.variationPreference)}

## ÁREAS PRIORITÁRIAS
${userData.bodyAreas?.length > 0 
  ? `- Áreas para priorizar: ${userData.bodyAreas.join(', ')}\n- AÇÃO: Aumentar volume 20-30% APENAS nestas áreas` 
  : '- Distribuição equilibrada'}

${healthSection}

## RECUPERAÇÃO
- Sono: ${userData.sleepHours || "7-8"} horas
- Estresse: ${getStressLabel(userData.stressLevel)}
- Capacidade de recuperação: ${getRecoveryLabel(userData.sleepHours, userData.stressLevel)}

${userData.splitPreference === 'no_preference' ? `
## ⚠️ REGRA CRÍTICA - VARIEDADE MÁXIMA
- Split: Full Body 3x
- **NENHUM exercício pode se repetir na semana**
- Cada dia (A, B, C) DEVE ter exercícios DIFERENTES para cada grupamento
- Exemplo: Supino Reto (A) → Supino Inclinado (B) → Crucifixo (C)
- Esta regra é OBRIGATÓRIA e sobrepõe outras preferências de variação
` : ''}
${dayPatternSection}

${densitySection}

${volumeSection}

${periodizationSection}

${catalogStr}

═══════════════════════════════════════════════════════════════════════════════
                              INSTRUÇÕES FINAIS
═══════════════════════════════════════════════════════════════════════════════

🔴 REGRA #0 (CRÍTICA - LIMITES NÃO NEGOCIÁVEIS):
   O array "workouts" DEVE ter EXATAMENTE ${userData.trainingDays?.length || 3} treinos.
   
   🚨 LIMITE DE VOLUME POR SESSÃO (${userData.sessionDuration || '45min'}):
   - MÁXIMO DE SÉRIES: ${SESSION_SETS_PER_WORKOUT[userData.sessionDuration || '45min']?.max || 20}
   - MÍNIMO DE SÉRIES: ${SESSION_SETS_PER_WORKOUT[userData.sessionDuration || '45min']?.min || 14}
   
   💡 FLEXIBILIDADE: Distribua as séries como preferir (ex: 5 exercícios × 4 séries OU 7 exercícios × 3 séries).
   O importante é respeitar o TOTAL DE SÉRIES, não o número de exercícios.
   
   ⛔ VIOLAÇÕES QUE REJEITAM O PLANO:
   - Mais de ${SESSION_SETS_PER_WORKOUT[userData.sessionDuration || '45min']?.max || 20} séries por sessão
   - "Descanso Ativo", "Cardio Leve" como workout separado
   - Exercícios fora do catálogo

Gere um plano de treino completo seguindo RIGOROSAMENTE:

1. O SPLIT OBRIGATÓRIO: "${splitRule?.split || volumeRanges.recommendedSplit}" (definido acima)
2. Os RANGES DE VOLUME calculados acima
3. ${densityStrategy.enabled ? `${densityStrategy.targetSetsPerSession.min}-${densityStrategy.targetSetsPerSession.max}` : `${volumeRanges.setsPerWorkout.min}-${volumeRanges.setsPerWorkout.max}`} séries por treino (⚠️ NUNCA EXCEDER!)
4. A periodização "${periodizationConfig.type}" definida acima
5. TODAS as adaptações para condições de saúde
6. Priorização das áreas solicitadas: ${userData.bodyAreas?.length ? userData.bodyAreas.join(', ') + ' → USAR EXATAMENTE os valores +25% da tabela acima' : 'Nenhuma priorização específica'}
7. USE APENAS EXERCÍCIOS DO CATÁLOGO
8. INCLUA ALTERNATIVAS se houver lesão
9. VARIE os intervalos de descanso CONFORME a faixa de repetições
10. weeklyVolume DEVE ter TODOS os grupos DENTRO da faixa (core inclui lombar)
11. VERIFIQUE que total de séries × tempo/série ≤ tempo disponível
12. Aquecimento: ${densityStrategy.warmupStrategy.timeMinutes} min (${densityStrategy.warmupStrategy.description})
13. progressionPlan DEVE refletir a periodização "${periodizationConfig.type}"
14. Se dias são CONSECUTIVOS: EVITE mesmo grupamento principal em dias seguidos
${!densityStrategy.allowIsolation ? `15. ❌ SEM ISOLADOS DE BRAÇO E OMBRO (fecham pelos compostos). Panturrilha, core e flexora continuam obrigatórios` : ''}
${userData.includeCardio ? `
## CARDIO SOLICITADO
- Timing preferido: ${getCardioTimingLabel(userData.cardioTiming)}
${userData.cardioTiming === 'pre_workout' ? 
  `- INCLUIR cardio ANTES da força apenas em intensidade leve a moderada (LISS/MICT), NUNCA HIIT
- Duração pré-força:
  - Sessão de 45min: 8-10min
  - Sessão de 60min: 8-12min
- Se sessão = 30min: NÃO incluir cardio no treino de força; orientar cardio em dia separado` :
  userData.cardioTiming === 'post_workout' ? 
  `- INCLUIR cardio apenas em intensidade leve a moderada (LISS/MICT), NUNCA HIIT após treino de força
- Duração pós-força:
  - Sessão de 45min: 8-12min
  - Sessão de 60min: 10-15min
- Se sessão = 30min: NÃO incluir cardio no treino de força; orientar cardio em dia separado` :
  userData.cardioTiming === 'separate_day' ?
  `- NÃO incluir cardio na sessão de força
- Indicar no progressionPlan os dias ideais para cardio separado (dias sem treino de força)
- Se optar por HIIT, usar apenas em dia separado, duração total de 6-10min e máximo 2x/semana` :
  `- Decidir timing baseado em:
  - Objetivo: ${userData.goal === 'weight_loss' ? 'priorizar gasto calórico sem comprometer recuperação' : 'priorizar recuperação e aderência'}
  - Duração: ${userData.sessionDuration === '30min' ? 'sessão curta = cardio em dia separado obrigatório' : 'pós-treino curto pode ser usado com LISS/MICT'}
  - Nível e segurança: evitar HIIT em iniciantes com dor lombar, joelho ou quadril
  - REGRA FIXA: NUNCA prescrever HIIT após treino de força`
}` : ''}
${learningContext}`;
}

function getGenderLabel(gender: string | null): string {
  const labels: Record<string, string> = { female: "Feminino", male: "Masculino", other: "Outro" };
  return labels[gender || "other"] || "Não informado";
}

function getGoalLabel(goal: string | null): string {
  const labels: Record<string, string> = {
    weight_loss: "EMAGRECIMENTO - densidade alta, pausas curtas, reps 12-20",
    hypertrophy: "HIPERTROFIA - volume progressivo, reps 6-12",
    health: "SAÚDE - volume moderado, reps 10-15",
    performance: "PERFORMANCE - intensidade alta, reps 4-6",
  };
  return labels[goal || "health"] || "SAÚDE";
}

function getGoalShort(goal: string | null): string {
  const labels: Record<string, string> = {
    weight_loss: "Emagrecimento", hypertrophy: "Hipertrofia",
    health: "Saúde", performance: "Performance",
  };
  return labels[goal || "health"] || "Saúde";
}

function getTimeframeLabel(timeframe: string | null): string {
  const labels: Record<string, string> = {
    "3months": "3 meses - progressão acelerada",
    "6months": "6 meses - progressão moderada",
    "12months": "12 meses - progressão gradual",
  };
  return labels[timeframe || "6months"] || "6 meses";
}

function getDayLabel(day: string): string {
  const labels: Record<string, string> = {
    mon: "Segunda", tue: "Terça", wed: "Quarta",
    thu: "Quinta", fri: "Sexta", sat: "Sábado", sun: "Domingo",
  };
  return labels[day] || day;
}

function getSessionLabel(duration: string | null): string {
  const labels: Record<string, string> = {
    "30min": "30 min - 4-6 exercícios, supersets",
    "45min": "45 min - 5-7 exercícios",
    "60min": "60 min - 6-8 exercícios",
  };
  return labels[duration || "45min"] || "45 min";
}

function getLevelLabel(level: string | null): string {
  const labels: Record<string, string> = {
    beginner: "INICIANTE - 70%+ máquinas, progressão linear",
    intermediate: "INTERMEDIÁRIO - 50% máquinas + 50% pesos livres",
    advanced: "AVANÇADO - pesos livres, métodos avançados",
  };
  return labels[level || "beginner"] || "INICIANTE";
}

function getVariationLabel(variation: string | null): string {
  const labels: Record<string, string> = {
    high: "ALTA - troca semanal de acessórios",
    moderate: "MODERADA - troca a cada 2 semanas",
    low: "BAIXA - treino fixo 4 semanas",
  };
  return labels[variation || "moderate"] || "MODERADA";
}

function getCardioTimingLabel(timing: string | null | undefined): string {
  const labels: Record<string, string> = {
    pre_workout: "Pré-treino (apenas LISS/MICT curto)",
    post_workout: "Pós-treino (apenas LISS/MICT curto)",
    separate_day: "Em dias separados (não incluir na sessão de força)",
    ai_decides: "IA decide baseado no objetivo e tempo disponível",
  };
  return labels[timing || "ai_decides"] || "IA decide";
}

function getStressLabel(stress: string | null): string {
  const labels: Record<string, string> = {
    low: "BAIXO", moderate: "MODERADO", high: "ALTO - aplicar redução",
  };
  return labels[stress || "moderate"] || "MODERADO";
}

function getRecoveryLabel(sleepHours: string | null, stressLevel: string | null): string {
  if (hasLowRecovery(sleepHours, stressLevel)) {
    return "BAIXA - volume reduzido em 10%";
  }
  return "ADEQUADA";
}
