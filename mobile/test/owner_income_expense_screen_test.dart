import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/core/localization/fallback_localizations.dart';
import 'package:loyalty/features/owner/data/income_expense_api.dart';
import 'package:loyalty/features/owner/domain/income_expense_models.dart';
import 'package:loyalty/features/owner/domain/owner_models.dart' show Paged;
import 'package:loyalty/features/owner/presentation/owner_income_expense_screen.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';

class _FakeIncomeExpenseApi extends IncomeExpenseApi {
  _FakeIncomeExpenseApi() : super(Dio());

  @override
  Future<List<IncomeExpenseAccount>> accounts() async => const [
        IncomeExpenseAccount(id: 'personal-1', scope: 'PERSONAL', name: 'Personal'),
        IncomeExpenseAccount(
          id: 'biz-1',
          scope: 'BUSINESS',
          name: 'History Hotel',
          businessId: 'biz-1',
        ),
      ];

  @override
  Future<IncomeExpenseSummary> summary({
    required String accountId,
    required String month,
  }) async =>
      IncomeExpenseSummary(
        accountId: accountId,
        month: month,
        incomeEtb: '1000.25',
        expenseEtb: '250.00',
        netEtb: '750.25',
        categories: const [
          IncomeExpenseCategorySummary(
            type: 'INCOME',
            category: 'Sales',
            totalEtb: '1000.25',
            count: 1,
          ),
        ],
      );

  @override
  Future<Paged<IncomeExpenseEntry>> entries({
    required String accountId,
    String? month,
    String? type,
    String? category,
    String? search,
    String? cursor,
    int limit = 20,
  }) async =>
      const Paged(
        data: [
          IncomeExpenseEntry(
            id: 'entry-1',
            accountId: 'personal-1',
            type: 'INCOME',
            amountEtb: '1000.25',
            category: 'Sales',
            note: 'Morning',
            entryDate: '2026-12-30',
            createdAt: '2026-12-30T09:00:00.000Z',
            updatedAt: '2026-12-30T09:00:00.000Z',
          ),
        ],
      );
}

void main() {
  testWidgets('owner income/expense screen shows account, summary and entries', (
    tester,
  ) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          incomeExpenseApiProvider.overrideWithValue(_FakeIncomeExpenseApi()),
        ],
        child: MaterialApp(
          locale: const Locale('en'),
          supportedLocales: AppLocalizations.supportedLocales,
          localizationsDelegates: const [
            AppLocalizations.delegate,
            FallbackMaterialLocalizationsDelegate(),
            FallbackWidgetsLocalizationsDelegate(),
            FallbackCupertinoLocalizationsDelegate(),
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          home: const OwnerIncomeExpenseScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Income & Expenses'), findsOneWidget);
    expect(find.text('ETB 1,000.25'), findsWidgets);
    expect(find.text('ETB 250.00'), findsOneWidget);
    expect(find.text('ETB 750.25'), findsOneWidget);
    expect(find.text('Sales'), findsWidgets);
    expect(find.text('Morning'), findsNothing); // joined with date in subtitle
    expect(find.textContaining('Morning'), findsOneWidget);
  });
}
