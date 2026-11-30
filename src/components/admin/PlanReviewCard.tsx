import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, ChevronDown, Loader2, AlertTriangle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import type { WorkoutDay, WorkoutExercise, WorkoutPlanData } from '@/types/workout';
import { isWorkoutPlanData } from '@/types/workout';
import { toast } from 'sonner';
import { formatDate, formatDateTime, parQStateLabel, programErrorMessage } from '@/lib/program';
import { PlanHistory, PlanLoads } from './PlanReviewDetails';
import { applyNameChange, finalizeExercise, findInCatalog, wasRenamed, type CatalogExercise } from '@/lib/planReviewEdit';

interface ReviewItem {
  id: string;
  user_id: string;
  review_kind: 'legacy' | 'block_1' | 'block_2' | 'edit';
  block: 1 | 2 | null;
  block_valid_until: string | null;
  block2_requested_at: string | null;
  block2_notes: string | null;
  access_open: boolean | null;
  consent_ok: boolean;
  parq_state: string | null;
  plan_name: string;
  description: string | null;
  weekly_frequency: number;
  session_duration: string;
  created_at: string;
  review_status: 'pending_review' | 'approved';
  trainer_note: string | null;
  plan_data: unknown;
  email: string | null;
  student: { name?: string | null; gender?: string | null; birth_date?: string | null; age?: number | null; height?: number | null; weight?: number | null } | null;
  onboarding: Record<string, unknown> | null;
  par_q: { any_yes?: boolean | null; submitted_at?: string | null } | null;
}

const BLOCK_LABEL: Record<1 | 2, string> = { 1: 'Semanas 1 a 4', 2: 'Semanas 5 a 8' };

const isWaiting = (item: ReviewItem) => item.review_status === 'pending_review' || item.review_kind === 'block_2';

const REVIEW_QUERY_KEY = ['admin-plans-for-review'];
const CATALOG_LIST_ID = 'plan-review-exercise-catalog';

// Na tela, cada exercício guarda como estava quando o plano foi aberto.
type DraftExercise = WorkoutExercise & { _origName: string; _origEquipment: string | undefined };
type DraftDay = Omit<WorkoutDay, 'exercises'> & { exercises: DraftExercise[] };
type DraftPlan = Omit<WorkoutPlanData, 'workouts'> & { workouts: DraftDay[] };

function toDraft(plan: WorkoutPlanData | null): DraftPlan | null {
  if (!plan) return null;
  return {
    ...plan,
    workouts: plan.workouts.map((w) => ({
      ...w,
      exercises: w.exercises.map((ex) => ({ ...ex, _origName: ex.name, _origEquipment: ex.equipment })),
    })),
  };
}

function fromDraft(draft: DraftPlan, catalog: CatalogExercise[]): WorkoutPlanData {
  return {
    ...draft,
    workouts: draft.workouts.map((w) => ({
      ...w,
      exercises: w.exercises.map((ex) => {
        const { _origName, _origEquipment, ...clean } = finalizeExercise(ex, ex._origName, ex._origEquipment, catalog);
        return clean;
      }),
    })),
  };
}

function ageFrom(student: ReviewItem['student']): number | null {
  if (student?.birth_date) {
    const b = new Date(student.birth_date);
    const now = new Date();
    let age = now.getFullYear() - b.getFullYear();
    const m = now.getMonth() - b.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age--;
    return age;
  }
  return student?.age ?? null;
}

function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.length ? value.map(show).join(', ') : '—';
  if (typeof value === 'boolean') return value ? 'sim' : 'não';
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length));
    return entries.length ? entries.map(([k, v]) => `${k}: ${show(v)}`).join(' · ') : '—';
  }
  return String(value);
}

const ONBOARDING_FIELDS: Array<[string, string]> = [
  ['goals', 'Objetivos'],
  ['experience_level', 'Experiência'],
  ['training_days', 'Dias'],
  ['session_duration', 'Duração'],
  ['split_preference', 'Divisão'],
  ['variation_preference', 'Variação'],
  ['exercise_types', 'Tipos de exercício'],
  ['include_cardio', 'Cardio'],
  ['has_health_conditions', 'Tem lesão/condição'],
  ['injury_areas', 'Regiões'],
  ['injury_details', 'Detalhes da lesão'],
  ['health_description', 'Descrição de saúde'],
  ['sleep_hours', 'Sono'],
  ['stress_level', 'Estresse'],
];

function PlanReviewItem({ item, catalog, catalogReady }: { item: ReviewItem; catalog: CatalogExercise[]; catalogReady: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const original = useMemo<WorkoutPlanData | null>(
    () => (isWorkoutPlanData(item.plan_data) ? item.plan_data : null),
    [item.plan_data],
  );
  const [draft, setDraft] = useState<DraftPlan | null>(() => toDraft(original));
  const [note, setNote] = useState(item.trainer_note ?? '');

  useEffect(() => setDraft(toDraft(original)), [original]);

  const finalPlan = useMemo(() => (draft ? fromDraft(draft, catalog) : null), [draft, catalog]);
  const changed = useMemo(() => JSON.stringify(finalPlan) !== JSON.stringify(original), [finalPlan, original]);
  const hasRename = useMemo(
    () => !!draft?.workouts.some((w) => w.exercises.some((ex) => wasRenamed(ex.name, ex._origName))),
    [draft],
  );
  const hasEmptyName = useMemo(
    () => !!draft?.workouts.some((w) => w.exercises.some((ex) => !ex.name.trim())),
    [draft],
  );
  // Sem o catálogo carregado, uma troca de exercício perderia equipamento e grupo.
  const blockedByCatalog = hasRename && !catalogReady;

  const isProgram = item.review_kind !== 'legacy';
  const isBlock2 = item.review_kind === 'block_2';

  const approve = useMutation({
    retry: false,
    mutationFn: async () => {
      const { error } = await supabase.rpc(isBlock2 ? 'admin_approve_block2' : 'admin_approve_plan', {
        p_plan_id: item.id,
        p_plan_data: changed && finalPlan ? (finalPlan as unknown as Json) : undefined,
        p_trainer_note: note.trim() || undefined,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(isBlock2 ? 'Semanas 5 a 8 liberadas.' : 'Plano aprovado. A aluna já pode treinar.');
      queryClient.invalidateQueries({ queryKey: REVIEW_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ['admin-program-buyers'] });
      queryClient.invalidateQueries({ queryKey: ['admin-plan-history', item.user_id] });
    },
    onError: (err) => toast.error(`Não foi possível aprovar: ${programErrorMessage(err)}`),
  });

  const renameExercise = (wi: number, ei: number, newName: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const workouts = prev.workouts.map((w, i) =>
        i !== wi
          ? w
          : {
              ...w,
              exercises: w.exercises.map((ex, j) =>
                j !== ei ? ex : applyNameChange(ex, newName, ex._origName, ex._origEquipment, catalog),
              ),
            },
      );
      return { ...prev, workouts };
    });
  };

  const updateExercise = (wi: number, ei: number, patch: Partial<WorkoutExercise>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const workouts = prev.workouts.map((w, i) =>
        i !== wi ? w : { ...w, exercises: w.exercises.map((ex, j) => (j !== ei ? ex : { ...ex, ...patch })) },
      );
      return { ...prev, workouts };
    });
  };

  const removeExercise = (wi: number, ei: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const workouts = prev.workouts.map((w, i) =>
        i !== wi ? w : { ...w, exercises: w.exercises.filter((_, j) => j !== ei).map((ex, j) => ({ ...ex, order: j + 1 })) },
      );
      return { ...prev, workouts };
    });
  };

  const age = ageFrom(item.student);
  const pending = isWaiting(item);
  const programReady = !isProgram || (item.access_open === true && item.consent_ok && item.parq_state === 'ok');

  return (
    <div className="rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between p-3 text-left"
        aria-expanded={open}
      >
        <div>
          <p className="font-medium text-foreground">
            {item.student?.name || item.email || 'Aluna sem nome'}
            {age !== null && <span className="text-muted-foreground font-normal"> · {age} anos</span>}
          </p>
          <p className="text-xs text-muted-foreground">
            {isProgram && `${isBlock2 ? 'Ajuste da semana 4' : BLOCK_LABEL[item.block ?? 1]} · `}
            {item.plan_name} · {item.weekly_frequency}x/semana · {item.session_duration} · gerado em{' '}
            {new Date(item.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {item.par_q?.any_yes && (
            <Badge variant="destructive" className="text-xs">PAR-Q com "sim"</Badge>
          )}
          <Badge variant={pending ? 'default' : 'outline'} className="text-xs">
            {pending ? 'Aguardando' : 'Aprovado'}
          </Badge>
          <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </div>
      </button>

      {open && (
        <div className="border-t border-border p-3 space-y-4">
          <div className="text-sm space-y-1">
            <p><span className="text-muted-foreground">E-mail:</span> {item.email ?? '—'}</p>
            <p>
              <span className="text-muted-foreground">Corpo:</span> {show(item.student?.gender)} ·{' '}
              {item.student?.height ? `${item.student.height} cm` : '—'} · {item.student?.weight ? `${item.student.weight} kg` : '—'}
            </p>
            <p>
              <span className="text-muted-foreground">PAR-Q:</span>{' '}
              {isProgram && `${parQStateLabel(item.parq_state)} · `}
              {item.par_q ? (item.par_q.any_yes ? 'respondeu "sim" em alguma pergunta' : 'tudo "não"') : 'não respondido'}
            </p>
            {isProgram && (
              <>
                <p>
                  <span className="text-muted-foreground">Compra:</span> {item.access_open ? 'liberada' : 'encerrada ou cancelada'} ·{' '}
                  <span className="text-muted-foreground">Termo:</span> {item.consent_ok ? 'aceito' : 'falta aceitar'}
                </p>
                {item.block_valid_until && (
                  <p><span className="text-muted-foreground">Válido até:</span> {formatDate(item.block_valid_until)}</p>
                )}
              </>
            )}
            {ONBOARDING_FIELDS.map(([key, label]) => (
              <p key={key}>
                <span className="text-muted-foreground">{label}:</span> {show(item.onboarding?.[key])}
              </p>
            ))}
          </div>

          {item.block2_requested_at && (
            <div className="rounded-lg bg-muted/40 p-3 text-sm space-y-1">
              <p className="font-medium">Pedido da semana 4 · {formatDateTime(item.block2_requested_at)}</p>
              <p className="whitespace-pre-wrap">{item.block2_notes || 'Sem observações.'}</p>
            </div>
          )}
          {isProgram && item.block !== null && <PlanLoads planId={item.id} />}
          <PlanHistory userId={item.user_id} />

          {!draft ? (
            <p className="text-sm text-destructive flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" /> Plano em formato inválido. Peça para a aluna gerar de novo.
            </p>
          ) : (
            <div className="space-y-4">
              {draft.workouts.map((w, wi) => (
                <div key={`${w.day}-${wi}`} className="space-y-2">
                  <p className="text-sm font-semibold">{w.name || w.day} <span className="text-muted-foreground font-normal">({w.day})</span></p>
                  {w.exercises.map((ex, ei) => {
                    const renamed = wasRenamed(ex.name, ex._origName);
                    const match = renamed ? findInCatalog(ex.name, catalog) : null;
                    return (
                    <div key={ei} className="grid grid-cols-12 gap-2 items-center">
                      <Input
                        className="col-span-12 sm:col-span-5 h-9 text-sm"
                        value={ex.name}
                        list={CATALOG_LIST_ID}
                        onChange={(e) => renameExercise(wi, ei, e.target.value)}
                        aria-label="Exercício"
                      />
                      <Input
                        className="col-span-3 sm:col-span-1 h-9 text-sm"
                        type="number"
                        min={1}
                        max={10}
                        value={ex.sets}
                        onChange={(e) => updateExercise(wi, ei, { sets: Math.max(1, Number(e.target.value) || 1) })}
                        aria-label="Séries"
                      />
                      <Input
                        className="col-span-4 sm:col-span-2 h-9 text-sm"
                        value={ex.reps}
                        onChange={(e) => updateExercise(wi, ei, { reps: e.target.value })}
                        aria-label="Repetições"
                      />
                      <Input
                        className="col-span-3 sm:col-span-2 h-9 text-sm"
                        value={ex.rest}
                        onChange={(e) => updateExercise(wi, ei, { rest: e.target.value })}
                        aria-label="Descanso"
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        className="col-span-2 h-9 text-xs text-muted-foreground"
                        onClick={() => removeExercise(wi, ei)}
                        disabled={w.exercises.length <= 1}
                      >
                        Tirar
                      </Button>
                      {renamed && ex.name.trim() && match && (
                        <p className="col-span-12 text-xs text-muted-foreground">
                          Do catálogo: {match.equipment || 'sem equipamento'} · {match.muscle_group}. A orientação do exercício antigo sai do plano.
                        </p>
                      )}
                      {renamed && ex.name.trim() && !match && catalogReady && (
                        <div className="col-span-12 flex flex-col sm:flex-row sm:items-center gap-2">
                          <p className="text-xs text-muted-foreground">
                            Fora do catálogo. A orientação do exercício antigo sai do plano.
                          </p>
                          <Input
                            className="h-8 text-xs sm:max-w-[220px]"
                            placeholder="Equipamento (opcional)"
                            value={ex.equipment}
                            onChange={(e) => updateExercise(wi, ei, { equipment: e.target.value })}
                            aria-label="Equipamento"
                          />
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
              ))}
              <p className="text-xs text-muted-foreground">Colunas: exercício · séries · repetições · descanso. Ao trocar o exercício, escolha na lista que aparece ao digitar.</p>
            </div>
          )}

          <Textarea
            placeholder="Recado para a aluna (opcional). Aparece no painel dela."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
          />

          {blockedByCatalog && (
            <p className="text-sm text-destructive">
              O catálogo de exercícios não carregou. Recarregue a página antes de salvar uma troca de exercício.
            </p>
          )}
          {!programReady && (
            <p className="text-sm text-destructive">Só dá para aprovar com a compra liberada, o termo aceito e a triagem em dia.</p>
          )}
          {hasEmptyName && <p className="text-sm text-destructive">Há exercício sem nome.</p>}

          <Button
            className="w-full"
            onClick={() => approve.mutate()}
            disabled={approve.isPending || !draft || blockedByCatalog || hasEmptyName || !programReady}
          >
            {approve.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {isBlock2
              ? (changed ? 'Aprovar com as mudanças e liberar as semanas 5 a 8' : 'Aprovar e liberar as semanas 5 a 8')
              : pending ? (changed ? 'Aprovar com as mudanças e liberar' : 'Aprovar e liberar') : 'Salvar mudanças'}
          </Button>
        </div>
      )}
    </div>
  );
}

export function PlanReviewCard() {
  const [showReviewed, setShowReviewed] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: [...REVIEW_QUERY_KEY, showReviewed],
    queryFn: async (): Promise<ReviewItem[]> => {
      const { data, error } = await supabase.rpc('admin_plans_for_review', { p_include_reviewed: showReviewed });
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as unknown as ReviewItem[];
    },
    refetchInterval: 60_000,
  });

  const catalogQuery = useQuery({
    queryKey: ['admin-exercise-catalog'],
    queryFn: async (): Promise<CatalogExercise[]> => {
      const { data, error } = await supabase
        .from('exercises')
        .select('name, equipment, muscle_group, joint_type')
        .order('name');
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 10 * 60_000,
  });
  const catalog = catalogQuery.data ?? [];

  const items = data ?? [];
  const pendingCount = items.filter(isWaiting).length;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-lg flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5" />
            Planos para aprovar
            {pendingCount > 0 && <Badge>{pendingCount}</Badge>}
          </CardTitle>
          <Button variant="ghost" size="sm" onClick={() => setShowReviewed((v) => !v)}>
            {showReviewed ? 'Só pendentes' : 'Ver aprovados'}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        <datalist id={CATALOG_LIST_ID}>
          {catalog.map((c) => (
            <option key={c.name} value={c.name}>
              {c.muscle_group}
              {c.equipment ? ` · ${c.equipment}` : ''}
            </option>
          ))}
        </datalist>
        {isLoading && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}
        {error && <p className="text-sm text-destructive">Erro ao carregar: {(error as Error).message}</p>}
        {!isLoading && !error && items.length === 0 && (
          <p className="text-sm text-muted-foreground">Nenhum plano esperando aprovação.</p>
        )}
        {items.map((item) => (
          <PlanReviewItem key={item.id} item={item} catalog={catalog} catalogReady={catalogQuery.isSuccess} />
        ))}
      </CardContent>
    </Card>
  );
}
