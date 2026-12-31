/// OCR can confuse visually similar characters in transaction references,
/// especially letter O and digit 0. Never silently rewrite a reference: return
/// the exact extracted value plus a suggested alternative for owner/user
/// confirmation.
class ReferenceAmbiguity {
  const ReferenceAmbiguity({
    required this.raw,
    required this.suggestion,
    required this.reason,
  });

  /// Exact normalized reference as read/extracted (uppercase, unchanged chars).
  final String raw;

  /// Candidate reference with visually confusable letter O replaced by zero.
  /// This is only a suggestion and must never be submitted without confirmation.
  final String suggestion;

  /// Stable reason code for audit/UI.
  final String reason;

  bool get hasSuggestion => suggestion != raw;
}

/// Detects a possible OCR O/0 ambiguity in a transaction reference.
///
/// It never mutates or substitutes the reference itself. Callers must ask the
/// user to confirm whether [ReferenceAmbiguity.raw] or
/// [ReferenceAmbiguity.suggestion] is correct.
ReferenceAmbiguity? analyzeReferenceAmbiguity(
  String? reference, {
  String? providerId,
}) {
  final raw = reference?.trim().toUpperCase();
  if (raw == null || raw.isEmpty) return null;
  if (!raw.contains('O')) return null;
  if (!RegExp(r'\d').hasMatch(raw)) return null;
  final suggestion = raw.replaceAll('O', '0');
  if (suggestion == raw) return null;
  return ReferenceAmbiguity(
    raw: raw,
    suggestion: suggestion,
    reason: providerId == 'cbe'
        ? 'CBE_REFERENCE_O_ZERO_AMBIGUITY'
        : 'OCR_REFERENCE_O_ZERO_AMBIGUITY',
  );
}
