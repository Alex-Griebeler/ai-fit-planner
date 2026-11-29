import { ClipboardCheck } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';

interface PlanUnderReviewProps {
  /** "card" fica dentro do painel; "page" ocupa a tela inteira. */
  variant?: 'card' | 'page';
  showBackButton?: boolean;
}

export function PlanUnderReview({ variant = 'card', showBackButton = false }: PlanUnderReviewProps) {
  const navigate = useNavigate();

  const content = (
    <Card className="bg-card border-border">
      <CardContent className="p-6 text-center">
        <ClipboardCheck className="w-12 h-12 text-primary mx-auto mb-4" />
        <h3 className="text-lg font-semibold text-foreground mb-2">
          Seu treinador está revisando o seu plano
        </h3>
        <p className="text-muted-foreground mb-2">
          Ele confere cada exercício com as suas respostas antes de você começar.
        </p>
        <p className="text-sm text-muted-foreground">
          Assim que ele aprovar, os treinos aparecem aqui.
        </p>
        {showBackButton && (
          <Button variant="outline" className="mt-6 w-full" onClick={() => navigate('/dashboard')}>
            Voltar ao início
          </Button>
        )}
      </CardContent>
    </Card>
  );

  if (variant === 'page') {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-6">
        <div className="w-full max-w-md">{content}</div>
      </div>
    );
  }
  return content;
}
