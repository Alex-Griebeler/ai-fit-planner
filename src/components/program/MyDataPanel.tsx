import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useAvatarUpload } from '@/hooks/useAvatarUpload';
import { programStatusKey, useProgramStatus } from '@/hooks/useProgramStatus';
import { formatDate, programErrorMessage } from '@/lib/program';

/** Baixar cópia, pedir exclusão e retirar a autorização dos dados de saúde. */
export function MyDataPanel() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { status, usesProgram } = useProgramStatus();
  const { removeAvatar } = useAvatarUpload();
  const [requestedAt, setRequestedAt] = useState<string | null>(null);
  const deletionAt = requestedAt ?? status?.deletion_requested_at ?? null;
  const canWithdraw = usesProgram && (status?.code === null || status?.code?.startsWith('TRIAGEM_') === true);
  const onError = (error: unknown) => toast.error(programErrorMessage(error));

  const download = useMutation({
    retry: false,
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('my_data_export');
      if (error) throw error;
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'meus-dados.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    onError,
  });

  const requestDeletion = useMutation({
    retry: false,
    mutationFn: async () => {
      // A foto só pode ser apagada pela própria conta: sem isso, o pedido não segue.
      if (!(await removeAvatar())) throw new Error('A foto não foi apagada, e o pedido não foi enviado. Tente de novo.');
      const { data, error } = await supabase.rpc('request_data_deletion');
      if (error) throw error;
      setRequestedAt((data as { requested_at?: string } | null)?.requested_at ?? new Date().toISOString());
      await queryClient.invalidateQueries({ queryKey: programStatusKey(user?.id) });
    },
    onSuccess: () => toast.success('Pedido de exclusão enviado.'),
    onError,
  });

  const withdraw = useMutation({
    retry: false,
    mutationFn: async () => {
      const { error } = await supabase.rpc('withdraw_service_consent');
      if (error) throw error;
      await queryClient.refetchQueries({ queryKey: programStatusKey(user?.id) });
    },
    onSuccess: () => toast.success('Autorização retirada.'),
    onError,
  });

  return (
    <Card>
      <CardContent className="p-4 space-y-6">
        <div className="space-y-2">
          <h2 className="font-semibold">Baixar uma cópia</h2>
          <Button variant="outline" className="w-full" onClick={() => download.mutate()} disabled={download.isPending}>
            {download.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}
            Baixar meus dados
          </Button>
        </div>

        {canWithdraw && (
          <div className="space-y-2">
            <h2 className="font-semibold">Autorização dos dados de saúde</h2>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" className="w-full" disabled={withdraw.isPending}>Retirar autorização</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Retirar a autorização?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Sem ela, não dá para montar nem ajustar o treino, e o app fica fechado até você aceitar de novo.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Voltar</AlertDialogCancel>
                  <AlertDialogAction onClick={() => withdraw.mutate()}>Retirar</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        )}

        <div className="space-y-2">
          <h2 className="font-semibold">Excluir conta</h2>
          {deletionAt ? (
            <p className="text-sm text-muted-foreground">
              Pedido enviado em {formatDate(deletionAt)}. A resposta sai em até 15 dias.
            </p>
          ) : (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" className="w-full text-destructive" disabled={requestDeletion.isPending}>
                  Pedir exclusão
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Pedir a exclusão da conta?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Sua foto é apagada agora. A conta, os treinos e as cargas são apagados quando o pedido for atendido, em até
                    15 dias. O registro do atendimento e os dados da compra seguem os prazos da política de privacidade.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Voltar</AlertDialogCancel>
                  <AlertDialogAction onClick={() => requestDeletion.mutate()}>Pedir exclusão</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
