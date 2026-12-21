import '../widgets/ui_kit.dart';

/// Maps a ledger `type` string to its presentation kind so Home, History and
/// detail screens render consistent icons/colours.
AppTxKind ledgerTxKind(String type) => switch (type) {
      'EARN' => AppTxKind.earn,
      'REDEEM' => AppTxKind.redeem,
      'EXPIRE' => AppTxKind.expire,
      _ => AppTxKind.adjust,
    };

/// `12/05/2026` style date for compact rows.
String formatDayMonthYear(String iso) {
  final date = DateTime.tryParse(iso);
  if (date == null) return iso;
  final local = date.toLocal();
  return '${local.day.toString().padLeft(2, '0')}/'
      '${local.month.toString().padLeft(2, '0')}/'
      '${local.year}';
}

/// `12 May · 14:05` style stamp for timelines and notification cards.
String formatShortDateTime(String iso) {
  final date = DateTime.tryParse(iso);
  if (date == null) return iso;
  final local = date.toLocal();
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  final hour = local.hour.toString().padLeft(2, '0');
  final minute = local.minute.toString().padLeft(2, '0');
  return '${local.day} ${months[local.month - 1]} · $hour:$minute';
}
