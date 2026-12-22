/// Accepts `+251911123456`, `251911123456`, `0911123456` or `911123456`
/// (and the Safaricom `7…` equivalents) and returns E.164 (`+2519…`), the only
/// form the API stores.
String normalizePhone(String raw) {
  final digits = raw.replaceAll(RegExp(r'[^\d+]'), '');
  if (digits.startsWith('+251')) {
    // "+251 (0) 911 123 456" keeps the trunk 0 after the country code.
    if (digits.startsWith('+2510') && digits.length == 14) {
      return '+251${digits.substring(5)}';
    }
    return digits;
  }
  if (digits.startsWith('251')) return '+$digits';
  if (digits.startsWith('0')) return '+251${digits.substring(1)}';
  if (digits.length == 9) return '+251$digits';
  return digits;
}

final ethiopianPhonePattern = RegExp(r'^\+251[1-9]\d{8}$');

String normalizeCustomerCode(String raw) => raw.trim().toUpperCase();

final customerCodePattern = RegExp(r'^[A-Z]{2}-[A-Z]{2}\d{3}$');
