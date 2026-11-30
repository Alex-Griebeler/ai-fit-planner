import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Info, Loader2, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { programStatusKey, useProgramStatus } from '@/hooks/useProgramStatus';
import type { WorkoutPlan } from '@/hooks/useWorkoutPlans';
import { formatDate, formatDateTime, programErrorMessage } from '@/lib/program';

/** Quem aprovou, quando, validade e o ajuste da semana 4. Só aparece no treino vendido. */
export function ProgramPlanInfo({ plan }: { plan: WorkoutPlan }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { status } = useProgramStatus();
  const [notes, setNotes] = useState('');

  const request = useMutation({
    retry: false,
    mutationFn: async () => {
      const { error } = await supabase.rpc('request_block2_review', { p_plan_id: plan.id, p_notes: notes.trim() });
      if (error) throw error;
      await queryClient.refetchQueries({ queryKey: programStatusKey(user?.id) });
    },
    onSuccess: () => toast.success('Pedido enviado. O ajuste sai em até 48 horas.'),
    onError: (error) => toast.error(programErrorMessage(error)),
  });

  if (!plan.access_id || !plan.block) return null;
  const expired = !!plan.block_valid_until && new Date(plan.block_valid_until) <= new Date();
  const mine = status?.plan_id === plan.id ? status : null;

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
        <p className="font-medium text-foreground">Aprovado por {plan.approved_by_name}</p>
        <p className="text-muted-foreground">CREF {plan.approved_by_cref} · {formatDateTime(plan.reviewed_at)}</p>
        <p className="text-muted-foreground">
          Atendimento a distância · {plan.block === 1 ? 'Semanas 1 a 4' : 'Semanas 5 a 8'}
        </p>
        <p className={expired ? 'text-destructive' : 'text-muted-foreground'}>
          {expired ? 'Venceu em' : 'Válido até'} {formatDate(plan.block_valid_until)}
        </p>
      </div>

      {plan.block === 1 && (
        <div className="rounded-lg border border-border p-3 space-y-3 text-sm">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-muted-foreground" />
            <p className="font-medium flex-1">Semanas 5 a 8</p>
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" className="p-1 rounded-full text-muted-foreground hover:text-foreground" aria-label="Como abrem as semanas 5 a 8">
                  <Info className="w-4 h-4" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="text-sm">
                A partir de 26 dias da entrega, no fim da semana 4, você pede o ajuste aqui. As cargas já ficam registradas. O treinador ajusta e
                libera em até 48 horas. Cada parte vale por até 30 dias.
              </PopoverContent>
            </Popover>
          </div>

          {mine?.block2_requested_at ? (
            <p className="text-muted-foreground">
              Ajuste pedido em {formatDateTime(mine.block2_requested_at)}. A resposta sai em até 48 horas.
            </p>
          ) : mine?.can_request_block2 ? (
            <>
              <Textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength={2000}
                rows={4}
                aria-label="Repetições e o que você sentiu"
                placeholder="Quantas repetições você fez em cada exercício? Sentiu alguma coisa?"
              />
              <Button className="w-full" onClick={() => request.mutate()} disabled={!notes.trim() || request.isPending}>
                {request.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Pedir o ajuste da semana 4
              </Button>
            </>
          ) : (
            <p className="text-muted-foreground">Liberadas depois do ajuste da semana 4.</p>
          )}
        </div>
      )}
    </div>
  );
}
