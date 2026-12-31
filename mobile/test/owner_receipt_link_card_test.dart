import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/presentation/widgets/owner_receipt_link_card.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';

Future<void> _pumpCard(
  WidgetTester tester, {
  required String receiptUrl,
  ReceiptLinkOpener? openUrl,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      locale: const Locale('en'),
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Scaffold(
        body: SingleChildScrollView(
          child: OwnerReceiptLinkCard(
            receiptUrl: receiptUrl,
            openUrl: openUrl,
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('shows the full official link, highlights the domain and opens only on tap',
      (tester) async {
    const url = 'https://mbreciept.cbe.com.et:443/v2-TESTTOKEN?ref=FT123456';
    var calls = 0;
    Uri? openedUri;
    await _pumpCard(
      tester,
      receiptUrl: url,
      openUrl: (uri) async {
        calls += 1;
        openedUri = uri;
        return true;
      },
    );

    expect(calls, 0);
    expect(find.text('Receipt link'), findsOneWidget);
    final urlText = tester.widget<Text>(
      find.byKey(const ValueKey('owner-receipt-link-url')),
    );
    expect(urlText.textSpan?.toPlainText(), url);
    final spans = (urlText.textSpan as TextSpan).children!.cast<TextSpan>();
    expect(
      spans.any(
        (span) =>
            span.text == 'mbreciept.cbe.com.et' &&
            span.style?.fontWeight == FontWeight.w800,
      ),
      isTrue,
    );

    final button = tester.widget<FilledButton>(
      find.byKey(const ValueKey('owner-receipt-open-button')),
    );
    expect(button.onPressed, isNotNull);
    expect(find.textContaining('cannot be opened'), findsNothing);

    await tester.tap(find.byKey(const ValueKey('owner-receipt-open-button')));
    await tester.pump();
    expect(calls, 1);
    expect(openedUri, Uri.parse(url));
  });

  testWidgets('shows a warning and disables Open receipt for a look-alike domain',
      (tester) async {
    var calls = 0;
    await _pumpCard(
      tester,
      receiptUrl: 'https://transactioninfo.ethiotelecom.et.evil.test/receipt/1',
      openUrl: (_) async {
        calls += 1;
        return true;
      },
    );

    expect(find.text('Receipt link'), findsOneWidget);
    expect(
      find.text(
        'This link is not a known official bank receipt address. It cannot be opened from WAFA.',
      ),
      findsOneWidget,
    );
    final button = tester.widget<FilledButton>(
      find.byKey(const ValueKey('owner-receipt-open-button')),
    );
    expect(button.onPressed, isNull);
    await tester.tap(find.byKey(const ValueKey('owner-receipt-open-button')));
    await tester.pump();
    expect(calls, 0);
  });

  testWidgets('parses receiptUrl from the payment response model', (tester) async {
    final payment = PaymentItem.fromJson({
      'id': 'p1',
      'businessId': 'biz-1',
      'providerId': 'cbe',
      'providerName': 'CBE',
      'senderId': 'CBE',
      'amountEtb': '100.00',
      'transactionAt': '2026-12-30T10:00:00.000Z',
      'receivedAt': '2026-12-30T10:00:00.000Z',
      'status': 'PENDING',
      'verificationStatus': 'UNVERIFIED',
      'matchStatus': 'UNMATCHED',
      'rewardStatus': 'NOT_PROCESSED',
      'coinsAwarded': 0,
      'receiptUrl': 'https://mbreciept.cbe.com.et/v2-TESTTOKEN',
      'createdAt': '2026-12-30T10:00:00.000Z',
      'updatedAt': '2026-12-30T10:00:00.000Z',
    });
    expect(payment.receiptUrl, 'https://mbreciept.cbe.com.et/v2-TESTTOKEN');
  });
}
