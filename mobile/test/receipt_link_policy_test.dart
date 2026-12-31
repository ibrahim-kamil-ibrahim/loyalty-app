import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/domain/receipt_link_policy.dart';

void main() {
  group('ReceiptLinkPolicy', () {
    test('allows only exact known official HTTPS host:port links', () {
      const official = <String>[
        'https://transactioninfo.ethiotelecom.et/receipt/TB12345678',
        'https://mbreciept.cbe.com.et/v2-TESTTOKEN',
        'https://mbreciept.cbe.com.et:443/v2-TESTTOKEN',
        'https://receipt.ebirr.com/kaafimf/TESTTOKEN',
        'https://receipt.ebirr.com/coopay/TESTTOKEN',
        'https://awashpay.awashbank.com:8225/-TESTTOKEN',
        'https://receipt.zamzambank.com.et/receipt/000000000',
      ];
      for (final url in official) {
        final result = ReceiptLinkPolicy.inspect(url);
        expect(result.canOpen, isTrue, reason: url);
        expect(result.isHttps, isTrue, reason: url);
        expect(result.isOfficial, isTrue, reason: url);
        expect(result.hasDomainRange, isTrue, reason: url);
        expect(
          url.substring(result.domainStart!, result.domainEnd!),
          result.host,
          reason: url,
        );
      }
    });

    test('rejects look-alike domains, userinfo, schemes and wrong ports', () {
      const rejected = <String>[
        'https://transactioninfo.ethiotelecom.et.evil.test/receipt/1',
        'https://transactioninfo.ethiotelecom.et@evil.test/receipt/1',
        'https://transactioninfo.ethiotelecom.et:444/receipt/1',
        'https://transactioninfo.ethiotelecom.et./receipt/1',
        'http://transactioninfo.ethiotelecom.et/receipt/1',
        'https://evil.test/?next=https://transactioninfo.ethiotelecom.et/receipt/1',
        'https://evil.test/transactioninfo.ethiotelecom.et/receipt/1',
        'https://receipt.ebirr.com.evil.test/kaafimf/token',
        'https://receipt.ebirr.com:8443/kaafimf/token',
        'https://awashpay.awashbank.com/receipt/token',
        'https://awashpay.awashbank.com:8226/receipt/token',
        'https://awashpay.awashbank.com:443/receipt/token',
        'https://receipt.zamzambank.com.et.evil.test/receipt/1',
        'https://sub.transactioninfo.ethiotelecom.et/receipt/1',
        'https://transactioninfo.ethiotelecom.et%2eevil.test/receipt/1',
        'https://user:pass@receipt.ebirr.com/token',
        'https://receipt.ebirr.com\\@evil.test/token',
        'javascript:alert(1)',
        'data:text/html,https://transactioninfo.ethiotelecom.et',
        'not a url',
      ];
      for (final url in rejected) {
        final result = ReceiptLinkPolicy.inspect(url);
        expect(result.canOpen, isFalse, reason: url);
        expect(result.isOfficial, isFalse, reason: url);
      }
    });

    test('highlights the real host for parseable unsafe HTTP(S) links', () {
      final result = ReceiptLinkPolicy.inspect('https://evil.example/path?x=1');
      expect(result.canOpen, isFalse);
      expect(result.hasDomainRange, isTrue);
      expect(
        result.rawUrl.substring(result.domainStart!, result.domainEnd!),
        'evil.example',
      );
    });

    test('malformed and non-HTTP links are never clickable', () {
      for (final value in ['javascript:alert(1)', '', '   ']) {
        final result = ReceiptLinkPolicy.inspect(value);
        expect(result.canOpen, isFalse);
        expect(result.uri, isNull);
        expect(result.hasDomainRange, isFalse);
      }
    });
  });
}
