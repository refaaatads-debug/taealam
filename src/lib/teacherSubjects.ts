/**
 * Teachers teach ONE subject, the same rule the mobile app enforces.
 * Selecting a subject replaces the current choice; selecting it again clears it.
 */
export function toggleTeacherSubjectSelection(
  selectedSubjectIds: string[],
  subjectId: string,
): string[] {
  return selectedSubjectIds.includes(subjectId) ? [] : [subjectId];
}
