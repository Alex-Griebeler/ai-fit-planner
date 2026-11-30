import { WorkoutPlan } from '@/hooks/useWorkoutPlans';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Calendar, Clock, Dumbbell, ChevronRight, Sparkles, Play } from 'lucide-react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { useNavigate } from 'react-router-dom';
import { ProgramWeekBanner } from '@/components/ProgramWeekBanner';
import { ProgramPlanInfo } from '@/components/program/ProgramPlanInfo';
import { PlanUnderReview } from '@/components/PlanUnderReview';
import { isPlanPendingReview } from '@/lib/planReview';

interface ActivePlanCardProps {
  plan: WorkoutPlan | null;
  isLoading: boolean;
}

interface PlanDataWorkout {
  day: string;
  name: string;
  focus: string;
  muscleGroups?: string[];
  exercises: Array<{
    name: string;
    sets: number;
    reps: string;
  }>;
}

interface PlanData {
  workouts?: PlanDataWorkout[];
  progressionPlan?: unknown;
  motivationalMessage?: string;
}

export function ActivePlanCard({ plan, isLoading }: ActivePlanCardProps) {
  const navigate = useNavigate();

  if (isLoading) {
    return (
      <Card className="bg-card border-border">
        <CardContent className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="space-y-2">
              <Skeleton className="h-5 w-20" />
              <Skeleton className="h-6 w-40" />
            </div>
            <Skeleton className="h-9 w-9 rounded-md" />
          </div>
          <div className="flex gap-4">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-24" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-14 w-full rounded-lg" />
            <Skeleton className="h-14 w-full rounded-lg" />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!plan) {
    return (
      <Card className="bg-card border-border">
        <CardContent className="p-6 text-center">
          <Sparkles className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-foreground mb-2">
            Nenhum plano ativo
          </h3>
          <p className="text-muted-foreground mb-4">
            Crie seu primeiro plano de treino personalizado
          </p>
          <Button 
            variant="gradient" 
            className="press-scale"
            onClick={() => navigate('/onboarding')}
            aria-label="Criar plano de treino personalizado"
          >
            Criar Plano
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (isPlanPendingReview(plan)) {
    return <PlanUnderReview />;
  }

  const planData = plan.plan_data as PlanData & { goal?: string };
  const allWorkouts = planData?.workouts ?? [];
  
  // Identity is the day (or the index when there is no day), never the name:
  // different days can share the same name and must all be listed.
  const workoutIdentity = (workout: PlanDataWorkout, index: number) =>
    workout.day ? `day:${workout.day}` : `index:${index}`;
  const uniqueWorkouts = allWorkouts.filter((workout, index, self) =>
    index === self.findIndex((w, i) => workoutIdentity(w, i) === workoutIdentity(workout, index))
  );

  // Map goal to Portuguese label
  const goalLabels: Record<string, string> = {
    weight_loss: 'Emagrecimento',
    hypertrophy: 'Hipertrofia',
    strength: 'Força',
    endurance: 'Resistência',
    conditioning: 'Condicionamento',
    maintenance: 'Manutenção',
    general_fitness: 'Condicionamento Geral',
    muscle_gain: 'Ganho Muscular',
  };

  // Extract goal from plan_data or plan_name and build clean title
  const extractedGoal = planData?.goal;
  const goalLabel = extractedGoal ? goalLabels[extractedGoal] : null;
  
  const planTitle = goalLabel 
    ? `Plano de ${goalLabel}`
    : plan.plan_name
        .replace(/\s*\d+\s*dias?\s*/gi, ' ')
        .replace(/\s*-\s*/g, ' ')
        .replace(/\s*(intenso|leve|moderado|ULPPL|PPL|ABC|ABCD|ABCDE|Full Body|Upper|Lower)\s*/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();

  return (
    <Card className="bg-card border-border overflow-hidden">
      <CardHeader 
        className="pb-3 cursor-pointer hover:bg-muted/30 transition-colors active:scale-[0.98]"
        onClick={() => navigate('/result')}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && navigate('/result')}
        aria-label="Ver detalhes do plano"
      >
        <div className="flex items-center justify-between">
          <CardTitle className="text-xl">{planTitle}</CardTitle>
          <ChevronRight className="w-5 h-5 text-muted-foreground" />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <ProgramWeekBanner planId={plan.id} progressionPlan={planData?.progressionPlan} part={plan} />
        <ProgramPlanInfo plan={plan} />
        {plan.trainer_note && (
          <div className="rounded-lg border border-primary/20 bg-primary/5 p-3">
            <p className="text-xs font-medium text-primary mb-1">Recado do seu treinador</p>
            <p className="text-sm text-foreground whitespace-pre-line">{plan.trainer_note}</p>
          </div>
        )}
        <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <Calendar className="w-4 h-4" />
            <span>{plan.weekly_frequency}x/semana</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Clock className="w-4 h-4" />
            <span>{plan.session_duration}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Dumbbell className="w-4 h-4" />
            <span>{uniqueWorkouts.length} treinos</span>
          </div>
        </div>

        {uniqueWorkouts.length > 0 && (
          <div className="space-y-2">
            <div className="grid gap-2">
              {uniqueWorkouts.slice(0, 3).map((workout, index) => {
                // Remove parenthetical suffixes like (força), (hipertrofia), (metabólico)
                const cleanName = workout.name.replace(/\s*\([^)]*\)\s*$/, '').trim();
                const cleanFocus = workout.focus?.replace(/\s*\([^)]*\)\s*$/, '').trim();
                
                return (
                  <button 
                    key={workoutIdentity(workout, index)}
                    onClick={() => navigate(workout.day ? `/workout?day=${encodeURIComponent(workout.day)}` : '/workout', {
                      state: { startWorkout: true }
                    })}
                    className="flex items-center justify-between p-3 rounded-lg bg-muted/50 hover:bg-muted transition-colors text-left group active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    aria-label={`Iniciar treino ${cleanName}`}
                  >
                    <p className="font-medium text-foreground">{cleanName}</p>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-xs">
                        {workout.exercises?.length ?? 0} exercícios
                      </Badge>
                      <Play className="w-4 h-4 text-primary opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          Criado em {format(new Date(plan.created_at), "d 'de' MMMM", { locale: ptBR })}
        </p>
      </CardContent>
    </Card>
  );
}
