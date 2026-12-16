export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      beta_premium_config: {
        Row: {
          created_at: string
          default_duration_days: number
          ended_at: string | null
          id: number
          is_active: boolean
          max_slots: number
          slots_used: number
          started_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          default_duration_days?: number
          ended_at?: string | null
          id?: number
          is_active?: boolean
          max_slots?: number
          slots_used?: number
          started_at?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          default_duration_days?: number
          ended_at?: string | null
          id?: number
          is_active?: boolean
          max_slots?: number
          slots_used?: number
          started_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      block2_requests: {
        Row: {
          notes: string | null
          plan_id: string
          requested_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          notes?: string | null
          plan_id: string
          requested_at?: string
          user_id: string
        }
        Update: {
          notes?: string | null
          plan_id?: string
          requested_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "block2_requests_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: true
            referencedRelation: "workout_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      data_requests: {
        Row: {
          id: string
          requested_at: string
          resolved_at: string | null
          resolved_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          requested_at?: string
          resolved_at?: string | null
          resolved_by?: string | null
          user_id: string
        }
        Update: {
          id?: string
          requested_at?: string
          resolved_at?: string | null
          resolved_by?: string | null
          user_id?: string
        }
        Relationships: []
      }
      exercise_load_history: {
        Row: {
          exercise_name: string
          id: string
          load_date: string
          load_value: string
          plan_id: string
          recorded_at: string
          seq: number
          user_id: string
          workout_day: string
        }
        ComputedFields: never
        Insert: {
          exercise_name: string
          id?: string
          load_date: string
          load_value: string
          plan_id: string
          recorded_at?: string
          seq?: never
          user_id: string
          workout_day: string
        }
        Update: {
          exercise_name?: string
          id?: string
          load_date?: string
          load_value?: string
          plan_id?: string
          recorded_at?: string
          seq?: never
          user_id?: string
          workout_day?: string
        }
        Relationships: [
          {
            foreignKeyName: "exercise_load_history_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "workout_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      exercise_loads: {
        Row: {
          created_at: string
          exercise_name: string
          id: string
          load_value: string
          updated_at: string
          user_id: string
          workout_day: string
          workout_plan_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          exercise_name: string
          id?: string
          load_value: string
          updated_at?: string
          user_id: string
          workout_day: string
          workout_plan_id: string
        }
        Update: {
          created_at?: string
          exercise_name?: string
          id?: string
          load_value?: string
          updated_at?: string
          user_id?: string
          workout_day?: string
          workout_plan_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "exercise_loads_workout_plan_id_fkey"
            columns: ["workout_plan_id"]
            isOneToOne: false
            referencedRelation: "workout_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      exercises: {
        Row: {
          created_at: string
          equipment: string | null
          force_vector: string | null
          id: string
          joint_action: string | null
          joint_type: string | null
          kinetic_chain: string | null
          movement_pattern: string | null
          muscle_group: string
          name: string
          training_level: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          equipment?: string | null
          force_vector?: string | null
          id?: string
          joint_action?: string | null
          joint_type?: string | null
          kinetic_chain?: string | null
          movement_pattern?: string | null
          muscle_group: string
          name: string
          training_level: string
        }
        Update: {
          created_at?: string
          equipment?: string | null
          force_vector?: string | null
          id?: string
          joint_action?: string | null
          joint_type?: string | null
          kinetic_chain?: string | null
          movement_pattern?: string | null
          muscle_group?: string
          name?: string
          training_level?: string
        }
        Relationships: []
      }
      health_clearances: {
        Row: {
          decided_at: string
          decided_by: string
          decision: string
          id: string
          note: string | null
          par_q_id: string
          seq: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          decided_at?: string
          decided_by: string
          decision: string
          id?: string
          note?: string | null
          par_q_id: string
          seq?: never
          user_id: string
        }
        Update: {
          decided_at?: string
          decided_by?: string
          decision?: string
          id?: string
          note?: string | null
          par_q_id?: string
          seq?: never
          user_id?: string
        }
        Relationships: []
      }
      learning_context_logs: {
        Row: {
          actual_frequency: number | null
          adjustments_applied: boolean | null
          avg_rpe: number | null
          avg_session_duration: number | null
          blocked_reason: string | null
          completion_rate: number | null
          confidence_score: number | null
          cooldown_active: boolean | null
          created_at: string
          deload_recommended: boolean | null
          id: string
          intensity_shift: string | null
          planned_frequency: number | null
          prompt_context: string | null
          raw_context: Json | null
          rpe_std_dev: number | null
          sessions_analyzed: number
          user_id: string
          volume_multiplier: number | null
          workout_plan_id: string | null
        }
        ComputedFields: never
        Insert: {
          actual_frequency?: number | null
          adjustments_applied?: boolean | null
          avg_rpe?: number | null
          avg_session_duration?: number | null
          blocked_reason?: string | null
          completion_rate?: number | null
          confidence_score?: number | null
          cooldown_active?: boolean | null
          created_at?: string
          deload_recommended?: boolean | null
          id?: string
          intensity_shift?: string | null
          planned_frequency?: number | null
          prompt_context?: string | null
          raw_context?: Json | null
          rpe_std_dev?: number | null
          sessions_analyzed?: number
          user_id: string
          volume_multiplier?: number | null
          workout_plan_id?: string | null
        }
        Update: {
          actual_frequency?: number | null
          adjustments_applied?: boolean | null
          avg_rpe?: number | null
          avg_session_duration?: number | null
          blocked_reason?: string | null
          completion_rate?: number | null
          confidence_score?: number | null
          cooldown_active?: boolean | null
          created_at?: string
          deload_recommended?: boolean | null
          id?: string
          intensity_shift?: string | null
          planned_frequency?: number | null
          prompt_context?: string | null
          raw_context?: Json | null
          rpe_std_dev?: number | null
          sessions_analyzed?: number
          user_id?: string
          volume_multiplier?: number | null
          workout_plan_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "learning_context_logs_workout_plan_id_fkey"
            columns: ["workout_plan_id"]
            isOneToOne: false
            referencedRelation: "workout_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      legacy_accounts: {
        Row: {
          created_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          user_id?: string
        }
        Relationships: []
      }
      notification_preferences: {
        Row: {
          achievement_alerts: boolean
          created_at: string
          id: string
          reminder_time: string
          streak_warnings: boolean
          updated_at: string
          user_id: string
          workout_reminders: boolean
        }
        ComputedFields: never
        Insert: {
          achievement_alerts?: boolean
          created_at?: string
          id?: string
          reminder_time?: string
          streak_warnings?: boolean
          updated_at?: string
          user_id: string
          workout_reminders?: boolean
        }
        Update: {
          achievement_alerts?: boolean
          created_at?: string
          id?: string
          reminder_time?: string
          streak_warnings?: boolean
          updated_at?: string
          user_id?: string
          workout_reminders?: boolean
        }
        Relationships: []
      }
      notifications: {
        Row: {
          body: string
          created_at: string
          data: Json | null
          id: string
          read: boolean
          title: string
          type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          data?: Json | null
          id?: string
          read?: boolean
          title: string
          type?: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          data?: Json | null
          id?: string
          read?: boolean
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      par_q_responses: {
        Row: {
          answers: NonNullable<Json>
          any_yes: boolean
          id: string
          seq: number
          submitted_at: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          answers?: NonNullable<Json>
          any_yes?: boolean
          id?: string
          seq?: never
          submitted_at?: string
          user_id: string
          version: number
        }
        Update: {
          answers?: NonNullable<Json>
          any_yes?: boolean
          id?: string
          seq?: never
          submitted_at?: string
          user_id?: string
          version?: number
        }
        Relationships: []
      }
      plan_approvals: {
        Row: {
          access_id: string | null
          anamnese: Json | null
          approved_at: string
          approver_cref: string | null
          approver_id: string
          approver_name: string | null
          clearance_id: string | null
          consent_id: string | null
          id: string
          kind: string
          loads: Json | null
          modality: string | null
          model: string | null
          objective: string | null
          par_q: Json | null
          par_q_id: string | null
          plan_data: NonNullable<Json>
          plan_id: string
          rules_version: string | null
          seq: number
          student_notes: string | null
          trainer_note: string | null
          user_id: string
          valid_until: string | null
        }
        ComputedFields: never
        Insert: {
          access_id?: string | null
          anamnese?: Json | null
          approved_at?: string
          approver_cref?: string | null
          approver_id: string
          approver_name?: string | null
          clearance_id?: string | null
          consent_id?: string | null
          id?: string
          kind: string
          loads?: Json | null
          modality?: string | null
          model?: string | null
          objective?: string | null
          par_q?: Json | null
          par_q_id?: string | null
          plan_data: NonNullable<Json>
          plan_id: string
          rules_version?: string | null
          seq?: never
          student_notes?: string | null
          trainer_note?: string | null
          user_id: string
          valid_until?: string | null
        }
        Update: {
          access_id?: string | null
          anamnese?: Json | null
          approved_at?: string
          approver_cref?: string | null
          approver_id?: string
          approver_name?: string | null
          clearance_id?: string | null
          consent_id?: string | null
          id?: string
          kind?: string
          loads?: Json | null
          modality?: string | null
          model?: string | null
          objective?: string | null
          par_q?: Json | null
          par_q_id?: string | null
          plan_data?: NonNullable<Json>
          plan_id?: string
          rules_version?: string | null
          seq?: never
          student_notes?: string | null
          trainer_note?: string | null
          user_id?: string
          valid_until?: string | null
        }
        Relationships: []
      }
      premium_test_emails_backup: {
        Row: {
          backed_up_at: string
          email: string | null
          had_subscription: boolean | null
          previous_current_period_end: string | null
          previous_current_period_start: string | null
          previous_plan_type: string | null
          previous_status: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          backed_up_at?: string
          email?: string | null
          had_subscription?: boolean | null
          previous_current_period_end?: string | null
          previous_current_period_start?: string | null
          previous_plan_type?: string | null
          previous_status?: string | null
          user_id?: string | null
        }
        Update: {
          backed_up_at?: string
          email?: string | null
          had_subscription?: boolean | null
          previous_current_period_end?: string | null
          previous_current_period_start?: string | null
          previous_plan_type?: string | null
          previous_status?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      prescription_feedback: {
        Row: {
          completed_sets: number
          created_at: string
          difficulty_rating: string | null
          exercise_name: string
          exercise_rpe: number | null
          id: string
          load_used: string | null
          notes: string | null
          prescribed_reps: string | null
          prescribed_sets: number
          updated_at: string
          user_id: string
          workout_day: string
          workout_plan_id: string | null
          workout_session_id: string | null
        }
        ComputedFields: never
        Insert: {
          completed_sets?: number
          created_at?: string
          difficulty_rating?: string | null
          exercise_name: string
          exercise_rpe?: number | null
          id?: string
          load_used?: string | null
          notes?: string | null
          prescribed_reps?: string | null
          prescribed_sets: number
          updated_at?: string
          user_id: string
          workout_day: string
          workout_plan_id?: string | null
          workout_session_id?: string | null
        }
        Update: {
          completed_sets?: number
          created_at?: string
          difficulty_rating?: string | null
          exercise_name?: string
          exercise_rpe?: number | null
          id?: string
          load_used?: string | null
          notes?: string | null
          prescribed_reps?: string | null
          prescribed_sets?: number
          updated_at?: string
          user_id?: string
          workout_day?: string
          workout_plan_id?: string | null
          workout_session_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "prescription_feedback_workout_plan_id_fkey"
            columns: ["workout_plan_id"]
            isOneToOne: false
            referencedRelation: "workout_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prescription_feedback_workout_session_id_fkey"
            columns: ["workout_session_id"]
            isOneToOne: false
            referencedRelation: "workout_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          age: number | null
          avatar_url: string | null
          birth_date: string | null
          created_at: string
          gender: string | null
          height: number | null
          id: string
          name: string
          privacy_accepted_at: string | null
          terms_accepted_at: string | null
          terms_version: string | null
          updated_at: string
          user_id: string
          weight: number | null
        }
        ComputedFields: never
        Insert: {
          age?: number | null
          avatar_url?: string | null
          birth_date?: string | null
          created_at?: string
          gender?: string | null
          height?: number | null
          id?: string
          name: string
          privacy_accepted_at?: string | null
          terms_accepted_at?: string | null
          terms_version?: string | null
          updated_at?: string
          user_id: string
          weight?: number | null
        }
        Update: {
          age?: number | null
          avatar_url?: string | null
          birth_date?: string | null
          created_at?: string
          gender?: string | null
          height?: number | null
          id?: string
          name?: string
          privacy_accepted_at?: string | null
          terms_accepted_at?: string | null
          terms_version?: string | null
          updated_at?: string
          user_id?: string
          weight?: number | null
        }
        Relationships: []
      }
      program_access: {
        Row: {
          created_at: string
          delivered_at: string | null
          email: string
          expires_at: string | null
          id: string
          order_ref: string
          records_deleted_at: string | null
          released_by: string | null
          revoke_reason: string | null
          revoked_at: string | null
          seq: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delivered_at?: string | null
          email: string
          expires_at?: string | null
          id?: string
          order_ref: string
          records_deleted_at?: string | null
          released_by?: string | null
          revoke_reason?: string | null
          revoked_at?: string | null
          seq?: never
          user_id: string
        }
        Update: {
          created_at?: string
          delivered_at?: string | null
          email?: string
          expires_at?: string | null
          id?: string
          order_ref?: string
          records_deleted_at?: string | null
          released_by?: string | null
          revoke_reason?: string | null
          revoked_at?: string | null
          seq?: never
          user_id?: string
        }
        Relationships: []
      }
      program_drafts: {
        Row: {
          access_id: string
          created_at: string
          input: NonNullable<Json>
          model: string
          plan_data: NonNullable<Json>
          plan_id: string
          rules_version: string
        }
        ComputedFields: never
        Insert: {
          access_id: string
          created_at?: string
          input: NonNullable<Json>
          model: string
          plan_data: NonNullable<Json>
          plan_id: string
          rules_version: string
        }
        Update: {
          access_id?: string
          created_at?: string
          input?: NonNullable<Json>
          model?: string
          plan_data?: NonNullable<Json>
          plan_id?: string
          rules_version?: string
        }
        Relationships: [
          {
            foreignKeyName: "program_drafts_access_id_fkey"
            columns: ["access_id"]
            isOneToOne: false
            referencedRelation: "program_access"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "program_drafts_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: true
            referencedRelation: "workout_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
          updated_at?: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      rate_limits: {
        Row: {
          created_at: string
          endpoint: string
          id: string
          request_count: number
          user_id: string
          window_hour: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          endpoint: string
          id?: string
          request_count?: number
          user_id: string
          window_hour: string
          window_start?: string
        }
        Update: {
          created_at?: string
          endpoint?: string
          id?: string
          request_count?: number
          user_id?: string
          window_hour?: string
          window_start?: string
        }
        Relationships: []
      }
      service_consents: {
        Row: {
          accepted_health_data: boolean
          accepted_service: boolean
          account_email: string | null
          content_hash: string
          created_at: string
          id: string
          kind: string
          seq: number
          term_version: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accepted_health_data: boolean
          accepted_service: boolean
          account_email?: string | null
          content_hash: string
          created_at?: string
          id?: string
          kind: string
          seq?: never
          term_version: string
          user_id: string
        }
        Update: {
          accepted_health_data?: boolean
          accepted_service?: boolean
          account_email?: string | null
          content_hash?: string
          created_at?: string
          id?: string
          kind?: string
          seq?: never
          term_version?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_consents_term_version_fkey"
            columns: ["term_version"]
            isOneToOne: false
            referencedRelation: "service_terms"
            referencedColumns: ["version"]
          },
        ]
      }
      service_terms: {
        Row: {
          content_hash: string
          effective_at: string
          is_current: boolean
          privacy_sections: NonNullable<Json>
          sections: NonNullable<Json>
          version: string
        }
        ComputedFields: never
        Insert: {
          content_hash: string
          effective_at: string
          is_current?: boolean
          privacy_sections: NonNullable<Json>
          sections: NonNullable<Json>
          version: string
        }
        Update: {
          content_hash?: string
          effective_at?: string
          is_current?: boolean
          privacy_sections?: NonNullable<Json>
          sections?: NonNullable<Json>
          version?: string
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          is_beta_grant: boolean
          plan_type: string
          status: string
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          is_beta_grant?: boolean
          plan_type?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          is_beta_grant?: boolean
          plan_type?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      trainer_credentials: {
        Row: {
          cref: string
          full_name: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cref: string
          full_name: string
          user_id: string
        }
        Update: {
          cref?: string
          full_name?: string
          user_id?: string
        }
        Relationships: []
      }
      user_achievements: {
        Row: {
          achievement_key: string
          id: string
          unlocked_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          achievement_key: string
          id?: string
          unlocked_at?: string
          user_id: string
        }
        Update: {
          achievement_key?: string
          id?: string
          unlocked_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_onboarding_data: {
        Row: {
          body_areas: string[] | null
          cardio_timing: string | null
          created_at: string
          exercise_types: string[] | null
          experience_level: string | null
          goal: string | null
          goals: string[] | null
          has_health_conditions: boolean | null
          health_description: string | null
          id: string
          include_cardio: boolean | null
          injury_areas: string[] | null
          injury_details: NonNullable<Json>
          session_duration: string | null
          sleep_hours: string | null
          split_preference: string | null
          stress_level: string | null
          timeframe: string | null
          training_days: string[] | null
          updated_at: string
          user_id: string
          variation_preference: string | null
        }
        ComputedFields: never
        Insert: {
          body_areas?: string[] | null
          cardio_timing?: string | null
          created_at?: string
          exercise_types?: string[] | null
          experience_level?: string | null
          goal?: string | null
          goals?: string[] | null
          has_health_conditions?: boolean | null
          health_description?: string | null
          id?: string
          include_cardio?: boolean | null
          injury_areas?: string[] | null
          injury_details?: NonNullable<Json>
          session_duration?: string | null
          sleep_hours?: string | null
          split_preference?: string | null
          stress_level?: string | null
          timeframe?: string | null
          training_days?: string[] | null
          updated_at?: string
          user_id: string
          variation_preference?: string | null
        }
        Update: {
          body_areas?: string[] | null
          cardio_timing?: string | null
          created_at?: string
          exercise_types?: string[] | null
          experience_level?: string | null
          goal?: string | null
          goals?: string[] | null
          has_health_conditions?: boolean | null
          health_description?: string | null
          id?: string
          include_cardio?: boolean | null
          injury_areas?: string[] | null
          injury_details?: NonNullable<Json>
          session_duration?: string | null
          sleep_hours?: string | null
          split_preference?: string | null
          stress_level?: string | null
          timeframe?: string | null
          training_days?: string[] | null
          updated_at?: string
          user_id?: string
          variation_preference?: string | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      user_streaks: {
        Row: {
          created_at: string
          current_streak: number
          id: string
          last_workout_date: string | null
          longest_streak: number
          streak_freezes: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_streak?: number
          id?: string
          last_workout_date?: string | null
          longest_streak?: number
          streak_freezes?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          current_streak?: number
          id?: string
          last_workout_date?: string | null
          longest_streak?: number
          streak_freezes?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      workout_plans: {
        Row: {
          access_id: string | null
          approved_by_cref: string | null
          approved_by_name: string | null
          block: number | null
          block_started_at: string | null
          block_valid_until: string | null
          created_at: string
          description: string | null
          expires_at: string | null
          id: string
          is_active: boolean | null
          periodization: string | null
          plan_data: NonNullable<Json>
          plan_name: string
          rated_at: string | null
          rating_notes: string | null
          review_status: string
          reviewed_at: string | null
          reviewed_by: string | null
          session_duration: string
          trainer_note: string | null
          user_id: string
          user_rating: number | null
          weekly_frequency: number
          assert_program_approvable: {
            cref: string
            full_name: string
            user_id: string
          } | null
        }
        ComputedFields: "assert_program_approvable"
        Insert: {
          access_id?: string | null
          approved_by_cref?: string | null
          approved_by_name?: string | null
          block?: number | null
          block_started_at?: string | null
          block_valid_until?: string | null
          created_at?: string
          description?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean | null
          periodization?: string | null
          plan_data: NonNullable<Json>
          plan_name: string
          rated_at?: string | null
          rating_notes?: string | null
          review_status?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          session_duration: string
          trainer_note?: string | null
          user_id: string
          user_rating?: number | null
          weekly_frequency: number
        }
        Update: {
          access_id?: string | null
          approved_by_cref?: string | null
          approved_by_name?: string | null
          block?: number | null
          block_started_at?: string | null
          block_valid_until?: string | null
          created_at?: string
          description?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean | null
          periodization?: string | null
          plan_data?: NonNullable<Json>
          plan_name?: string
          rated_at?: string | null
          rating_notes?: string | null
          review_status?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          session_duration?: string
          trainer_note?: string | null
          user_id?: string
          user_rating?: number | null
          weekly_frequency?: number
        }
        Relationships: [
          {
            foreignKeyName: "workout_plans_access_id_fkey"
            columns: ["access_id"]
            isOneToOne: false
            referencedRelation: "program_access"
            referencedColumns: ["id"]
          },
        ]
      }
      workout_sessions: {
        Row: {
          completed_at: string | null
          completed_sets: number
          created_at: string
          duration_minutes: number | null
          exercises_data: Json | null
          id: string
          perceived_effort: number | null
          session_notes: string | null
          started_at: string
          status: string
          total_sets: number
          user_id: string
          workout_day: string
          workout_name: string
          workout_plan_id: string | null
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          completed_sets?: number
          created_at?: string
          duration_minutes?: number | null
          exercises_data?: Json | null
          id?: string
          perceived_effort?: number | null
          session_notes?: string | null
          started_at?: string
          status?: string
          total_sets?: number
          user_id: string
          workout_day: string
          workout_name: string
          workout_plan_id?: string | null
        }
        Update: {
          completed_at?: string | null
          completed_sets?: number
          created_at?: string
          duration_minutes?: number | null
          exercises_data?: Json | null
          id?: string
          perceived_effort?: number | null
          session_notes?: string | null
          started_at?: string
          status?: string
          total_sets?: number
          user_id?: string
          workout_day?: string
          workout_name?: string
          workout_plan_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workout_sessions_workout_plan_id_fkey"
            columns: ["workout_plan_id"]
            isOneToOne: false
            referencedRelation: "workout_plans"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_service_terms: {
        Args: {
          p_accept_health_data: boolean
          p_accept_service: boolean
          p_version: string
        }
        Returns: Json
      }
      add_load_history: {
        Args: {
          p_day: string
          p_exercise: string
          p_load: string
          p_plan_id: string
          p_user_id: string
        }
        Returns: undefined
      }
      admin_approve_block2: {
        Args: { p_plan_data?: Json; p_plan_id: string; p_trainer_note?: string }
        Returns: Json
      }
      admin_approve_plan: {
        Args: { p_plan_data?: Json; p_plan_id: string; p_trainer_note?: string }
        Returns: Json
      }
      admin_data_requests: { Args: Record<PropertyKey, never>; Returns: Json }
      admin_decide_clearance: {
        Args: { p_decision: string; p_note?: string; p_par_q_id: string }
        Returns: undefined
      }
      admin_delete_student: {
        Args: { p_email: string; p_user_id: string }
        Returns: undefined
      }
      admin_plan_history: { Args: { p_user_id: string }; Returns: Json }
      admin_plan_loads: { Args: { p_plan_id: string }; Returns: Json }
      admin_plans_for_review: {
        Args: { p_include_reviewed?: boolean }
        Returns: Json
      }
      admin_program_buyers: { Args: Record<PropertyKey, never>; Returns: Json }
      admin_purge_old_records: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      admin_revoke_access: {
        Args: { p_access_id: string; p_reason: string }
        Returns: undefined
      }
      assert_program_approvable: {
        Args: {
          p_plan: Omit<
            Database["public"]["Tables"]["workout_plans"]["Row"],
            Database["public"]["Tables"]["workout_plans"]["ComputedFields"]
          >
        }
        Returns: {
          cref: string
          full_name: string
          user_id: string
        }
        SetofOptions: {
          from: "workout_plans"
          to: "trainer_credentials"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      block2_draft: { Args: { p_plan_id: string }; Returns: Json }
      check_rate_limit: {
        Args: {
          p_endpoint: string
          p_max_requests?: number
          p_user_id: string
          p_window_hours?: number
        }
        Returns: {
          allowed: boolean
          current_count: number
          remaining: number
          reset_at: string
        }[]
      }
      cleanup_old_rate_limits: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      current_consent_id: { Args: { p_user_id: string }; Returns: string }
      current_program_access: {
        Args: { p_user_id: string }
        Returns: {
          created_at: string
          delivered_at: string | null
          email: string
          expires_at: string | null
          id: string
          order_ref: string
          records_deleted_at: string | null
          released_by: string | null
          revoke_reason: string | null
          revoked_at: string | null
          seq: number
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "program_access"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_plan_reviewer: { Args: Record<PropertyKey, never>; Returns: boolean }
      lock_student: { Args: { p_user_id: string }; Returns: undefined }
      my_data_export: { Args: Record<PropertyKey, never>; Returns: Json }
      my_program_status: { Args: Record<PropertyKey, never>; Returns: Json }
      par_q_state: { Args: { p_user_id: string }; Returns: string }
      program_access_is_open: {
        Args: { p_access_id: string }
        Returns: boolean
      }
      program_gate: { Args: { p_user_id: string }; Returns: string }
      program_generation_check: { Args: { p_user_id: string }; Returns: Json }
      purge_old_records: { Args: Record<PropertyKey, never>; Returns: number }
      record_plan_approval: {
        Args: { p_kind: string; p_plan_id: string }
        Returns: undefined
      }
      release_find_account: {
        Args: { p_email: string; p_order_ref: string }
        Returns: Json
      }
      release_program_access: {
        Args: {
          p_email: string
          p_order_ref: string
          p_released_by: string
          p_user_id: string
        }
        Returns: Json
      }
      replace_active_plan: {
        Args: {
          p_description?: string
          p_expires_at?: string
          p_periodization?: string
          p_plan_data?: Json
          p_plan_name: string
          p_session_duration?: string
          p_weekly_frequency?: number
        }
        Returns: Json
      }
      request_block2_review: {
        Args: { p_notes?: string; p_plan_id: string }
        Returns: Json
      }
      request_data_deletion: { Args: Record<PropertyKey, never>; Returns: Json }
      require_trainer: { Args: Record<PropertyKey, never>; Returns: undefined }
      save_program_draft: {
        Args: {
          p_input: Json
          p_model: string
          p_plan: Json
          p_rules_version: string
          p_user_id: string
        }
        Returns: Json
      }
      uses_program: { Args: { p_user_id: string }; Returns: boolean }
      withdraw_service_consent: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      without_weeks_5_to_8: { Args: { p_plan_data: Json }; Returns: Json }
    }
    Enums: {
      app_role: "admin" | "moderator" | "user"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "moderator", "user"],
    },
  },
} as const
