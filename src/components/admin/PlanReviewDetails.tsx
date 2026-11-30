import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { formatDate, formatDateTime, groupLoads, programErrorMessage, type LoadEntry } from '@/lib/program';

/** Todas as cargas registradas no treino vendido, da mais antiga para a mais nova. */
export function PlanLoads({ planId }: { planId: string }) {
  const { data = [], isLoading, error } = useQuery({
    queryKey: ['admin-plan-loads', planId],
    queryFn: async (): Promise<LoadEntry[]> => {
      const { data, error } = await supabase.rpc('admin_plan_loads', { p_plan_id: planId });
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as unknown as LoadEntry[];
    },
  });

  return (
    <div className="space-y-2 text-sm">
      <p className="font-medium">Cargas registradas</p>
      {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
      {error && <p className="text-destructive">{programErrorMessage(error)}</p>}
      {!isLoading && !error && data.length === 0 && <p className="text-muted-foreground">Nenhuma carga registrada.</p>}
      {groupLoads(data).map((group) => (
        <p key={`${group.day}|${group.exercise}`}>
          <span className="text-muted-foreground">{group.day} · {group.exercise}:</span>{' '}
          {group.entries.map((entry) => `${entry.load_value} (${entry.load_date.slice(8, 10)}/${entry.load_date.slice(5, 7)})`).join(' → ')}
        </p>
      ))}
    </div>
  );
}

interface Approval {
  id: string;
  plan_id: string;
  kind: string;
  approver_name: string | null;
  approver_cref: string | null;
  approved_at: string;
  valid_until: string | null;
}

const KIND_LABEL: Record<string, string> = {
  legacy: 'Treino aprovado',
  block_1: 'Semanas 1 a 4 aprovadas',
  block_2: 'Semanas 5 a 8 aprovadas',
  edit_block_1: 'Mudança nas semanas 1 a 4',
  edit_block_2: 'Mudança nas semanas 5 a 8',
};

/** Cada aprovação guardada, sem edição. */
export function PlanHistory({ userId }: { userId: string }) {
  const { data = [], isLoading, error } = useQuery({
    queryKey: ['admin-plan-history', userId],
    queryFn: async (): Promise<Approval[]> => {
      const { data, error } = await supabase.rpc('admin_plan_history', { p_user_id: userId });
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as unknown as Approval[];
    },
  });

  return (
    <div className="space-y-1 text-sm">
      <p className="font-medium">Histórico de aprovações</p>
      {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
      {error && <p className="text-destructive">{programErrorMessage(error)}</p>}
      {!isLoading && !error && data.length === 0 && <p className="text-muted-foreground">Nenhuma aprovação.</p>}
      {data.map((approval) => (
        <p key={approval.id} className="text-muted-foreground">
          {formatDateTime(approval.approved_at)} · {KIND_LABEL[approval.kind] ?? approval.kind}
          {approval.approver_name && ` · ${approval.approver_name}, CREF ${approval.approver_cref}`}
          {approval.valid_until && ` · até ${formatDate(approval.valid_until)}`}
        </p>
      ))}
    </div>
  );
}
