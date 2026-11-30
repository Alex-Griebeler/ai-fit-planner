import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./useAuth";
import type { Json } from "@/integrations/supabase/types";
import type { WorkoutPlanData } from "@/types/workout";

/** Validates and parses the JSONB result returned by replace_active_plan RPC */
function parseRpcPlanResult(data: Json): WorkoutPlan {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Resposta inválida ao criar plano');
  }
  const r = data as Record<string, Json | undefined>;
  if (typeof r.id !== 'string' || typeof r.plan_name !== 'string') {
    throw new Error('Resposta inválida ao criar plano: campos obrigatórios ausentes');
  }
  return {
    id: r.id as string,
    user_id: r.user_id as string,
    plan_name: r.plan_name as string,
    description: (r.description as string) ?? null,
    weekly_frequency: (r.weekly_frequency as number) ?? 3,
    session_duration: (r.session_duration as string) ?? '60min',
    periodization: (r.periodization as string) ?? null,
    plan_data: r.plan_data as Json,
    is_active: (r.is_active as boolean) ?? true,
    created_at: r.created_at as string,
    expires_at: (r.expires_at as string) ?? null,
    review_status: (r.review_status as WorkoutPlan['review_status']) ?? null,
    reviewed_at: (r.reviewed_at as string) ?? null,
    trainer_note: (r.trainer_note as string) ?? null,
  };
}

export interface WorkoutPlan {
  id: string;
  user_id: string;
  plan_name: string;
  description: string | null;
  weekly_frequency: number;
  session_duration: string;
  periodization: string | null;
  plan_data: Json;
  is_active: boolean;
  created_at: string;
  expires_at: string | null;
  /** 'pending_review' até o treinador aprovar; a aluna não vê o treino antes disso. */
  review_status?: 'pending_review' | 'approved' | null;
  reviewed_at?: string | null;
  trainer_note?: string | null;
  /** Só no treino vendido: compra, parte em uso, validade e quem aprovou. */
  access_id?: string | null;
  block?: 1 | 2 | null;
  block_started_at?: string | null;
  block_valid_until?: string | null;
  approved_by_name?: string | null;
  approved_by_cref?: string | null;
}

export interface CreateWorkoutPlanInput {
  plan_name: string;
  description?: string;
  weekly_frequency: number;
  session_duration: string;
  periodization?: string;
  plan_data: Json;
  expires_at?: string;
}

export function useWorkoutPlans() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  // Buscar todos os planos do usuário
  const allPlansQuery = useQuery({
    queryKey: ["workout-plans", user?.id],
    queryFn: async () => {
      if (!user?.id) return [];

      const { data, error } = await supabase
        .from("workout_plans")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      if (error) throw error;
      return data as WorkoutPlan[];
    },
    enabled: !!user?.id,
    staleTime: 1000 * 30, // 30 segundos para melhor sincronização
    refetchOnWindowFocus: true,
    refetchOnMount: true,
  });

  // Buscar plano ativo
  const activePlanQuery = useQuery({
    queryKey: ["workout-plans", user?.id, "active"],
    queryFn: async () => {
      if (!user?.id) return null;

      const { data, error } = await supabase
        .from("workout_plans")
        .select("*")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      return data as WorkoutPlan | null;
    },
    enabled: !!user?.id,
    staleTime: 1000 * 30, // 30 segundos para melhor sincronização
    refetchOnWindowFocus: true,
    refetchOnMount: true,
  });

  // Criar novo plano (operação atômica via RPC — desativa anteriores + cria novo em uma transação)
  const createMutation = useMutation({
    mutationFn: async (input: CreateWorkoutPlanInput): Promise<WorkoutPlan> => {
      if (!user?.id) throw new Error("Usuário não autenticado");

      const { data, error } = await supabase.rpc("replace_active_plan", {
        p_plan_name: input.plan_name,
        p_description: input.description ?? null,
        p_weekly_frequency: input.weekly_frequency,
        p_session_duration: input.session_duration,
        p_periodization: input.periodization ?? null,
        p_plan_data: input.plan_data as unknown as Json,
        p_expires_at: input.expires_at ?? null,
      });

      if (error) throw new Error(`Erro ao criar plano: ${error.message}`);

      return parseRpcPlanResult(data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workout-plans", user?.id] });
    },
  });

  // Desativar plano
  const deactivateMutation = useMutation({
    mutationFn: async (planId: string) => {
      if (!user?.id) throw new Error("Usuário não autenticado");

      const { error } = await supabase
        .from("workout_plans")
        .update({ is_active: false })
        .eq("id", planId)
        .eq("user_id", user.id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workout-plans", user?.id] });
    },
  });

  // Deletar plano (bloqueia exclusão de plano ativo para evitar perda acidental)
  const deleteMutation = useMutation({
    mutationFn: async (planId: string) => {
      if (!user?.id) throw new Error("Usuário não autenticado");

      // Verifica se o plano é ativo antes de deletar
      const { data: plan, error: fetchError } = await supabase
        .from("workout_plans")
        .select("is_active")
        .eq("id", planId)
        .eq("user_id", user.id)
        .single();

      if (fetchError) throw new Error(`Erro ao verificar plano: ${fetchError.message}`);

      if (plan?.is_active) {
        throw new Error("Não é possível excluir o plano ativo. Desative-o primeiro ou crie um novo plano.");
      }

      const { error } = await supabase
        .from("workout_plans")
        .delete()
        .eq("id", planId)
        .eq("user_id", user.id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workout-plans", user?.id] });
    },
  });

  // Função para forçar refetch dos planos
  const refetchPlans = async () => {
    await queryClient.invalidateQueries({ queryKey: ["workout-plans", user?.id] });
  };

  return {
    plans: allPlansQuery.data ?? [],
    activePlan: activePlanQuery.data,
    isLoading: allPlansQuery.isLoading || activePlanQuery.isLoading,
    error: allPlansQuery.error || activePlanQuery.error,
    createPlan: createMutation.mutateAsync,
    isCreating: createMutation.isPending,
    deactivatePlan: deactivateMutation.mutateAsync,
    deletePlan: deleteMutation.mutateAsync,
    refetchPlans,
  };
}
