/**
 * Troca de exercício feita pelo treinador na revisão do plano.
 *
 * Regra: quando o nome muda, tudo o que descrevia o exercício antigo
 * (orientação, alternativas, equipamento, grupo muscular) deixa de valer.
 * Se o nome novo está no catálogo, equipamento e grupo vêm do catálogo.
 * Se é texto livre, fica o equipamento que o treinador digitou (ou vazio)
 * e o grupo muscular é apagado.
 */

export interface CatalogExercise {
  name: string;
  equipment: string | null;
  muscle_group: string;
  joint_type: string | null;
}

export interface EditableExercise {
  name: string;
  equipment: string;
}

export function normalizeExerciseName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function findInCatalog(name: string, catalog: CatalogExercise[]): CatalogExercise | null {
  const key = normalizeExerciseName(name);
  if (!key) return null;
  return catalog.find((c) => normalizeExerciseName(c.name) === key) ?? null;
}

export function wasRenamed(name: string, originalName: string): boolean {
  return normalizeExerciseName(name) !== normalizeExerciseName(originalName);
}

function isFreeText(name: string, originalName: string, catalog: CatalogExercise[]): boolean {
  return wasRenamed(name, originalName) && !findInCatalog(name, catalog);
}

/**
 * Aplica a digitação do nome na tela. O equipamento acompanha o nome:
 * volta ao original se o nome voltar, vem do catálogo se o nome estiver lá,
 * e começa vazio quando vira texto livre (o treinador pode preencher).
 */
export function applyNameChange<T extends EditableExercise>(
  exercise: T,
  newName: string,
  originalName: string,
  originalEquipment: string | undefined,
  catalog: CatalogExercise[],
): T {
  if (!wasRenamed(newName, originalName)) {
    return { ...exercise, name: newName, equipment: originalEquipment ?? '' };
  }
  const match = findInCatalog(newName, catalog);
  if (match) return { ...exercise, name: newName, equipment: match.equipment ?? '' };
  const keepTyped = isFreeText(exercise.name, originalName, catalog);
  return { ...exercise, name: newName, equipment: keepTyped ? exercise.equipment : '' };
}

/**
 * Devolve o exercício pronto para gravar.
 * `originalName` é o nome que o exercício tinha quando o plano foi aberto.
 */
export function finalizeExercise<T extends EditableExercise>(
  exercise: T,
  originalName: string,
  originalEquipment: string | undefined,
  catalog: CatalogExercise[],
): T {
  const name = exercise.name.replace(/\s+/g, ' ').trim();
  if (!wasRenamed(name, originalName)) {
    return { ...exercise, name: originalName, equipment: originalEquipment };
  }

  const next: Record<string, unknown> = { ...(exercise as unknown as Record<string, unknown>) };
  delete next.notes;
  delete next.alternatives;
  delete next.isCompound;
  delete next.method;

  const match = findInCatalog(name, catalog);
  if (match) {
    next.name = match.name;
    next.equipment = match.equipment ?? '';
    next.muscleGroup = match.muscle_group;
    if (match.joint_type) next.isCompound = match.joint_type === 'Multiarticular';
    return next as unknown as T;
  }

  next.name = name;
  next.equipment = String(exercise.equipment ?? '').trim();
  delete next.muscleGroup;
  return next as unknown as T;
}
