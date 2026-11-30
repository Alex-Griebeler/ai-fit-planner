import { ProgramWeekBanner } from '@/components/ProgramWeekBanner';
import { useProgramWeek } from '@/hooks/useProgramWeek';
import { getWeekReserve } from '@/lib/programWeek';
import { sessionBlockedMessage } from '@/lib/program';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, Check, X, ChevronUp, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useWorkoutPlans } from '@/hooks/useWorkoutPlans';
import { useExerciseLoads } from '@/hooks/useExerciseLoads';
import { useWorkoutSessions } from '@/hooks/useWorkoutSessions';
import { RestTimer } from '@/components/workout/RestTimer';
import { ExerciseCard } from '@/components/workout/ExerciseCard';
import { WorkoutProgress } from '@/components/workout/WorkoutProgress';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { LoadingScreen, EmptyState } from '@/components/shared';
import type { WorkoutDay, WorkoutPlanData, WorkoutExercise } from '@/types/workout';
import { isWorkoutPlanData } from '@/types/workout';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { isPlanPendingReview } from '@/lib/planReview';
import { PlanUnderReview } from '@/components/PlanUnderReview';

export default function WorkoutExecution() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const dayParam = searchParams.get('day');
  
  // Entry signals: startWorkout state is a strong signal, but we also consider
  // the presence of a valid dayParam + activePlan as sufficient context for a legitimate entry.
  const hasStartSignal = location.state?.startWorkout === true;
  const sessionInitializedRef = useRef(false);
  const lastSessionKeyRef = useRef<string | null>(null);
  const loadSaveTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pendingLoadsRef = useRef<Record<string, { day: string; value: string }>>({});
  const lastSaveErrorToastRef = useRef(0);

  const { activePlan, isLoading } = useWorkoutPlans();
  const { loads, saveLoad } = useExerciseLoads(activePlan?.id || null);
  const { 
    currentSession,
    isCurrentSessionLoading,
    startSession, 
    updateSession, 
    completeSession, 
    abandonSession 
  } = useWorkoutSessions();

  // State
  const [activeExerciseIndex, setActiveExerciseIndex] = useState(0);
  const [completedSets, setCompletedSets] = useState<Record<number, number>>({});
  const [showTimer, setShowTimer] = useState(false);
  const [currentRestTime, setCurrentRestTime] = useState(60);
  const [showExitDialog, setShowExitDialog] = useState(false);
  const [localLoads, setLocalLoads] = useState<Record<string, string>>({});
  const [workoutStartTime] = useState(new Date());
  const [isInitializingSession, setIsInitializingSession] = useState(false);

  // Get workout data
  const workout: WorkoutDay | null = useMemo(() => {
    if (!activePlan?.plan_data || isPlanPendingReview(activePlan)) return null;
    const planData = activePlan.plan_data as unknown;
    if (!isWorkoutPlanData(planData)) return null;
    
    // Sem parâmetro: primeiro treino. Com parâmetro que não existe no plano: não encontrado.
    if (!dayParam) return planData.workouts[0] ?? null;
    if (dayParam === 'undefined') return planData.workouts[0] ?? null; // plano antigo sem dia
    return planData.workouts.find((w: WorkoutDay) => w.day === dayParam) ?? null;
  }, [activePlan, dayParam]);

  const planProgression = (activePlan?.plan_data as { progressionPlan?: unknown } | null)?.progressionPlan;
  const programWeek = useProgramWeek(activePlan?.id, planProgression, activePlan);

  const sessionKey = useMemo(() => {
    if (!activePlan?.id || !workout?.day) return null;
    return `${activePlan.id}:${workout.day}`;
  }, [activePlan?.id, workout?.day]);

  // Reset the "already initialized" guard whenever user targets a different workout.
  useEffect(() => {
    if (sessionKey !== lastSessionKeyRef.current) {
      sessionInitializedRef.current = false;
      lastSessionKeyRef.current = sessionKey;
      setActiveExerciseIndex(0);
      setCompletedSets({});
      setLocalLoads({});
    }
  }, [sessionKey]);

  const isCurrentSessionForWorkout = useMemo(() => {
    if (!currentSession || !activePlan?.id || !workout?.day) return false;
    return currentSession.workout_plan_id === activePlan.id && currentSession.workout_day === workout.day;
  }, [currentSession, activePlan?.id, workout?.day]);

  const executionSession = isCurrentSessionForWorkout ? currentSession : null;

  // Initialize local loads from saved loads
  useEffect(() => {
    if (loads && workout) {
      const loadMap: Record<string, string> = {};
      workout.exercises.forEach((ex: WorkoutExercise) => {
        const key = `${workout.day}|${ex.name}`;
        if (loads[key]) {
          loadMap[ex.name] = loads[key];
        }
      });
      setLocalLoads(loadMap);
    }
  }, [loads, workout]);

  // Determine if we should start a new session:
  // 1. If there's already a matching currentSession → resume it (no new session needed)
  // 2. If startWorkout state is present → explicit intent from navigation
  // 3. If no state but dayParam is present + no matching session → legitimate entry
  //    (covers refresh, deep link, re-entry scenarios)
  // The 30s lock guard in useWorkoutSessions prevents actual duplicates at DB level.
  const shouldStartSession = useMemo(() => {
    if (!workout || !activePlan || isCurrentSessionLoading || isCurrentSessionForWorkout || sessionInitializedRef.current) return false;
    // Strong signal: explicit navigation intent
    if (hasStartSignal) return true;
    // Fallback: dayParam present means user targeted a specific workout day
    if (dayParam) return true;
    return false;
  }, [workout, activePlan, isCurrentSessionLoading, isCurrentSessionForWorkout, hasStartSignal, dayParam]);

  useEffect(() => {
    if (!shouldStartSession) return;

    let isCancelled = false;
    sessionInitializedRef.current = true;
    setIsInitializingSession(true);

    const totalSets = workout!.exercises.reduce((sum: number, ex: WorkoutExercise) => sum + ex.sets, 0);

    startSession({
      workoutPlanId: activePlan!.id,
      workoutDay: workout!.day,
      workoutName: workout!.name,
      totalSets,
    })
      .catch((error) => {
        if (isCancelled) return;
        const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error);
        const blocked = sessionBlockedMessage(message);
        console.error('[WorkoutExecution] Error starting session:', error);
        if (blocked) {
          toast.error(blocked, { duration: 6000 });
        } else if (message.includes('recently completed')) {
          toast.info('Sessão finalizada recentemente. Aguarde alguns segundos antes de iniciar outra.');
        } else {
          toast.error('Erro ao iniciar sessão de treino. Voltando ao dashboard.');
        }
        navigate('/dashboard', { replace: true });
      })
      .finally(() => {
        if (!isCancelled) {
          setIsInitializingSession(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [shouldStartSession, workout, activePlan, startSession, navigate]);

  // Hydrate local progress from an existing in-progress session for this workout.
  useEffect(() => {
    if (!executionSession || !workout) return;

    const rawExercisesData = executionSession.exercises_data;
    if (!Array.isArray(rawExercisesData)) return;

    const hydratedCompletedSets: Record<number, number> = {};
    const hydratedLoads: Record<string, string> = {};

    workout.exercises.forEach((exercise, index) => {
      const rawItem = rawExercisesData[index] as Record<string, unknown> | undefined;
      if (!rawItem || typeof rawItem !== 'object') return;

      const rawCompleted = rawItem.completedSets;
      if (typeof rawCompleted === 'number' && Number.isFinite(rawCompleted)) {
        hydratedCompletedSets[index] = Math.max(0, Math.min(exercise.sets, Math.floor(rawCompleted)));
      }

      const rawLoad = rawItem.load;
      if (typeof rawLoad === 'string' && rawLoad.trim().length > 0) {
        hydratedLoads[exercise.name] = rawLoad;
      }
    });

    if (Object.keys(hydratedCompletedSets).length > 0) {
      setCompletedSets(hydratedCompletedSets);
    }

    if (Object.keys(hydratedLoads).length > 0) {
      setLocalLoads((prev) => ({ ...prev, ...hydratedLoads }));
    }
  }, [executionSession, workout]);

  // Keep latest saveLoad reachable from the unmount cleanup
  const saveLoadRef = useRef(saveLoad);
  saveLoadRef.current = saveLoad;

  // Save right away every load still waiting for the debounce
  const flushPendingLoads = useCallback(async () => {
    Object.values(loadSaveTimersRef.current).forEach(clearTimeout);
    loadSaveTimersRef.current = {};
    const pending = pendingLoadsRef.current;
    pendingLoadsRef.current = {};
    await Promise.all(
      Object.entries(pending).map(([exerciseName, { day, value }]) =>
        saveLoadRef.current(day, exerciseName, value)
      )
    );
  }, []);

  // Flush pending load saves on unmount (instead of dropping them)
  useEffect(() => {
    return () => {
      void flushPendingLoads();
    };
  }, [flushPendingLoads]);

  // Warn (at most once every 10s) when set progress fails to save
  const notifySetSaveError = useCallback((error: unknown) => {
    console.error(error);
    const now = Date.now();
    if (now - lastSaveErrorToastRef.current < 10000) return;
    lastSaveErrorToastRef.current = now;
    toast.error('Não consegui salvar esta série. Confira a internet.');
  }, []);

  // Parse rest time from string like "60s" or "2min"
  const parseRestTime = useCallback((rest: string): number => {
    const match = rest.match(/(\d+)/);
    if (!match) return 60;
    const value = parseInt(match[1]);
    if (rest.toLowerCase().includes('min')) return value * 60;
    return value;
  }, []);

  // Calculate progress
  const progressStats = useMemo(() => {
    if (!workout) return { totalExercises: 0, completedExercises: 0, totalSets: 0, completedSets: 0 };
    
    const totalExercises = workout.exercises.length;
    const totalSets = workout.exercises.reduce((sum: number, ex: WorkoutExercise) => sum + ex.sets, 0);
    const completedSetsCount = Object.values(completedSets).reduce((sum: number, sets: number) => sum + sets, 0);
    const completedExercisesCount = workout.exercises.filter(
      (_: WorkoutExercise, index: number) => completedSets[index] >= workout.exercises[index].sets
    ).length;

    return {
      totalExercises,
      completedExercises: completedExercisesCount,
      totalSets,
      completedSets: completedSetsCount,
    };
  }, [workout, completedSets]);

  const isWorkoutComplete = progressStats.completedSets === progressStats.totalSets;
  const canFinishEarly = progressStats.completedSets >= progressStats.totalSets * 0.5;

  // Handle complete exercise (all sets at once)
  const handleCompleteExercise = useCallback((exerciseIndex: number) => {
    const exercise = workout?.exercises[exerciseIndex];
    if (!exercise) return;

    // Mark all sets as complete
    const newCompletedSets = {
      ...completedSets,
      [exerciseIndex]: exercise.sets,
    };
    setCompletedSets(newCompletedSets);

    // Haptic feedback - double vibration pattern
    if (navigator.vibrate) {
      navigator.vibrate([50, 30, 50]);
    }

    // Update session in database
    if (executionSession) {
      const totalCompleted = Object.values(newCompletedSets).reduce((sum: number, sets: number) => sum + sets, 0);
      const exercisesData = workout?.exercises.map((ex: WorkoutExercise, idx: number) => ({
        name: ex.name,
        completedSets: newCompletedSets[idx] || 0,
        totalSets: ex.sets,
        load: localLoads[ex.name] || null,
      }));
      
      updateSession(executionSession.id, {
        completedSets: totalCompleted,
        exercisesData,
      }).catch(console.error);
    }

    // Auto-advance to next exercise
    if (workout && exerciseIndex < workout.exercises.length - 1) {
      setTimeout(() => {
        setActiveExerciseIndex(exerciseIndex + 1);
      }, 300);
    }

    toast.success(`${exercise.name} completo!`, { duration: 2000 });
  }, [workout, completedSets, executionSession, localLoads, updateSession]);

  // Handle single set completion (for granular tracking)
  const handleSetComplete = useCallback((exerciseIndex: number, _setNumber: number) => {
    const exercise = workout?.exercises[exerciseIndex];
    if (!exercise) return;

    const nextCompleted = Math.min(exercise.sets, (completedSets[exerciseIndex] || 0) + 1);
    const newCompletedSets = {
      ...completedSets,
      [exerciseIndex]: nextCompleted,
    };
    setCompletedSets(newCompletedSets);

    if (exercise) {
      // Haptic feedback
      if (navigator.vibrate) {
        navigator.vibrate(50);
      }

      // Update session in database
      if (executionSession) {
        const totalCompleted = Object.values(newCompletedSets).reduce((sum: number, sets: number) => sum + sets, 0);
        const exercisesData = workout?.exercises.map((ex: WorkoutExercise, idx: number) => ({
          name: ex.name,
          completedSets: newCompletedSets[idx] || 0,
          totalSets: ex.sets,
          load: localLoads[ex.name] || null,
        }));
        
        updateSession(executionSession.id, {
          completedSets: totalCompleted,
          exercisesData,
        }).catch(notifySetSaveError);
      }
    }
  }, [workout, completedSets, executionSession, localLoads, updateSession, notifySetSaveError]);

  // Handle set undo
  const handleSetUndo = useCallback((exerciseIndex: number, _setNumber: number) => {
    const newCompletedSets = {
      ...completedSets,
      [exerciseIndex]: Math.max(0, (completedSets[exerciseIndex] || 0) - 1),
    };
    setCompletedSets(newCompletedSets);

    // Persist undo to backend
    if (executionSession && workout) {
      const totalCompleted = Object.values(newCompletedSets).reduce((sum: number, sets: number) => sum + sets, 0);
      const exercisesData = workout.exercises.map((ex: WorkoutExercise, idx: number) => ({
        name: ex.name,
        completedSets: newCompletedSets[idx] || 0,
        totalSets: ex.sets,
        load: localLoads[ex.name] || null,
      }));

      updateSession(executionSession.id, {
        completedSets: totalCompleted,
        exercisesData,
      }).catch(notifySetSaveError);
    }
  }, [workout, completedSets, executionSession, localLoads, updateSession, notifySetSaveError]);

  // Handle manual timer start
  const handleStartTimer = useCallback((exerciseIndex: number) => {
    const exercise = workout?.exercises[exerciseIndex];
    if (exercise) {
      const restTime = parseRestTime(exercise.rest);
      setCurrentRestTime(restTime);
      setShowTimer(true);
    }
  }, [workout, parseRestTime]);

  // Handle load change — debounced save to avoid excessive writes during typing
  const handleLoadChange = useCallback((exerciseName: string, value: string) => {
    setLocalLoads(prev => ({ ...prev, [exerciseName]: value }));

    // Clear previous timer for this exercise
    if (loadSaveTimersRef.current[exerciseName]) {
      clearTimeout(loadSaveTimersRef.current[exerciseName]);
      delete loadSaveTimersRef.current[exerciseName];
    }
    delete pendingLoadsRef.current[exerciseName];

    // Debounce save: persist after 800ms of no typing
    if (value && workout) {
      pendingLoadsRef.current[exerciseName] = { day: workout.day, value };
      loadSaveTimersRef.current[exerciseName] = setTimeout(() => {
        saveLoad(workout.day, exerciseName, value);
        delete loadSaveTimersRef.current[exerciseName];
        delete pendingLoadsRef.current[exerciseName];
      }, 800);
    }
  }, [workout, saveLoad]);

  // Handle exit
  const handleExit = useCallback(async () => {
    if (progressStats.completedSets > 0 && !isWorkoutComplete) {
      setShowExitDialog(true);
    } else {
      if (progressStats.completedSets === 0 && executionSession) {
        await abandonSession(executionSession.id).catch(console.error);
      }
      navigate('/dashboard');
    }
  }, [progressStats.completedSets, isWorkoutComplete, executionSession, abandonSession, navigate]);

  // Handle workout completion
  const handleFinishWorkout = useCallback(async () => {
    // A carga que faltava salvar não pode impedir a conclusão do treino
    await flushPendingLoads().catch((error) => console.error(error));
    if (executionSession) {
      try {
        await completeSession(executionSession.id);
        const startedAt = executionSession.started_at
          ? new Date(executionSession.started_at)
          : workoutStartTime;
        const duration = Math.round((new Date().getTime() - startedAt.getTime()) / 60000);
        navigate('/workout-complete', {
          state: {
            sessionId: executionSession.id,
            durationMinutes: duration,
            completedSets: progressStats.completedSets,
            totalSets: progressStats.totalSets,
            workoutName: workout?.name ?? 'Treino',
          },
        });
      } catch (error) {
        console.error('Error completing session:', error);
        toast.error('Não consegui concluir o treino. Confira a internet e tente de novo.');
      }
    } else {
      navigate('/dashboard');
    }
  }, [executionSession, completeSession, workoutStartTime, navigate, progressStats, workout, flushPendingLoads]);

  // Navigate between exercises
  const goToNextExercise = useCallback(() => {
    if (workout && activeExerciseIndex < workout.exercises.length - 1) {
      setActiveExerciseIndex(prev => prev + 1);
    }
  }, [workout, activeExerciseIndex]);

  const goToPreviousExercise = useCallback(() => {
    if (activeExerciseIndex > 0) {
      setActiveExerciseIndex(prev => prev - 1);
    }
  }, [activeExerciseIndex]);

  if (isLoading) {
    return <LoadingScreen message="Carregando treino..." />;
  }

  if (isPlanPendingReview(activePlan)) {
    return <PlanUnderReview variant="page" showBackButton />;
  }

  if (!workout) {
    return (
      <EmptyState
        title="Hmm, treino não encontrado"
        description="Que tal voltar e tentar novamente?"
        action={
          <Button onClick={() => navigate('/dashboard')} className="h-12">
            Voltar ao Dashboard
          </Button>
        }
      />
    );
  }

  if ((isCurrentSessionLoading || isInitializingSession || shouldStartSession) && !executionSession) {
    return <LoadingScreen message="Iniciando sessao de treino..." />;
  }

  const activeExercise = workout.exercises[activeExerciseIndex];

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-background/95 backdrop-blur-md border-b border-border">
        <div className="px-4 py-3">
          <div className="flex items-center justify-between mb-3">
            <button
              onClick={handleExit}
              className="p-2 -ml-2 rounded-full hover:bg-muted transition-colors press-scale"
              aria-label="Sair do treino"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            
            <div className="text-center flex-1">
              <h1 className="font-semibold text-sm">{workout.name}</h1>
              <p className="text-xs text-muted-foreground">{workout.focus}</p>
            </div>

            <div className="w-9" /> {/* Spacer for alignment */}
          </div>

          <WorkoutProgress {...progressStats} />
        </div>
        <div className="px-4 pb-3">
          <ProgramWeekBanner
            planId={activePlan?.id}
            progressionPlan={planProgression}
            part={activePlan}
            compact
          />
        </div>
      </header>

      {/* Timer overlay */}
      <AnimatePresence>
        {showTimer && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-background/95 backdrop-blur-md flex flex-col items-center justify-center p-6"
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="text-center"
            >
              <h2 className="text-xl font-semibold mb-2">Tempo de Descanso</h2>
              <p className="text-sm text-muted-foreground mb-6">
                {activeExercise?.name}
              </p>
              
              <RestTimer
                initialSeconds={currentRestTime}
                autoStart
                onComplete={() => setShowTimer(false)}
              />

              <Button
                variant="ghost"
                className="mt-8 press-scale"
                onClick={() => setShowTimer(false)}
              >
                <X className="w-4 h-4 mr-2" />
                Pular descanso
              </Button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Exercise list */}
      <main className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-3">
          {workout.exercises.map((exercise: WorkoutExercise, index: number) => (
            <ExerciseCard
              key={`${exercise.name}-${index}`}
              exercise={{ ...exercise, intensity: getWeekReserve(planProgression, programWeek.week, exercise, activePlan?.block) ?? exercise.intensity }}
              completedSets={completedSets[index] || 0}
              onSetComplete={(setNum) => handleSetComplete(index, setNum)}
              onSetUndo={(setNum) => handleSetUndo(index, setNum)}
              load={localLoads[exercise.name]}
              onLoadChange={(value) => handleLoadChange(exercise.name, value)}
              isActive={activeExerciseIndex === index}
              onSelect={() => setActiveExerciseIndex(index)}
              onCompleteExercise={() => handleCompleteExercise(index)}
              onStartTimer={() => handleStartTimer(index)}
              restTime={exercise.rest}
            />
          ))}

          {/* Action buttons - scrolls with content */}
          <div className="pt-6 pb-8">
            {isWorkoutComplete ? (
              <Button
                size="lg"
                className="w-full h-14 rounded-2xl text-lg font-semibold bg-green-500 hover:bg-green-600 press-scale"
                onClick={handleFinishWorkout}
              >
                <Check className="w-5 h-5 mr-2" />
                Finalizar Treino
              </Button>
            ) : canFinishEarly ? (
              <div className="space-y-3">
                <div className="flex gap-3">
                  <Button
                    variant="outline"
                    size="lg"
                    className="flex-1 h-12 rounded-xl press-scale"
                    onClick={goToPreviousExercise}
                    disabled={activeExerciseIndex === 0}
                  >
                    <ChevronUp className="w-5 h-5 mr-1" />
                    Anterior
                  </Button>
                  <Button
                    size="lg"
                    className="flex-1 h-12 rounded-xl press-scale"
                    onClick={goToNextExercise}
                    disabled={activeExerciseIndex === workout.exercises.length - 1}
                  >
                    Próximo
                    <ChevronDown className="w-5 h-5 ml-1" />
                  </Button>
                </div>
                <Button
                  variant="outline"
                  size="lg"
                  className={cn(
                    "w-full h-12 rounded-xl border-orange-500/50 text-orange-600 hover:bg-orange-500/10 press-scale"
                  )}
                  onClick={handleFinishWorkout}
                >
                  <Check className="w-4 h-4 mr-2" />
                  Encerrar Treino ({Math.round((progressStats.completedSets / progressStats.totalSets) * 100)}%)
                </Button>
              </div>
            ) : (
              <div className="flex gap-3">
                <Button
                  variant="outline"
                  size="lg"
                  className="flex-1 h-14 rounded-2xl press-scale"
                  onClick={goToPreviousExercise}
                  disabled={activeExerciseIndex === 0}
                >
                  <ChevronUp className="w-5 h-5 mr-1" />
                  Anterior
                </Button>
                <Button
                  size="lg"
                  className="flex-1 h-14 rounded-2xl press-scale"
                  onClick={goToNextExercise}
                  disabled={activeExerciseIndex === workout.exercises.length - 1}
                >
                  Próximo
                  <ChevronDown className="w-5 h-5 ml-1" />
                </Button>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Exit confirmation dialog */}
      <AlertDialog open={showExitDialog} onOpenChange={setShowExitDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sair do treino?</AlertDialogTitle>
            <AlertDialogDescription>
              Você completou {progressStats.completedSets} de {progressStats.totalSets} séries. 
              Seu progresso não será salvo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continuar treino</AlertDialogCancel>
            <AlertDialogAction onClick={async () => {
              if (executionSession) {
                await abandonSession(executionSession.id).catch(console.error);
              }
              navigate('/dashboard');
            }}>
              Sair mesmo assim
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
