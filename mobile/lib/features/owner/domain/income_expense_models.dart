class IncomeExpenseAccount {
  const IncomeExpenseAccount({
    required this.id,
    required this.scope,
    required this.name,
    this.businessId,
  });

  final String id;
  final String scope; // PERSONAL | BUSINESS
  final String name;
  final String? businessId;

  bool get isPersonal => scope == 'PERSONAL';

  factory IncomeExpenseAccount.fromJson(Map<String, dynamic> json) => IncomeExpenseAccount(
        id: json['id'] as String,
        scope: json['scope'] as String? ?? 'PERSONAL',
        name: json['name'] as String? ?? '',
        businessId: json['businessId'] as String?,
      );
}

class IncomeExpenseEntry {
  const IncomeExpenseEntry({
    required this.id,
    required this.accountId,
    required this.type,
    required this.amountEtb,
    required this.category,
    this.note,
    required this.entryDate,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String accountId;
  final String type; // INCOME | EXPENSE
  final String amountEtb;
  final String category;
  final String? note;
  final String entryDate; // YYYY-MM-DD (Africa/Addis_Ababa)
  final String createdAt;
  final String updatedAt;

  bool get isIncome => type == 'INCOME';

  factory IncomeExpenseEntry.fromJson(Map<String, dynamic> json) => IncomeExpenseEntry(
        id: json['id'] as String,
        accountId: json['accountId'] as String? ?? '',
        type: json['type'] as String? ?? 'EXPENSE',
        amountEtb: (json['amountEtb'] ?? '0.00').toString(),
        category: json['category'] as String? ?? '',
        note: json['note'] as String?,
        entryDate: json['entryDate'] as String? ?? '',
        createdAt: json['createdAt'] as String? ?? '',
        updatedAt: json['updatedAt'] as String? ?? '',
      );
}

class IncomeExpenseCategorySummary {
  const IncomeExpenseCategorySummary({
    required this.type,
    required this.category,
    required this.totalEtb,
    required this.count,
  });

  final String type;
  final String category;
  final String totalEtb;
  final int count;

  factory IncomeExpenseCategorySummary.fromJson(Map<String, dynamic> json) =>
      IncomeExpenseCategorySummary(
        type: json['type'] as String? ?? 'EXPENSE',
        category: json['category'] as String? ?? '',
        totalEtb: (json['totalEtb'] ?? '0.00').toString(),
        count: (json['count'] as num?)?.toInt() ?? 0,
      );
}

class IncomeExpenseSummary {
  const IncomeExpenseSummary({
    required this.accountId,
    required this.month,
    required this.incomeEtb,
    required this.expenseEtb,
    required this.netEtb,
    required this.categories,
  });

  final String accountId;
  final String month;
  final String incomeEtb;
  final String expenseEtb;
  final String netEtb;
  final List<IncomeExpenseCategorySummary> categories;

  factory IncomeExpenseSummary.fromJson(Map<String, dynamic> json) => IncomeExpenseSummary(
        accountId: json['accountId'] as String? ?? '',
        month: json['month'] as String? ?? '',
        incomeEtb: (json['incomeEtb'] ?? '0.00').toString(),
        expenseEtb: (json['expenseEtb'] ?? '0.00').toString(),
        netEtb: (json['netEtb'] ?? '0.00').toString(),
        categories: ((json['categories'] as List<dynamic>?) ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(IncomeExpenseCategorySummary.fromJson)
            .toList(growable: false),
      );
}

class IncomeExpenseHistoryItem {
  const IncomeExpenseHistoryItem({
    required this.id,
    required this.entryId,
    required this.action,
    required this.snapshot,
    required this.createdAt,
  });

  final String id;
  final String entryId;
  final String action;
  final Map<String, dynamic> snapshot;
  final String createdAt;

  factory IncomeExpenseHistoryItem.fromJson(Map<String, dynamic> json) =>
      IncomeExpenseHistoryItem(
        id: json['id'] as String,
        entryId: json['entryId'] as String? ?? '',
        action: json['action'] as String? ?? '',
        snapshot: (json['snapshot'] as Map?)?.cast<String, dynamic>() ?? const {},
        createdAt: json['createdAt'] as String? ?? '',
      );
}
