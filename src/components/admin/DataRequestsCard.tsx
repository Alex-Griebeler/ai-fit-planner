import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserX } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { formatDate, programErrorMessage } from '@/lib/program';

interface DataRequest {
  user_id: string;
  email: string;
  requested_at: string;
}

const REQUESTS_KEY = ['admin-data-requests'];

function RequestRow({ request }: { request: DataRequest }) {
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState('');

  const remove = useMutation({
    retry: false,
    mutationFn: async () => {
      // a função apaga os dados do app e depois a conta de login (API de administração do Supabase)
      const { error } = await supabase.functions.invoke('admin-delete-student', {
        body: { user_id: request.user_id, email: typed.trim() },
      });
      if (error) {
        const context = (error as { context?: Response }).context;
        const body = context ? await context.json().catch((): null => null) : null;
        throw new Error(body?.error ?? error.message);
      }
    },
    onSuccess: () => {
      toast.success('Conta excluída.');
      queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(programErrorMessage(error)),
  });

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
      <div className="min-w-0 text-sm">
        <p className="font-medium truncate">{request.email}</p>
        <p className="text-muted-foreground">Pedido em {formatDate(request.requested_at)}</p>
      </div>
      <AlertDialog onOpenChange={() => setTyped('')}>
        <AlertDialogTrigger asChild>
          <Button size="sm" variant="destructive" disabled={remove.isPending}>Excluir</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir a conta de {request.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              Não dá para desfazer. O registro do atendimento e a compra ficam guardados pelo prazo da política. Digite o e-mail
              da conta para confirmar.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Input value={typed} onChange={(event) => setTyped(event.target.value)} aria-label="E-mail da conta" autoComplete="off" />
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              disabled={typed.trim().toLowerCase() !== request.email.trim().toLowerCase()}
              onClick={() => remove.mutate()}
            >
              Excluir conta
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Só aparece quando há pedido de exclusão ou quando a lista não carrega. */
export function DataRequestsCard() {
  const { data: requests = [], error } = useQuery({
    queryKey: REQUESTS_KEY,
    queryFn: async (): Promise<DataRequest[]> => {
      const { data, error } = await supabase.rpc('admin_data_requests');
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as unknown as DataRequest[];
    },
  });

  if (!error && requests.length === 0) return null;
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg flex items-center gap-2"><UserX className="w-5 h-5" /> Pedidos de exclusão</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {error && <p className="text-sm text-destructive">Erro ao carregar: {programErrorMessage(error)}</p>}
        {requests.map((request) => <RequestRow key={request.user_id} request={request} />)}
      </CardContent>
    </Card>
  );
}
