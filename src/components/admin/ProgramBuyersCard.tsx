import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Info, Loader2, ShoppingBag } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { formatDate, formatDateTime, parQStateLabel, programErrorMessage } from '@/lib/program';
import { PAR_Q_QUESTIONS } from '@/types/parQ';

interface Buyer {
  access_id: string;
  email: string;
  order_ref: string;
  created_at: string;
  delivered_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  access_state: 'released' | 'active' | 'expired' | 'revoked';
  user_id: string | null;
  name: string | null;
  email_confirmed: boolean | null;
  consent_ok: boolean;
  parq_state: string | null;
  parq_id: string | null;
  parq_answers: Record<string, boolean> | null;
  clearance: { decision: 'cleared' | 'denied'; note: string | null; decided_at: string } | null;
  plan: { id: string; status: string; block: number | null; valid_until: string | null } | null;
}

const ACCESS_LABEL: Record<Buyer['access_state'], string> = {
  released: 'Liberada, sem entrega',
  active: 'Em andamento',
  expired: 'Encerrada',
  revoked: 'Cancelada',
};

const BUYERS_KEY = ['admin-program-buyers'];

function BuyerRow({ buyer }: { buyer: Buyer }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const isOpen = buyer.access_state === 'released' || buyer.access_state === 'active';
  const yesAnswers = PAR_Q_QUESTIONS.filter((question) => buyer.parq_answers?.[question.id]);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: BUYERS_KEY });
    queryClient.invalidateQueries({ queryKey: ['admin-plans-for-review'] });
  };
  const onError = (error: unknown) => toast.error(programErrorMessage(error));

  const decide = useMutation({
    retry: false,
    mutationFn: async (decision: 'cleared' | 'denied') => {
      const { error } = await supabase.rpc('admin_decide_clearance', {
        p_par_q_id: buyer.parq_id!, p_decision: decision, p_note: note.trim(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Decisão registrada.');
      setNote('');
      refresh();
    },
    onError,
  });

  const revoke = useMutation({
    retry: false,
    mutationFn: async () => {
      const { error } = await supabase.rpc('admin_revoke_access', { p_access_id: buyer.access_id, p_reason: reason.trim() });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Acesso cancelado. O reembolso é feito na Kiwify.');
      refresh();
    },
    onError,
  });

  const account = !buyer.user_id ? 'não existe mais' : buyer.email_confirmed ? 'criada' : 'e-mail não confirmado';

  return (
    <div className="rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 p-3 text-left"
      >
        <div className="min-w-0 flex-1 sm:flex sm:items-center sm:justify-between sm:gap-2">
          <div className="min-w-0">
            <p className="font-medium truncate">{buyer.name || buyer.email}</p>
            {buyer.name && <p className="text-xs text-muted-foreground truncate">{buyer.email}</p>}
          </div>
          <div className="flex items-center gap-2 mt-1 sm:mt-0 shrink-0">
            {isOpen && buyer.parq_state === 'blocked' && <Badge variant="destructive">Triagem</Badge>}
            <Badge variant="outline">{ACCESS_LABEL[buyer.access_state]}</Badge>
          </div>
        </div>
        <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="border-t border-border p-3 space-y-4 text-sm">
          <div className="space-y-1">
            <p><span className="text-muted-foreground">Liberada em:</span> {formatDateTime(buyer.created_at)}</p>
            <p><span className="text-muted-foreground">Pedido:</span> {buyer.order_ref}</p>
            <p><span className="text-muted-foreground">Conta:</span> {account}</p>
            {buyer.user_id && (
              <>
                <p><span className="text-muted-foreground">Termo:</span> {buyer.consent_ok ? 'aceito' : 'falta aceitar'}</p>
                <p><span className="text-muted-foreground">Triagem:</span> {parQStateLabel(buyer.parq_state)}</p>
              </>
            )}
            {buyer.delivered_at && (
              <p>
                <span className="text-muted-foreground">Entrega:</span> {formatDate(buyer.delivered_at)} · acesso até{' '}
                {formatDate(buyer.expires_at)}
              </p>
            )}
            {buyer.revoked_at && <p><span className="text-muted-foreground">Cancelada em:</span> {formatDate(buyer.revoked_at)}</p>}
          </div>

          {yesAnswers.length > 0 && (
            <div className="space-y-2">
              <p className="font-medium">Respondeu "sim" em:</p>
              <ul className="list-disc pl-5 space-y-1 text-muted-foreground">
                {yesAnswers.map((question) => <li key={question.id}>{question.text}</li>)}
              </ul>
              {buyer.clearance && (
                <p>
                  {buyer.clearance.decision === 'cleared' ? 'Liberada' : 'Não liberada'} em{' '}
                  {formatDateTime(buyer.clearance.decided_at)}
                  {buyer.clearance.note ? ` · ${buyer.clearance.note}` : ''}
                </p>
              )}
            </div>
          )}

          {isOpen && buyer.parq_id && yesAnswers.length > 0 && (
            <div className="space-y-2">
              <Textarea
                rows={2}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="O que você analisou (médico, data do documento)"
                aria-label="O que você analisou"
              />
              <div className="grid grid-cols-2 gap-2">
                <Button size="sm" disabled={!note.trim() || decide.isPending} onClick={() => decide.mutate('cleared')}>
                  Liberar treino
                </Button>
                <Button size="sm" variant="outline" disabled={!note.trim() || decide.isPending} onClick={() => decide.mutate('denied')}>
                  Não liberar
                </Button>
              </div>
            </div>
          )}

          {isOpen && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button size="sm" variant="outline" className="w-full text-destructive" disabled={revoke.isPending}>
                  Cancelar acesso (reembolso)
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Cancelar o acesso de {buyer.email}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    O treino deixa de abrir para ela e não dá para desfazer. O dinheiro é devolvido na Kiwify.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <Input
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Motivo"
                  aria-label="Motivo do cancelamento"
                />
                <AlertDialogFooter>
                  <AlertDialogCancel>Voltar</AlertDialogCancel>
                  <AlertDialogAction disabled={!reason.trim()} onClick={() => revoke.mutate()}>Cancelar acesso</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      )}
    </div>
  );
}

/** Liberar compra, decidir liberação médica e cancelar acesso em caso de reembolso. */
export function ProgramBuyersCard() {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [checking, setChecking] = useState(false);

  const { data: buyers = [], isLoading, error } = useQuery({
    queryKey: BUYERS_KEY,
    refetchInterval: 60_000,
    queryFn: async (): Promise<Buyer[]> => {
      const { data, error } = await supabase.rpc('admin_program_buyers');
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as unknown as Buyer[];
    },
  });

  const release = useMutation({
    retry: false,
    mutationFn: async () => {
      // a função cria a conta, se ainda não existir, e liga a compra a ela
      const { error } = await supabase.functions.invoke('admin-release-student', {
        body: { email: email.trim(), order_ref: orderRef.trim() },
      });
      if (error) {
        const context = (error as { context?: unknown }).context;
        const body = context instanceof Response ? await context.json().catch((): null => null) : null;
        throw new Error(body?.error ?? 'Não foi possível confirmar a liberação. Tente de novo com o mesmo e-mail e o mesmo pedido.');
      }
    },
    onSuccess: () => {
      toast.success('Compra liberada. Agora envie a mensagem de primeiro acesso.');
      setEmail('');
      setOrderRef('');
      queryClient.invalidateQueries({ queryKey: BUYERS_KEY });
    },
    onError: (err) => toast.error(programErrorMessage(err)),
  });

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg flex items-center gap-2">
          <ShoppingBag className="w-5 h-5" />
          Compradoras
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="p-1 rounded-full text-muted-foreground hover:text-foreground" aria-label="Como funciona a liberação">
                <Info className="w-4 h-4" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="text-sm font-normal">
              Copie da Kiwify o e-mail e o número do pedido. A conta é criada na liberação, e a compradora cria a senha em
              "Primeiro acesso". Se o e-mail estiver errado, cancele o acesso e libere de novo com o mesmo pedido. Os 60 dias
              só começam a contar quando você aprova o treino.
            </PopoverContent>
          </Popover>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="grid gap-2 sm:grid-cols-[1fr_12rem_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            setChecking(true);
          }}
        >
          <Input
            type="email" required value={email} onChange={(event) => setEmail(event.target.value)}
            placeholder="E-mail da compra" aria-label="E-mail da compra"
          />
          <Input
            required value={orderRef} onChange={(event) => setOrderRef(event.target.value)}
            placeholder="Número do pedido" aria-label="Número do pedido"
          />
          <Button type="submit" disabled={!email.trim() || !orderRef.trim() || release.isPending}>
            {release.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Liberar compradora
          </Button>
        </form>
        <AlertDialog open={checking} onOpenChange={setChecking}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>O e-mail e o pedido estão iguais aos da Kiwify?</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-1 break-all">
                  <p>E-mail: <strong className="text-foreground">{email.trim()}</strong></p>
                  <p>Pedido: <strong className="text-foreground">{orderRef.trim()}</strong></p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Voltar</AlertDialogCancel>
              <AlertDialogAction disabled={release.isPending} onClick={() => release.mutate()}>Liberar</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {isLoading && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}
        {error && <p className="text-sm text-destructive">Erro ao carregar: {programErrorMessage(error)}</p>}
        {!isLoading && !error && buyers.length === 0 && (
          <p className="text-sm text-muted-foreground">Nenhuma compra liberada.</p>
        )}
        {buyers.map((buyer) => <BuyerRow key={buyer.access_id} buyer={buyer} />)}
      </CardContent>
    </Card>
  );
}
