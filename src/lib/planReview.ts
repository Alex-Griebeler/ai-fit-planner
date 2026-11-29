/** Plano gerado pela IA que ainda não foi aprovado pelo treinador. */
export function isPlanPendingReview(plan: { review_status?: string | null } | null | undefined): boolean {
  return plan?.review_status === 'pending_review';
}
