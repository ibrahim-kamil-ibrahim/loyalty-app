import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/core/utils/phone.dart';

void main() {
  group('normalizePhone', () {
    test('keeps E.164 numbers', () {
      expect(normalizePhone('+251911123456'), '+251911123456');
    });

    test('adds the country code to local formats', () {
      expect(normalizePhone('0911123456'), '+251911123456');
      expect(normalizePhone('911123456'), '+251911123456');
      expect(normalizePhone('251911123456'), '+251911123456');
    });

    test('strips spaces and dashes', () {
      expect(normalizePhone('+251 911 123 456'), '+251911123456');
      expect(normalizePhone('0911-123-456'), '+251911123456');
    });

    test('validates the Ethiopian mobile shape', () {
      expect(ethiopianPhonePattern.hasMatch(normalizePhone('0911123456')), isTrue);
      expect(ethiopianPhonePattern.hasMatch(normalizePhone('12345')), isFalse);
      expect(ethiopianPhonePattern.hasMatch(''), isFalse);
    });
  });
}
