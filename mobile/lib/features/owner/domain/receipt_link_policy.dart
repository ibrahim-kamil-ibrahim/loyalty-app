/// Result of inspecting a receipt link stored with a payment.
class ReceiptLinkInspection {
  const ReceiptLinkInspection({
    required this.rawUrl,
    this.uri,
    this.host,
    this.port,
    this.isHttps = false,
    this.isOfficial = false,
    this.domainStart,
    this.domainEnd,
  });

  final String rawUrl;
  final Uri? uri;
  final String? host;
  final int? port;
  final bool isHttps;

  /// True only for HTTPS links whose exact host and effective port match the
  /// mobile official receipt host list below.
  final bool isOfficial;

  /// Character range of the host inside [rawUrl] for highlighting the domain.
  final int? domainStart;
  final int? domainEnd;

  bool get hasLink => rawUrl.isNotEmpty;
  bool get canOpen => isOfficial;
  bool get hasDomainRange =>
      domainStart != null &&
      domainEnd != null &&
      domainStart! >= 0 &&
      domainEnd! > domainStart! &&
      domainEnd! <= rawUrl.length;
}

/// Mobile-only safe-open policy for receipt links.
///
/// This list is intentionally independent from the backend receipt-fetch /
/// auto-verify configuration and from a payment's verification outcome. It only
/// decides whether the owner may explicitly open a link in the phone's external
/// browser. It never opens a link automatically and never verifies or rewards.
abstract final class ReceiptLinkPolicy {
  static const Map<String, List<int>> officialHostPorts = <String, List<int>>{
    'transactioninfo.ethiotelecom.et': <int>[443],
    'mbreciept.cbe.com.et': <int>[443],
    'receipt.ebirr.com': <int>[443],
    'awashpay.awashbank.com': <int>[8225],
    'receipt.zamzambank.com.et': <int>[443],
  };

  static final RegExp _unsafeCharacters = RegExp(r'[\u0000-\u0020\u007f<>"\\]');

  static ReceiptLinkInspection inspect(String? value) {
    final raw = value?.trim() ?? '';
    if (raw.isEmpty || raw.length > 2048 || _unsafeCharacters.hasMatch(raw)) {
      return ReceiptLinkInspection(rawUrl: raw);
    }

    final uri = Uri.tryParse(raw);
    if (uri == null || !uri.hasAuthority || uri.host.isEmpty) {
      return ReceiptLinkInspection(rawUrl: raw);
    }

    final scheme = uri.scheme.toLowerCase();
    final isHttps = scheme == 'https';
    final host = uri.host.toLowerCase();
    final port = uri.hasPort ? uri.port : (isHttps ? 443 : 80);
    final userInfo = uri.userInfo;
    final hasValidPort = port > 0 && port <= 65535;
    final isOfficial = isHttps &&
        hasValidPort &&
        userInfo.isEmpty &&
        (officialHostPorts[host]?.contains(port) ?? false);

    final range = _domainRange(raw, host);
    return ReceiptLinkInspection(
      rawUrl: raw,
      uri: uri,
      host: host,
      port: port,
      isHttps: isHttps,
      isOfficial: isOfficial,
      domainStart: range?.start,
      domainEnd: range?.end,
    );
  }

  static ({int start, int end})? _domainRange(String raw, String host) {
    final schemeSeparator = raw.indexOf('://');
    if (schemeSeparator < 0 || host.isEmpty) return null;
    final authorityStartBase = schemeSeparator + 3;
    var authorityEnd = raw.length;
    for (final separator in const <String>['/', '?', '#']) {
      final index = raw.indexOf(separator, authorityStartBase);
      if (index >= 0 && index < authorityEnd) authorityEnd = index;
    }
    var authorityStart = authorityStartBase;
    if (authorityEnd > authorityStart) {
      final at = raw.lastIndexOf('@', authorityEnd - 1);
      if (at >= authorityStart) authorityStart = at + 1;
    }
    final authority = raw.substring(authorityStart, authorityEnd).toLowerCase();
    final offset = authority.indexOf(host.toLowerCase());
    if (offset < 0) return null;
    final start = authorityStart + offset;
    return (start: start, end: start + host.length);
  }
}
