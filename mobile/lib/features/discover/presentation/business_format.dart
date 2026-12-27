import '../../../l10n/generated/app_localizations.dart';
import '../domain/business.dart';

/// Formats rule numbers without trailing `.0` (100.00 -> "100", 1.50 -> "1.5").
String formatRuleNumber(double value) {
  if (value == value.roundToDouble()) return value.toInt().toString();
  final fixed = value.toStringAsFixed(2);
  return fixed.replaceFirst(RegExp(r'0+$'), '').replaceFirst(RegExp(r'\.$'), '');
}

/// Localized label for a canonical category slug.
String businessCategoryLabel(AppLocalizations l10n, String? categoryKey) {
  return switch (categoryKey) {
    'hotel' => l10n.categoryHotel,
    'restaurant' => l10n.categoryRestaurant,
    'cafe' => l10n.categoryCafe,
    'shop' => l10n.categoryShop,
    _ => l10n.categoryOther,
  };
}

/// Plain-language lines describing a business coin rule.
List<String> coinRuleLines(AppLocalizations l10n, CoinRule rule) {
  final lines = <String>[
    l10n.coinRuleEtbPerCoin(formatRuleNumber(rule.etbPerCoin)),
    l10n.coinRuleBonus(formatRuleNumber(rule.bonusMultiplier)),
    if (rule.minPurchaseEtb != null && rule.minPurchaseEtb! > 0)
      l10n.coinRuleMinPurchase(formatRuleNumber(rule.minPurchaseEtb!))
    else
      l10n.coinRuleNoMinPurchase,
    if (rule.dailyLimitPerCustomer > 0)
      l10n.coinRuleDailyLimit(rule.dailyLimitPerCustomer)
    else
      l10n.coinRuleNoDailyLimit,
    if (rule.maxCoinsPerTransaction != null && rule.maxCoinsPerTransaction! > 0)
      l10n.coinRuleMaxPerTransaction(rule.maxCoinsPerTransaction!)
    else
      l10n.coinRuleNoMaxPerTransaction,
    if (rule.maxWalletBalance != null && rule.maxWalletBalance! > 0)
      l10n.coinRuleMaxWalletBalance(rule.maxWalletBalance!),
    if (rule.joinBonusCoins > 0)
      l10n.coinRuleJoinBonus(rule.joinBonusCoins)
    else
      l10n.coinRuleNoJoinBonus,
    if (rule.redeemActivationCoins != null && rule.redeemActivationCoins! > 0)
      l10n.coinRuleRedeemRequirement(rule.redeemActivationCoins!)
    else
      l10n.coinRuleNoRedeemRequirement,
    if (rule.coinExpiryDays > 0)
      l10n.coinRuleExpiry(rule.coinExpiryDays)
    else
      l10n.coinRuleNoExpiry,
  ];
  return lines;
}

/// One-line coin rule summary shown on discovery cards.
String coinRuleShortSummary(AppLocalizations l10n, CoinRule rule) =>
    l10n.discoverCoinRuleShort(formatRuleNumber(rule.etbPerCoin));

/// Lowest active service price in coins (or "no active services").
String discoverServicesSummary(AppLocalizations l10n, Business business) {
  if (business.services.isEmpty) return l10n.discoverNoActiveServices;
  var cheapest = business.services.first.priceCoins;
  for (final service in business.services.skip(1)) {
    if (service.priceCoins < cheapest) cheapest = service.priceCoins;
  }
  return l10n.discoverFromCoins(cheapest);
}
