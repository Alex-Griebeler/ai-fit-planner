import { useEffect, useState, useRef, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { OnboardingData, initialOnboardingData } from '@/types/onboarding';
import type { WorkoutDay, WorkoutPlanData, WorkoutExercise, WorkoutCardio, ProgressionPlan, GeneratedWorkoutPlan } from '@/types/workout';
import { isGeneratedPlan, isWorkoutPlanData } from '@/types/workout';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { useWorkoutPlans } from '@/hooks/useWorkoutPlans';
import { useProfile } from '@/hooks/useProfile';
import { useProgramStatus } from '@/hooks/useProgramStatus';
import { ProgramPlanInfo } from '@/components/program/ProgramPlanInfo';
import { useOnboardingData } from '@/hooks/useOnboardingData';
import { useExerciseLoads } from '@/hooks/useExerciseLoads';
import { useSubscription } from '@/hooks/useSubscription';
import { useWorkoutSchedule } from '@/hooks/useWorkoutSchedule';
import { inferMuscleGroupsFromExercises } from '@/lib/workoutScheduler';
import { normalizeTrainingDays } from '@/lib/trainingDays';
import { goalsFromLegacy, normalizeGoals, primaryGoalFromGoals, MAX_GOALS_ALLOWED } from '@/lib/goals';
import { calculateAgeFromBirthDate } from '@/lib/profileAge';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { 
  Dumbbell, 
  Calendar, 
  Clock, 
  ChevronDown,
  ChevronLeft,
  Flame,
  AlertTriangle,
  RefreshCw,
  Check,
  Timer,
  Sparkles,
  Info,
  Target,
  Settings,
  Download
} from 'lucide-react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { GeneratingPlanScreen } from '@/components/GeneratingPlanScreen';
import { PlanUnderReview } from '@/components/PlanUnderReview';
import { isPlanPendingReview } from '@/lib/planReview';


// Descrições dos tipos de cardio para exibição
const CARDIO_DESCRIPTIONS: Record<string, { name: string; description: string; icon: string }> = {
  'LISS': {
    name: 'Leve (contínuo)',
    description: 'Baixa intensidade, longa duração. Caminhada, bike leve. FC 50-65% máxima.',
    icon: '🚶'
  },
  'MICT': {
    name: 'Moderado (contínuo)',
    description: 'Intensidade moderada. Corrida leve, elíptico. FC 65-75% máxima.',
    icon: '🏃'
  },
  'HIIT': {
    name: 'Intenso (intervalado)',
    description: 'Alta intensidade intervalada. Sprints, burpees. Séries curtas com descanso.',
    icon: '⚡'
  }
};

const MIN_GOALS_REQUIRED = 1;

// Função para parsear o tipo de cardio e extrair informações
function parseCardioType(cardioType: string): { type: string; duration: string; info: typeof CARDIO_DESCRIPTIONS[string] | null } {
  const normalizedType = cardioType.toUpperCase().trim();
  
  for (const [key, info] of Object.entries(CARDIO_DESCRIPTIONS)) {
    if (normalizedType.includes(key)) {
      const durationMatch = normalizedType.match(/(\d+)\s*(min|minutos?)?/i);
      const duration = durationMatch ? `${durationMatch[1]} min` : '';
      return { type: key, duration, info };
    }
  }
  
  return { type: cardioType, duration: '', info: null };
}

export default function Result() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { profile, isLoading: isLoadingProfile } = useProfile();
  const { onboardingData: savedOnboardingData, isLoading: isLoadingOnboarding } = useOnboardingData();
  const { createPlan, activePlan, isCreating, isLoading: isLoadingPlans, plans } = useWorkoutPlans();
  const { isPremium } = useSubscription();
  const { status: programStatus, isLoading: isLoadingProgram } = useProgramStatus();
  
  // Workout schedule - for reordering workouts based on suggestion
  const { 
    suggestedWorkoutIndex, 
    reorderedIndices, 
    reason: scheduleReason,
    isLoading: isLoadingSchedule 
  } = useWorkoutSchedule();
  
  // Get the plan ID for loading exercise loads
  const currentPlanId = activePlan?.id || null;
  const { loads, saveLoad, isLoading: isLoadingLoads } = useExerciseLoads(currentPlanId);
  
  const [data, setData] = useState<OnboardingData | null>(null);
  const [plan, setPlan] = useState<GeneratedWorkoutPlan | null>(null);
  // Start with loading false - we'll set it true only when generating a new plan
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [isSaved, setIsSaved] = useState(false);
  const [savedReviewStatus, setSavedReviewStatus] = useState<string | null>(null);
  const hasStartedGeneration = useRef(false);
  
  // Show loading only while fetching plans data initially
  const isInitialLoading = isLoadingProfile || isLoadingOnboarding || isLoadingPlans || isLoadingProgram;

  const [rateLimitResetAt, setRateLimitResetAt] = useState<Date | null>(null);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [timeRemaining, setTimeRemaining] = useState<string>('');
  
  // Collapsible states
  const [expandedWorkouts, setExpandedWorkouts] = useState<Record<number, boolean>>({});
  const [showWarnings, setShowWarnings] = useState(false);

  const formatTimeRemaining = (resetAt: Date): string => {
    const now = new Date();
    const diff = resetAt.getTime() - now.getTime();
    if (diff <= 0) return '';
    
    const minutes = Math.floor(diff / 60000);
    const seconds = Math.floor((diff % 60000) / 1000);
    
    if (minutes > 0) {
      return `${minutes}min ${seconds}s`;
    }
    return `${seconds}s`;
  };

  useEffect(() => {
    if (!isRateLimited || !rateLimitResetAt) return;
    
    const updateTimer = () => {
      setTimeRemaining(formatTimeRemaining(rateLimitResetAt));
    };
    
    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    
    return () => clearInterval(interval);
  }, [isRateLimited, rateLimitResetAt]);

  const generatePlan = useCallback(async (userData: OnboardingData) => {
    setLoading(true);
    setError(null);
    setRateLimitResetAt(null);
    setIsRateLimited(false);
    let rateLimitedResponse = false;

    try {
      // Sanitiza os dados antes de enviar
      const normalizedHealthDescription = (userData.healthDescription || '').trim();
      const normalizedGoals = goalsFromLegacy(userData.goal, userData.goals);
      const computedAge = calculateAgeFromBirthDate(userData.birthDate);
      const sanitizedUserData: OnboardingData = {
        ...userData,
        age: computedAge ?? userData.age,
        goals: normalizedGoals.slice(0, MAX_GOALS_ALLOWED),
        goal: primaryGoalFromGoals(normalizedGoals.slice(0, MAX_GOALS_ALLOWED)),
        trainingDays: normalizeTrainingDays(userData.trainingDays),
        sessionDuration: userData.sessionDuration === '60plus' ? '60min' : userData.sessionDuration,
        healthDescription: normalizedHealthDescription,
      };

      if (sanitizedUserData.goals.length < MIN_GOALS_REQUIRED) {
        throw new Error('Selecione pelo menos 1 objetivo para gerar o plano.');
      }

      if (sanitizedUserData.trainingDays.length === 0) {
        throw new Error('Selecione pelo menos 1 dia de treino válido para gerar o plano.');
      }

      if (sanitizedUserData.includeCardio && !sanitizedUserData.cardioTiming) {
        throw new Error('Selecione como prefere fazer o cardio antes de gerar o plano.');
      }

      if (
        sanitizedUserData.includeCardio &&
        sanitizedUserData.cardioTiming &&
        ['pre_workout', 'post_workout'].includes(sanitizedUserData.cardioTiming) &&
        sanitizedUserData.sessionDuration === '30min'
      ) {
        throw new Error('Com sessão de 30 minutos, o cardio deve ser em dia separado.');
      }

      if (sanitizedUserData.hasHealthConditions && sanitizedUserData.injuryAreas.length === 0) {
        throw new Error('Informe ao menos uma região afetada para gerar um plano seguro.');
      }

      if (sanitizedUserData.hasHealthConditions && sanitizedUserData.healthDescription.length < 10) {
        throw new Error('Descreva sua condição/lesão com pelo menos 10 caracteres.');
      }

      // Timeout de segurança: a geração pode fazer até 3 tentativas (regras do treinador, teto de 135s no servidor)
      const GENERATION_TIMEOUT_MS = 140_000;
      const invokePromise = supabase.functions.invoke(
        'generate-workout',
        { body: { userData: sanitizedUserData } }
      );
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(
          () => reject(new Error('A geração demorou mais que o esperado. Tente novamente.')),
          GENERATION_TIMEOUT_MS,
        );
      });

      const { data: responseData, error: functionError } = await Promise.race([
        invokePromise,
        timeoutPromise,
      ]);

      // Handle rate limit (status 429) - resposta estruturada da Edge Function
      if (responseData?.reset_at || responseData?.error?.includes('Limite')) {
        rateLimitedResponse = true;
        setRateLimitResetAt(new Date(responseData.reset_at));
        setIsRateLimited(true);
        throw new Error('Limite de gerações atingido. Aguarde o tempo indicado.');
      }

      // Handle function errors
      if (functionError) {
        // Compra, termo, triagem ou limite: o servidor manda a explicação com um código.
        const response = (functionError as { context?: unknown }).context;
        if (response instanceof Response) {
          const body = await response.clone().json().catch((): null => null);
          if (body?.code && body?.error) {
            queryClient.invalidateQueries({ queryKey: ['program-status'] });
            throw new Error(body.error);
          }
        }
        throw new Error(functionError.message || 'Erro ao gerar plano de treino');
      }

      if (responseData?.error) {
        if (responseData.error.includes('credits')) {
          toast.error('Créditos de IA esgotados. Entre em contato com o suporte.');
          throw new Error('Créditos de IA esgotados');
        }
        throw new Error(responseData.error);
      }

      // Treino vendido: o servidor já gravou. O rascunho só aparece para o treinador.
      if (responseData?.savedPlan?.id) {
        sessionStorage.removeItem('onboardingData');
        setSavedReviewStatus(responseData.savedPlan.review_status ?? 'pending_review');
        setIsSaved(true);
        queryClient.invalidateQueries({ queryKey: ['workout-plans'] });
        queryClient.invalidateQueries({ queryKey: ['program-status'] });
        toast.success('Respostas enviadas! O treinador vai revisar o seu treino.');
        return;
      }

      if (responseData?.plan && isGeneratedPlan(responseData.plan)) {
        const generatedPlan = responseData.plan;
        
        // Salvar automaticamente o plano gerado no banco de dados.
        // O plano só aparece depois de salvo: plano novo vai para a revisão do treinador.
        try {
          const savedPlan = await createPlan({
            plan_name: generatedPlan.planName,
            description: generatedPlan.description,
            weekly_frequency: generatedPlan.weeklyFrequency,
            session_duration: generatedPlan.sessionDuration,
            periodization: generatedPlan.periodization,
            plan_data: JSON.parse(JSON.stringify({
              workouts: generatedPlan.workouts,
              weeklyVolume: generatedPlan.weeklyVolume,
              progressionPlan: generatedPlan.progressionPlan,
              warnings: generatedPlan.warnings,
              motivationalMessage: generatedPlan.motivationalMessage,
            })),
          });
          sessionStorage.removeItem('onboardingData');
          setSavedReviewStatus(savedPlan.review_status ?? null);
          setPlan(generatedPlan);
          setIsSaved(true);
          toast.success(
            isPlanPendingReview(savedPlan)
              ? 'Plano gerado! Seu treinador vai revisar antes de você começar.'
              : 'Plano gerado e salvo com sucesso!'
          );
        } catch (saveErr) {
          console.error('Error auto-saving plan:', saveErr);
          throw new Error('Seu plano foi gerado, mas não conseguimos salvar. Tente novamente.');
        }
      } else {
        throw new Error('Plano gerado com formato inválido');
      }
    } catch (err) {
      console.error('Error generating workout');
      const errorMessage = err instanceof Error ? err.message : 'Erro ao gerar plano';
      setError(errorMessage);
      
      if (!rateLimitedResponse) {
        toast.error('Erro ao gerar plano de treino. Tente novamente.');
      }
    } finally {
      setLoading(false);
    }
  }, [createPlan, queryClient]);

  const savePlanToDatabase = async () => {
    if (!plan) return;

    // Check limit for Free users: max 1 plan
    if (!isPremium && plans.length >= 1) {
      toast.error('Limite de 1 plano atingido. Faça upgrade para Premium para planos ilimitados!');
      navigate('/pricing');
      return;
    }

    try {
      await createPlan({
        plan_name: plan.planName,
        description: plan.description,
        weekly_frequency: plan.weeklyFrequency,
        session_duration: plan.sessionDuration,
        periodization: plan.periodization,
        plan_data: JSON.parse(JSON.stringify({
          workouts: plan.workouts,
          weeklyVolume: plan.weeklyVolume,
          progressionPlan: plan.progressionPlan,
          warnings: plan.warnings,
          motivationalMessage: plan.motivationalMessage,
        })),
      });

      // Hook already invalidates cache on success — no need to duplicate here
      setIsSaved(true);
      toast.success('Plano salvo com sucesso!');
    } catch (err) {
      console.error('Error saving workout plan');
      setIsSaved(false);
      toast.error('Erro ao salvar plano. Tente novamente.');
    }
  };

  useEffect(() => {
    // Wait for all data to load before making decisions
    if (isLoadingProfile || isLoadingOnboarding || isLoadingPlans || isLoadingProgram) {
      return;
    }

    // Prevent duplicate generation attempts
    if (hasStartedGeneration.current && retryCount === 0) {
      return;
    }

    // Treino vendido já pedido ou entregue: não gera outro.
    if (activePlan?.access_id) {
      sessionStorage.removeItem('onboardingData');
      if (isPlanPendingReview(activePlan)) return;
    }

    // PRIORITY 1: Check for pending onboarding data in sessionStorage (from onboarding flow)
    // This takes precedence over existing plans - user wants to generate a NEW plan
    const savedSessionData = sessionStorage.getItem('onboardingData');
    if (savedSessionData) {
      // Prevent duplicate generation even with sessionStorage present
      // but still allow explicit retries.
      if (hasStartedGeneration.current && retryCount === 0) {
        return;
      }
      hasStartedGeneration.current = true;
      
      let parsedData: OnboardingData;
      try {
        parsedData = {
          ...initialOnboardingData,
          ...JSON.parse(savedSessionData),
        };
        if (!parsedData || typeof parsedData !== 'object' || !Array.isArray(parsedData.trainingDays)) {
          throw new Error('Invalid onboarding data structure');
        }
      } catch (parseErr) {
        console.error('Corrupt sessionStorage data, clearing:', parseErr);
        sessionStorage.removeItem('onboardingData');
        navigate('/onboarding');
        return;
      }
      
      // Sanitize trainingDays from sessionStorage (may be corrupted or legacy aliases)
      parsedData.trainingDays = normalizeTrainingDays(parsedData.trainingDays);
      parsedData.goals = goalsFromLegacy(parsedData.goal, parsedData.goals);
      parsedData.goal = primaryGoalFromGoals(parsedData.goals);
      parsedData.age = calculateAgeFromBirthDate(parsedData.birthDate) ?? parsedData.age;
      if (parsedData.trainingDays.length === 0) {
        sessionStorage.removeItem('onboardingData');
        toast.error('Seus dias de treino precisam ser revisados antes de gerar o plano.');
        navigate('/onboarding');
        return;
      }
      if (parsedData.goals.length < MIN_GOALS_REQUIRED) {
        sessionStorage.removeItem('onboardingData');
        toast.error('Selecione pelo menos 1 objetivo antes de gerar o plano.');
        navigate('/onboarding');
        return;
      }
      
      // Deactivation is handled inside createPlan hook — no need to call deactivatePlan here
      
      setData(parsedData);
      generatePlan(parsedData);
      return;
    }

    // PRIORITY 2: If there's an active plan and no new onboarding data, display it
    if (activePlan) {
      // Only set plan state if not already set (avoid re-renders)
      if (!plan) {
        const rawPlanData: unknown = activePlan.plan_data;
        if (!isWorkoutPlanData(rawPlanData)) {
          console.error('Plano salvo com formato inválido:', activePlan.id);
          setError('O plano salvo possui formato inválido. Gere um novo plano.');
          return;
        }

        const savedPlanData = rawPlanData;
        setPlan({
          planName: activePlan.plan_name,
          description: activePlan.description || '',
          weeklyFrequency: activePlan.weekly_frequency,
          sessionDuration: activePlan.session_duration,
          periodization: activePlan.periodization || 'linear',
          workouts: savedPlanData.workouts,
          weeklyVolume: savedPlanData.weeklyVolume,
          progressionPlan: savedPlanData.progressionPlan,
          warnings: savedPlanData.warnings || [],
          motivationalMessage: savedPlanData.motivationalMessage || '',
        });
        setIsSaved(true);
      }
      return;
    }

    // PRIORITY 3: No active plan and no sessionStorage - check if we can generate from saved onboarding
    if (savedOnboardingData && profile) {
      hasStartedGeneration.current = true;
      const profileBirthDate = profile.birth_date ?? null;
      const fullData: OnboardingData = {
        ...initialOnboardingData,
        goal: savedOnboardingData.goal || null,
        goals: goalsFromLegacy(savedOnboardingData.goal, savedOnboardingData.goals),
        timeframe: savedOnboardingData.timeframe || null,
        trainingDays: normalizeTrainingDays(savedOnboardingData.trainingDays),
        sessionDuration: savedOnboardingData.sessionDuration === '60plus'
          ? '60min'
          : (savedOnboardingData.sessionDuration || null),
        exerciseTypes: savedOnboardingData.exerciseTypes || [],
        includeCardio: savedOnboardingData.includeCardio || false,
        cardioTiming: savedOnboardingData.cardioTiming || null,
        splitPreference: savedOnboardingData.splitPreference || null,
        experienceLevel: savedOnboardingData.experienceLevel || null,
        variationPreference: savedOnboardingData.variationPreference || null,
        bodyAreas: savedOnboardingData.bodyAreas || [],
        hasHealthConditions: savedOnboardingData.hasHealthConditions || false,
        injuryAreas: savedOnboardingData.injuryAreas || [],
        injuryDetails: savedOnboardingData.injuryDetails || {},
        healthDescription: savedOnboardingData.healthDescription || '',
        sleepHours: savedOnboardingData.sleepHours || null,
        stressLevel: savedOnboardingData.stressLevel || null,
        name: profile.name || '',
        gender: profile.gender as OnboardingData['gender'] || null,
        birthDate: profileBirthDate,
        age: calculateAgeFromBirthDate(profileBirthDate) ?? profile.age ?? null,
        height: profile.height ?? null,
        weight: profile.weight ?? null,
      };
      fullData.goal = primaryGoalFromGoals(fullData.goals);

      if (fullData.trainingDays.length === 0) {
        toast.error('Defina seus dias de treino para gerar o plano.');
        navigate('/onboarding');
        return;
      }
      if (normalizeGoals(fullData.goals).length < MIN_GOALS_REQUIRED) {
        toast.error('Defina pelo menos 1 objetivo para gerar o plano.');
        navigate('/onboarding');
        return;
      }

      setData(fullData);
      generatePlan(fullData);
      return;
    }

    // No data available - redirect to onboarding
    if (!savedOnboardingData) {
      navigate('/onboarding');
    }
  }, [navigate, retryCount, activePlan, savedOnboardingData, profile, isLoadingProfile, isLoadingOnboarding, isLoadingPlans, isLoadingProgram, plan, generatePlan]);

  const handleRetry = () => {
    if (data) {
      hasStartedGeneration.current = false;
      setError(null);
      setRetryCount(prev => prev + 1);
    }
  };

  const toggleWorkout = (index: number) => {
    setExpandedWorkouts(prev => ({
      ...prev,
      [index]: !prev[index]
    }));
  };

  const userName = profile?.name || data?.name || 'Atleta';

  // Determine if we're generating a new plan.
  // `loading` é setado apenas dentro de generatePlan(), então sempre que estiver true
  // significa que uma nova geração está em curso — independente de já existir um activePlan.
  const isCreatingNewPlan = loading;

  // Show loading only when:
  // 1. Generating a new plan, OR
  // 2. Initial data loading AND no plan to display yet
  const shouldShowLoading = isCreatingNewPlan || (isInitialLoading && !plan && !activePlan);

  // Loading State - Apple minimal with progress indicator
  if (shouldShowLoading) {
    return <GeneratingPlanScreen isCreatingNewPlan={isCreatingNewPlan} />;
  }

  // Error State
  if (error) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="text-center px-6 max-w-sm"
        >
          
          {isRateLimited ? (
            <>
              <Timer className="w-10 h-10 mx-auto mb-4 text-muted-foreground" />
              <h2 className="text-lg font-medium text-foreground mb-2">
                Limite atingido
              </h2>
              <p className="text-sm text-muted-foreground mb-6">
                Aguarde para gerar novo plano
              </p>
              
              {timeRemaining && (
                <p className="text-2xl font-light text-foreground mb-8 tracking-wider">
                  {timeRemaining}
                </p>
              )}
              
              <Button
                variant="outline"
                className="w-full"
                onClick={() => navigate('/dashboard')}
              >
                Voltar
              </Button>
            </>
          ) : (
            <>
              <AlertTriangle className="w-10 h-10 mx-auto mb-4 text-muted-foreground" />
              <h2 className="text-lg font-medium text-foreground mb-2">
                Erro ao gerar
              </h2>
              <p className="text-sm text-muted-foreground mb-6">{error}</p>
              <div className="space-y-3">
                <Button onClick={handleRetry} className="w-full">
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Tentar novamente
                </Button>
                <Button
                  variant="ghost"
                  className="w-full text-muted-foreground"
                  onClick={() => navigate('/onboarding')}
                >
                  Refazer questionário
                </Button>
              </div>
            </>
          )}
        </motion.div>
      </div>
    );
  }

  if (savedReviewStatus === 'pending_review' || (!savedReviewStatus && isPlanPendingReview(activePlan))) {
    return <PlanUnderReview variant="page" showBackButton />;
  }

  if (!plan) return null;

  const muscleLabels: Record<string, string> = {
    // English keys (lowercase)
    chest: 'Peitoral',
    back: 'Costas',
    shoulders: 'Ombros',
    biceps: 'Bíceps',
    triceps: 'Tríceps',
    quadriceps: 'Quadríceps',
    hamstrings: 'Posteriores',
    glutes: 'Glúteos',
    calves: 'Panturrilhas',
    core: 'Core',
    scapular_belt: 'Cintura Escapular',
    // Additional variations
    lats: 'Costas',
    traps: 'Costas',
    upper_back: 'Costas',
    lower_back: 'Lombar',
    abs: 'Core',
    abdominals: 'Core',
    quads: 'Quadríceps',
    legs: 'Pernas',
    arms: 'Braços',
    // Portuguese keys (caso IA já retorne PT)
    'Peitoral': 'Peitoral',
    'Costas': 'Costas',
    'Ombros': 'Ombros',
    'Bíceps': 'Bíceps',
    'Tríceps': 'Tríceps',
    'Quadríceps': 'Quadríceps',
    'Posteriores': 'Posteriores',
    'Glúteos': 'Glúteos',
    'Panturrilhas': 'Panturrilhas',
    'Core': 'Core',
    'Cintura Escapular': 'Cintura Escapular',
    'Lombar': 'Lombar',
    'Pernas': 'Pernas',
    'Braços': 'Braços',
  };

  const translateMuscleGroup = (group: string): string => {
    const normalized = group.trim();
    return muscleLabels[normalized] || muscleLabels[normalized.toLowerCase()] || normalized;
  };

  // Usa inferência dos exercícios - retorna na ordem de prescrição
  const getMuscleGroups = (workout: WorkoutDay): string[] => {
    return inferMuscleGroupsFromExercises(workout.exercises);
  };

  return (
    <div className="min-h-screen bg-background">
      {/* Hero - Ultra minimal */}
      <div className="container max-w-xl mx-auto px-6 pt-12 pb-8">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate('/dashboard')}
              className="p-2 -ml-2 rounded-full hover:bg-muted transition-colors active:scale-95"
              aria-label="Voltar para o Dashboard"
            >
              <ChevronLeft className="w-5 h-5 text-muted-foreground" />
            </button>
            <div className="text-left">
              <h1 className="text-xl font-display font-semibold text-foreground mb-1">
                {userName}, aqui está o seu plano personalizado
              </h1>
            </div>
          </div>
          <button
            onClick={() => navigate('/settings')}
            className="p-2 rounded-full hover:bg-muted transition-colors"
            aria-label="Configurações"
          >
            <Settings className="w-5 h-5 text-muted-foreground" />
          </button>
        </motion.div>
      </div>

      <div className="container max-w-xl mx-auto px-6 pb-12">
        {activePlan?.access_id && (
          <div className="mb-6">
            <ProgramPlanInfo plan={activePlan} />
          </div>
        )}

        {/* Workouts - Ultra-minimal Apple style with smart reordering */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="space-y-3 mb-8"
        >
          {/* Maintain original workout order, only highlight suggested */}
          {plan.workouts.map((workout: WorkoutDay, workoutIndex: number) => {
            if (!workout) return null;
            
            const isSuggested = workoutIndex === suggestedWorkoutIndex;
            
            return (
              <div
                key={workoutIndex}
                className={`bg-card rounded-2xl border overflow-hidden transition-all ${
                  isSuggested 
                    ? 'border-primary/50 ring-1 ring-primary/20' 
                    : 'border-border'
                }`}
              >
                {/* Suggested Badge */}
                {isSuggested && scheduleReason && (
                  <div className="px-5 pt-3 pb-0">
                    <Badge variant="default" className="bg-primary/15 text-primary border-0 text-xs font-medium">
                      ✨ Sugerido
                    </Badge>
                  </div>
                )}
                
                {/* Workout Header - Clean & Minimal */}
                <button
                  onClick={() => toggleWorkout(workoutIndex)}
                  aria-expanded={expandedWorkouts[workoutIndex]}
                  className="w-full p-5 flex items-center justify-between text-left active:scale-[0.98] transition-transform"
                >
                  <div className="flex items-center gap-4">
                    <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                      isSuggested ? 'bg-primary/20' : 'bg-primary/10'
                    }`}>
                      <Dumbbell className="w-6 h-6 text-primary" />
                    </div>
                    <div>
                      <p className="font-semibold text-foreground text-base">
                        {(workout.name || workout.day).replace(/\s*\([^)]*\)\s*$/, '').trim()}
                      </p>
                      <p className="text-sm text-muted-foreground mt-0.5">
                        {workout.exercises.length} exercícios · {workout.estimatedDuration || plan.sessionDuration}
                      </p>
                    </div>
                  </div>
                  <ChevronDown 
                    className={`w-5 h-5 text-muted-foreground transition-transform duration-300 ${
                      expandedWorkouts[workoutIndex] ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              
                <AnimatePresence>
                {expandedWorkouts[workoutIndex] && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.25, ease: 'easeOut' }}
                    className="overflow-hidden"
                  >
                    {/* Muscle Groups Pills - uses inferred groups for accuracy */}
                    <div className="px-5 pb-3 flex flex-wrap gap-2">
                      {getMuscleGroups(workout).map((group: string, i: number) => (
                        <span 
                          key={i} 
                          className="text-xs px-3 py-1 rounded-full bg-muted text-muted-foreground"
                        >
                          {group}
                        </span>
                      ))}
                    </div>
                    
                    {/* Exercise List - Clean rows */}
                    <div className="px-5 pb-5 space-y-1">
                      {workout.exercises.map((exercise: WorkoutExercise, i: number) => {
                        const loadKey = `${workout.day}|${exercise.name}`;
                        const savedLoad = loads[loadKey] || '';
                        
                        return (
                          <Popover key={i}>
                            <PopoverTrigger asChild>
                              <button className="w-full flex items-center justify-between py-3 px-3 -mx-3 rounded-xl hover:bg-muted/50 transition-colors text-left group">
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <span className="text-xs text-muted-foreground/60 font-mono w-5 shrink-0">
                                    {exercise.order || i + 1}
                                  </span>
                                  <span className="text-sm text-foreground truncate">
                                    {exercise.name}
                                  </span>
                                </div>
                                <span className="text-sm text-muted-foreground font-mono shrink-0 ml-3">
                                  {exercise.sets}×{exercise.reps}
                                </span>
                              </button>
                            </PopoverTrigger>
                            <PopoverContent side="top" align="center" className="w-72 p-4">
                              <div className="space-y-3">
                                <div>
                                  <h4 className="font-semibold text-foreground">{exercise.name}</h4>
                                  {exercise.equipment && (
                                    <p className="text-xs text-muted-foreground mt-0.5">{exercise.equipment}</p>
                                  )}
                                </div>
                                
                                <div className="grid grid-cols-3 gap-2 text-center">
                                  <div className="p-2 rounded-lg bg-muted/50">
                                    <p className="text-lg font-semibold text-foreground">{exercise.sets}</p>
                                    <p className="text-[10px] text-muted-foreground uppercase">Séries</p>
                                  </div>
                                  <div className="p-2 rounded-lg bg-muted/50">
                                    <p className="text-lg font-semibold text-foreground">{exercise.reps}</p>
                                    <p className="text-[10px] text-muted-foreground uppercase">Reps</p>
                                  </div>
                                  <div className="p-2 rounded-lg bg-muted/50">
                                    <p className="text-lg font-semibold text-foreground">{exercise.rest || '60s'}</p>
                                    <p className="text-[10px] text-muted-foreground uppercase">Descanso</p>
                                  </div>
                                </div>
                                
                                {(exercise.intensity || exercise.method) && (
                                  <div className="flex gap-2 flex-wrap">
                                    {exercise.intensity && (
                                      <span className="text-xs px-2 py-1 rounded-md bg-primary/10 text-primary">
                                        {exercise.intensity}
                                      </span>
                                    )}
                                    {exercise.method && (
                                      <span className="text-xs px-2 py-1 rounded-md bg-accent/10 text-accent-foreground">
                                        {exercise.method}
                                      </span>
                                    )}
                                  </div>
                                )}
                                
                                {isSaved && (
                                  <div className="pt-2 border-t border-border">
                                    <label className="text-xs text-muted-foreground block mb-1">Carga utilizada</label>
                                    <input
                                      type="text"
                                      placeholder="Ex: 20kg"
                                      defaultValue={savedLoad}
                                      aria-label={`Carga para ${exercise.name}`}
                                      className="w-full text-sm bg-muted/50 border border-border rounded-lg px-3 py-2 focus:border-primary focus:outline-none text-foreground placeholder:text-muted-foreground/50"
                                      onBlur={(e) => {
                                        const value = e.target.value.trim();
                                        if (value && value !== savedLoad) {
                                          saveLoad(workout.day, exercise.name, value);
                                          toast.success('Carga salva', { duration: 1500 });
                                        }
                                      }}
                                    />
                                  </div>
                                )}
                                
                                {exercise.notes && (
                                  <p className="text-xs text-muted-foreground italic pt-2 border-t border-border">
                                    💡 {exercise.notes}
                                  </p>
                                )}
                              </div>
                            </PopoverContent>
                          </Popover>
                        );
                      })}
                      
                      {/* Cardio Row - Minimal */}
                      {workout.cardio && (() => {
                        const cardioInfo = parseCardioType(workout.cardio.type);
                        const displayInfo = cardioInfo.info || {
                          name: workout.cardio.type,
                          description: workout.cardio.description || 'Exercício cardiovascular',
                          icon: '❤️'
                        };
                        
                        return (
                          <Popover>
                            <PopoverTrigger asChild>
                              <button className="w-full flex items-center justify-between py-3 px-3 -mx-3 rounded-xl hover:bg-muted/50 transition-colors text-left mt-2 border-t border-border/50 pt-4">
                                <div className="flex items-center gap-3">
                                  <span className="text-base">{displayInfo.icon}</span>
                                  <span className="text-sm text-foreground">
                                    {displayInfo.name}
                                  </span>
                                </div>
                                <span className="text-sm text-muted-foreground">
                                  {workout.cardio.duration || cardioInfo.duration}
                                </span>
                              </button>
                            </PopoverTrigger>
                            <PopoverContent className="w-72 p-4" side="top">
                              <div className="space-y-3">
                                <div className="flex items-center gap-2">
                                  <span className="text-2xl">{displayInfo.icon}</span>
                                  <h4 className="font-semibold text-foreground">{displayInfo.name}</h4>
                                </div>
                                <p className="text-sm text-muted-foreground leading-relaxed">
                                  {displayInfo.description}
                                </p>
                                <div className="flex gap-4 text-center">
                                  <div>
                                    <p className="text-lg font-semibold text-foreground">{workout.cardio.duration || cardioInfo.duration}</p>
                                    <p className="text-[10px] text-muted-foreground uppercase">Duração</p>
                                  </div>
                                  <div>
                                    <p className="text-lg font-semibold text-foreground">{workout.cardio.intensity || 'Leve'}</p>
                                    <p className="text-[10px] text-muted-foreground uppercase">Intensidade</p>
                                  </div>
                                </div>
                                {workout.cardio.notes && (
                                  <p className="text-xs text-foreground pt-2 border-t border-border">
                                    💡 {workout.cardio.notes}
                                  </p>
                                )}
                              </div>
                            </PopoverContent>
                          </Popover>
                        );
                      })()}
                    </div>
                    
                    {/* Quick Actions - PDF + Start Workout */}
                    <div className="px-5 pb-5 flex gap-2">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11 shrink-0 rounded-xl"
                        onClick={async (e) => {
                          e.stopPropagation();
                          if (activePlan) {
                            const { generateWorkoutPdf } = await import('@/lib/generateWorkoutPdf');
                            generateWorkoutPdf({
                              planName: activePlan.plan_name,
                              workout,
                              createdAt: new Date(activePlan.created_at),
                            });
                            toast.success('PDF baixado!', { duration: 2000 });
                          }
                        }}
                        aria-label="Baixar treino em PDF"
                      >
                        <Download className="w-4 h-4" />
                      </Button>
                      <Button
                        className="flex-1 rounded-xl h-11"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/workout?day=${encodeURIComponent(workout.day)}`, {
                            state: { startWorkout: true }
                          });
                        }}
                      >
                        <Flame className="w-4 h-4 mr-2" />
                        Iniciar Treino
                      </Button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
          })}
        </motion.div>

        {/* Warnings - Collapsible */}
        {plan.warnings && plan.warnings.length > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.3 }}
            className="mb-4"
          >
            <button
              onClick={() => setShowWarnings(!showWarnings)}
              aria-expanded={showWarnings}
              className="w-full flex items-center justify-between py-3 text-left"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-muted-foreground" />
                <span className="text-sm font-medium text-foreground">Atenção</span>
                <span className="text-xs text-muted-foreground">({plan.warnings.length})</span>
              </div>
              <ChevronDown 
                className={`w-4 h-4 text-muted-foreground transition-transform duration-200 ${
                  showWarnings ? 'rotate-180' : ''
                }`}
              />
            </button>
            <AnimatePresence>
              {showWarnings && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <div className="space-y-2 pb-4">
                    {plan.warnings.map((warning: string, i: number) => (
                      <p key={i} className="text-xs text-muted-foreground pl-6">
                        {warning}
                      </p>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}


        {/* CTA - Apple minimal */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
          className="space-y-4 pb-24"
        >
          {!isSaved ? (
            <Button 
              size="lg" 
              className="w-full rounded-xl h-12 press-scale"
              onClick={savePlanToDatabase}
              disabled={isCreating}
              aria-label="Salvar plano de treino"
            >
              {isCreating ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <Check className="w-4 h-4 mr-2" />
                  Salvar Plano
                </>
              )}
            </Button>
          ) : (
            <Button 
              size="lg" 
              className="w-full rounded-xl h-12 press-scale" 
              onClick={() => navigate('/dashboard')}
              aria-label="Ir para o dashboard"
            >
              <Calendar className="w-4 h-4 mr-2" />
              Ir para Dashboard
            </Button>
          )}
          
          {/* Refazer questionário - centered link style */}
          {!programStatus?.plan_id && (
            <button
              onClick={() => navigate('/onboarding')}
              className="w-full flex items-center justify-center gap-2 py-3 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Refazer questionário</span>
            </button>
          )}
        </motion.div>

      </div>
    </div>
  );
}
