// Journal note updates: chart_reviews has user_notes, not entryPrice etc.
// Frontend previously sent whole review objects to Supabase, causing schema-cache errors.
export function sanitizeJournalNoteUpdate(body = {}) {
  const raw = body?.user_notes ?? body?.userNotes ?? body?.notes ?? body?.note ?? "";
  return { user_notes: String(raw ?? "").slice(0, 5000) || null };
}
export function plainJournalError(error) {
  return "Your notes could not be saved. Please try again.";
}
