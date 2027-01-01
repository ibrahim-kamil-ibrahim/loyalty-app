import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';
import '../domain/owner_models.dart';
import '../domain/payment_models.dart';

/// Typed client for the existing WAFA owner endpoints (`/api/v1/businesses/:id…`)
/// plus the new Smart Payment Rewards endpoints. Every call runs through the
/// shared Dio instance (auth interceptor + single-flight refresh).
class OwnerApi {
  OwnerApi(this._dio);

  final Dio _dio;

  String _base(String businessId) => '/api/v1/businesses/$businessId';

  Future<Map<String, dynamic>> _getMap(String path, {Map<String, dynamic>? query}) async {
    final response = await _dio.get<Map<String, dynamic>>(path, queryParameters: query);
    return response.data ?? const {};
  }

  // ------------------------------------------------------------------ dashboard

  Future<OwnerReport> report(
    String businessId, {
    String period = 'daily',
    DateTime? from,
    DateTime? to,
  }) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/reports', query: {
        'period': period,
        if (from != null) 'from': from.toUtc().toIso8601String(),
        if (to != null) 'to': to.toUtc().toIso8601String(),
      }),
    );
    return OwnerReport.fromJson(data);
  }

  Future<String> reportCsv(
    String businessId, {
    String period = 'daily',
    DateTime? from,
    DateTime? to,
  }) async {
    final response = await mapDioErrors(
      () => _dio.get<String>(
        '${_base(businessId)}/reports',
        queryParameters: {
          'period': period,
          'format': 'csv',
          if (from != null) 'from': from.toUtc().toIso8601String(),
          if (to != null) 'to': to.toUtc().toIso8601String(),
        },
        options: Options(responseType: ResponseType.plain),
      ),
    );
    return response.data ?? '';
  }

  Future<String> transactionsCsv(
    String businessId, {
    String? type,
    DateTime? from,
    DateTime? to,
  }) async {
    final response = await mapDioErrors(
      () => _dio.get<String>(
        '${_base(businessId)}/transactions',
        queryParameters: {
          'format': 'csv',
          if (type != null && type != 'ALL') 'type': type,
          if (from != null) 'from': from.toUtc().toIso8601String(),
          if (to != null) 'to': to.toUtc().toIso8601String(),
        },
        options: Options(responseType: ResponseType.plain),
      ),
    );
    return response.data ?? '';
  }

  Future<CustomerAnalytics> customerAnalytics(String businessId) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/customers/analytics'),
    );
    return CustomerAnalytics.fromJson(data);
  }

  // ------------------------------------------------------------------ business

  Future<OwnerBusiness> business(String businessId) async {
    final data = await mapDioErrors(() => _getMap(_base(businessId)));
    return OwnerBusiness.fromJson(data);
  }

  Future<OwnerBusiness> updateBusiness(String businessId, Map<String, dynamic> body) async {
    final response = await mapDioErrors(
      () => _dio.patch<Map<String, dynamic>>(_base(businessId), data: body),
    );
    return OwnerBusiness.fromJson(response.data!);
  }

  // ------------------------------------------------------------------ coin rules

  Future<List<CoinRule>> coinRules(String businessId) async {
    final response = await mapDioErrors(
      () => _dio.get<List<dynamic>>('${_base(businessId)}/coin-rules'),
    );
    return (response.data ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(CoinRule.fromJson)
        .toList(growable: false);
  }

  Future<CoinRule> createCoinRule(String businessId, Map<String, dynamic> body) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>('${_base(businessId)}/coin-rules', data: body),
    );
    return CoinRule.fromJson(response.data!);
  }

  Future<CoinRule> updateCoinRule(
    String businessId,
    String ruleId,
    Map<String, dynamic> body,
  ) async {
    final response = await mapDioErrors(
      () => _dio.patch<Map<String, dynamic>>(
        '${_base(businessId)}/coin-rules/$ruleId',
        data: body,
      ),
    );
    return CoinRule.fromJson(response.data!);
  }

  Future<void> deleteCoinRule(String businessId, String ruleId) =>
      mapDioErrors(() => _dio.delete<void>('${_base(businessId)}/coin-rules/$ruleId'));

  // ------------------------------------------------------------------ services

  Future<Paged<OwnerService>> services(
    String businessId, {
    String? cursor,
    int limit = 50,
    String? search,
  }) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/services', query: {
        'limit': limit,
        'cursor': ?cursor,
        if (search != null && search.isNotEmpty) 'search': search,
      }),
    );
    return Paged(
      data: ((data['data'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(OwnerService.fromJson)
          .toList(growable: false),
      nextCursor: data['nextCursor'] as String?,
    );
  }

  Future<OwnerService> createService(String businessId, Map<String, dynamic> body) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>('${_base(businessId)}/services', data: body),
    );
    return OwnerService.fromJson(response.data!);
  }

  Future<OwnerService> updateService(
    String businessId,
    String serviceId,
    Map<String, dynamic> body,
  ) async {
    final response = await mapDioErrors(
      () => _dio.patch<Map<String, dynamic>>(
        '${_base(businessId)}/services/$serviceId',
        data: body,
      ),
    );
    return OwnerService.fromJson(response.data!);
  }

  Future<void> deleteService(String businessId, String serviceId) =>
      mapDioErrors(() => _dio.delete<void>('${_base(businessId)}/services/$serviceId'));

  Future<OwnerService> uploadServiceImage(
    String businessId,
    String serviceId,
    String filePath,
  ) async {
    final form = FormData.fromMap({'file': await MultipartFile.fromFile(filePath)});
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/services/$serviceId/image',
        data: form,
      ),
    );
    return OwnerService.fromJson(response.data!);
  }

  // ------------------------------------------------------------------ campaigns

  Future<Paged<Campaign>> campaigns(
    String businessId, {
    String? cursor,
    int limit = 50,
    String? status,
  }) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/campaigns', query: {
        'limit': limit,
        'cursor': ?cursor,
        'status': ?status,
      }),
    );
    return Paged(
      data: ((data['data'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(Campaign.fromJson)
          .toList(growable: false),
      nextCursor: data['nextCursor'] as String?,
    );
  }

  Future<Campaign> createCampaign(String businessId, Map<String, dynamic> body) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>('${_base(businessId)}/campaigns', data: body),
    );
    return Campaign.fromJson(response.data!);
  }

  Future<Campaign> updateCampaign(
    String businessId,
    String campaignId,
    Map<String, dynamic> body,
  ) async {
    final response = await mapDioErrors(
      () => _dio.patch<Map<String, dynamic>>(
        '${_base(businessId)}/campaigns/$campaignId',
        data: body,
      ),
    );
    return Campaign.fromJson(response.data!);
  }

  Future<void> deleteCampaign(String businessId, String campaignId) =>
      mapDioErrors(() => _dio.delete<void>('${_base(businessId)}/campaigns/$campaignId'));

  // ------------------------------------------------------------------ staff

  Future<Paged<StaffMember>> staffList(
    String businessId, {
    String? cursor,
    int limit = 50,
  }) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/staff', query: {
        'limit': limit,
        'cursor': ?cursor,
      }),
    );
    return Paged(
      data: ((data['data'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(StaffMember.fromJson)
          .toList(growable: false),
      nextCursor: data['nextCursor'] as String?,
    );
  }

  Future<CreatedStaff> createStaff(String businessId, Map<String, dynamic> body) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>('${_base(businessId)}/staff', data: body),
    );
    return CreatedStaff.fromJson(response.data!);
  }

  Future<StaffMember> setStaffStatus(String businessId, String staffId, String status) async {
    final response = await mapDioErrors(
      () => _dio.patch<Map<String, dynamic>>(
        '${_base(businessId)}/staff/$staffId',
        data: {'status': status},
      ),
    );
    return StaffMember.fromJson(response.data!);
  }

  Future<String> resetStaffPassword(String businessId, String staffId) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/staff/$staffId/reset-password',
      ),
    );
    return (response.data?['temporaryPassword'] as String?) ?? '';
  }

  // ------------------------------------------------------------------ customers

  Future<Paged<OwnerCustomer>> customers(
    String businessId, {
    String? cursor,
    int limit = 20,
    String? search,
    String? status,
    String? claimed,
    String? frequency,
    String? language,
    String? smsOptOut,
    String? sort,
  }) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/customers', query: {
        'limit': limit,
        'cursor': ?cursor,
        if (search != null && search.isNotEmpty) 'search': search,
        'status': ?status,
        'claimed': ?claimed,
        'frequency': ?frequency,
        'language': ?language,
        'smsOptOut': ?smsOptOut,
        'sort': ?sort,
      }),
    );
    return Paged(
      data: ((data['data'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(OwnerCustomer.fromJson)
          .toList(growable: false),
      nextCursor: data['nextCursor'] as String?,
    );
  }

  Future<OwnerCustomer> addCustomer(String businessId, Map<String, dynamic> body) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>('${_base(businessId)}/customers', data: body),
    );
    return OwnerCustomer.fromJson(response.data!);
  }

  Future<OwnerCustomer> activateWallet(
    String businessId,
    String customerId,
    String reason,
  ) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/customers/$customerId/activate-wallet',
        data: {'reason': reason},
      ),
    );
    return OwnerCustomer.fromJson(response.data!);
  }

  Future<void> setSmsOptOut(String businessId, String customerId, bool optOut) =>
      mapDioErrors(
        () => _dio.post<void>(
          '${_base(businessId)}/customers/$customerId/sms-opt-out',
          data: {'optOut': optOut},
        ),
      );

  // ------------------------------------------------------------------ transactions

  Future<Paged<TransactionItem>> transactions(
    String businessId, {
    String? cursor,
    int limit = 20,
    String? type,
    DateTime? from,
    DateTime? to,
    String? customerId,
    String? staffId,
  }) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/transactions', query: {
        'limit': limit,
        'cursor': ?cursor,
        if (type != null && type != 'ALL') 'type': type,
        if (from != null) 'from': from.toUtc().toIso8601String(),
        if (to != null) 'to': to.toUtc().toIso8601String(),
        'customerId': ?customerId,
        'staffId': ?staffId,
      }),
    );
    return Paged(
      data: ((data['data'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(TransactionItem.fromJson)
          .toList(growable: false),
      nextCursor: data['nextCursor'] as String?,
    );
  }

  // ------------------------------------------------------------------ cards & subscription

  Future<List<PhysicalCardItem>> cards(String businessId) async {
    final response = await mapDioErrors(
      () => _dio.get<List<dynamic>>('${_base(businessId)}/cards'),
    );
    return (response.data ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(PhysicalCardItem.fromJson)
        .toList(growable: false);
  }

  Future<void> assignCard(String businessId, Map<String, dynamic> body) =>
      mapDioErrors(
        () => _dio.post<void>('${_base(businessId)}/cards/assign', data: body),
      );

  Future<void> updateCardStatus(String businessId, String cardId, String status) =>
      mapDioErrors(
        () => _dio.patch<void>(
          '${_base(businessId)}/cards/$cardId/status',
          data: {'status': status},
        ),
      );

  Future<void> updateCardAmount(String businessId, String cardId, String amountEtb) =>
      mapDioErrors(
        () => _dio.patch<void>(
          '${_base(businessId)}/cards/$cardId/amount',
          data: {'amountEtb': amountEtb},
        ),
      );

  Future<List<SubscriptionItem>> subscriptions(String businessId) async {
    final response = await mapDioErrors(
      () => _dio.get<List<dynamic>>('${_base(businessId)}/subscriptions'),
    );
    return (response.data ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(SubscriptionItem.fromJson)
        .toList(growable: false);
  }

  // ------------------------------------------------------------------ smart payments

  Future<PaymentSummary> paymentSummary(String businessId) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/payments/summary'),
    );
    return PaymentSummary.fromJson(data);
  }

  Future<PaymentPage> payments(
    String businessId, {
    String? tab,
    String? cursor,
    int limit = 20,
    String? search,
    String? providerId,
    String? evidenceStatus,
    bool? hasEvidence,
    DateTime? from,
    DateTime? to,
  }) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/payments', query: {
        'limit': limit,
        'tab': ?tab,
        'cursor': ?cursor,
        if (search != null && search.isNotEmpty) 'search': search,
        'providerId': ?providerId,
        'evidenceStatus': ?evidenceStatus,
        if (hasEvidence == true) 'hasEvidence': 'true',
        if (from != null) 'from': from.toUtc().toIso8601String(),
        if (to != null) 'to': to.toUtc().toIso8601String(),
      }),
    );
    return PaymentPage(
      data: ((data['data'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(PaymentItem.fromJson)
          .toList(growable: false),
      nextCursor: data['nextCursor'] as String?,
    );
  }

  Future<PaymentItem> payment(String businessId, String paymentId) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/payments/$paymentId'),
    );
    return PaymentItem.fromJson(data);
  }

  Future<PaymentIngestResult> ingestPayment(
    String businessId, {
    required String providerId,
    required String senderId,
    required String amountEtb,
    required DateTime transactionAt,
    String? transactionDate,
    bool transactionTimeUnknown = false,
    String? transactionRef,
    String? customerPhone,
    String? customerName,
    String? payerAccountMasked,
    String? receiverName,
    String? receiverAccount,
    String? senderName,
    String? receiptUrl,
    String? merchantInfo,
    String? clientKey,
    String? smsFingerprint,
    bool? smsDistinctive,
    String? parserVersion,
    String? deviceId,
    String? classification,
    String? parserTemplate,
    double? parserConfidence,
    String? parserReason,
    String? currency,
  }) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments',
        data: {
          'providerId': providerId,
          'senderId': senderId,
          'amountEtb': amountEtb,
          'transactionAt': transactionAt.toUtc().toIso8601String(),
          'transactionDate': ?transactionDate,
          'transactionTimeUnknown': transactionTimeUnknown,
          'direction': 'CREDIT',
          'statusHint': 'SUCCESS',
          'transactionRef': ?transactionRef,
          'customerPhone': ?customerPhone,
          'customerName': ?customerName,
          'payerAccountMasked': ?payerAccountMasked,
          'receiverName': ?receiverName,
          'receiverAccount': ?receiverAccount,
          'senderName': ?senderName,
          'receiptUrl': ?receiptUrl,
          'merchantInfo': ?merchantInfo,
          'clientKey': ?clientKey,
          'smsFingerprint': ?smsFingerprint,
          'smsDistinctive': ?smsDistinctive,
          'parserVersion': ?parserVersion,
          'deviceId': ?deviceId,
          'classification': ?classification,
          'parserTemplate': ?parserTemplate,
          'parserConfidence': ?parserConfidence,
          'parserReason': ?parserReason,
          'currency': ?currency,
        },
      ),
    );
    return PaymentIngestResult.fromJson(response.data!);
  }

  /// Uploads an unknown/ambiguous SMS into the owner-scoped review queue.
  /// This never verifies or rewards a payment.
  Future<void> createSmsReview(
    String businessId, {
    required String senderId,
    required String rawSms,
    required DateTime receivedAt,
    String? providerId,
  }) async {
    await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/sms-reviews',
        data: {
          'senderId': senderId,
          'rawSms': rawSms,
          'receivedAt': receivedAt.toUtc().toIso8601String(),
          'providerId': ?providerId,
        },
      ),
    );
  }

  Future<PaymentNameMatchSettings> paymentNameMatchSettings(String businessId) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/payments/settings'),
    );
    return PaymentNameMatchSettings.fromJson(data);
  }

  Future<PaymentNameMatchSettings> updatePaymentNameMatchSettings(
    String businessId, {
    required String maxNameMatchAmountEtb,
  }) async {
    final response = await mapDioErrors(
      () => _dio.patch<Map<String, dynamic>>(
        '${_base(businessId)}/payments/settings',
        data: {'maxNameMatchAmountEtb': maxNameMatchAmountEtb},
      ),
    );
    return PaymentNameMatchSettings.fromJson(response.data!);
  }

  Future<List<PaymentPayerAlias>> payerAliases(String businessId) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/payments/payer-aliases'),
    );
    return ((data['data'] as List<dynamic>?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(PaymentPayerAlias.fromJson)
        .toList(growable: false);
  }

  Future<void> removePayerAlias(String businessId, String aliasId) async {
    await mapDioErrors(
      () => _dio.delete<Map<String, dynamic>>(
        '${_base(businessId)}/payments/payer-aliases/$aliasId',
      ),
    );
  }

  Future<PaymentItem> reversePayment(
    String businessId,
    String paymentId, {
    required String reason,
  }) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/$paymentId/reverse',
        data: {'reason': reason},
      ),
    );
    return PaymentItem.fromJson(response.data!);
  }

  Future<List<PaymentFsOrder>> fsOrders(
    String businessId, {
    String? search,
    bool? active,
    String? status,
    int limit = 50,
  }) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/fs-orders', query: {
        'limit': limit,
        if (search != null && search.trim().isNotEmpty) 'search': search.trim(),
        if (active != null) 'active': active ? 'true' : 'false',
        if (status != null && status.trim().isNotEmpty) 'status': status.trim(),
      }),
    );
    return ((data['data'] as List<dynamic>?) ?? const [])
        .whereType<Map>()
        .map((row) => PaymentFsOrder.fromJson(Map<String, dynamic>.from(row)))
        .toList(growable: false);
  }

  Future<Map<String, dynamic>> fsOrderDetail(String businessId, String orderId) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/fs-orders/$orderId'),
    );
    return data;
  }

  Future<PaymentFsOrder> createFsOrder(
    String businessId, {
    required String fsNo,
    String? guestName,
    String? customerId,
    String? orderInfo,
    String? orderStatus,
    String? externalSource,
    String? externalReference,
  }) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/fs-orders',
        data: {
          'fsNo': fsNo.trim(),
          if (guestName != null && guestName.trim().isNotEmpty)
            'guestName': guestName.trim(),
          if (customerId != null && customerId.isNotEmpty) 'customerId': customerId,
          if (orderInfo != null && orderInfo.trim().isNotEmpty)
            'orderInfo': orderInfo.trim(),
          if (orderStatus != null && orderStatus.trim().isNotEmpty)
            'orderStatus': orderStatus.trim(),
          'externalSource': externalSource ?? 'MANUAL',
          if (externalReference != null && externalReference.trim().isNotEmpty)
            'externalReference': externalReference.trim(),
        },
      ),
    );
    return PaymentFsOrder.fromJson(response.data!);
  }

  Future<Map<String, dynamic>> importFsOrders(
    String businessId,
    List<Map<String, dynamic>> orders,
  ) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/fs-orders/import',
        data: {'orders': orders},
      ),
    );
    return response.data ?? const {};
  }

  Future<PaymentFsOrder> updateFsOrder(
    String businessId,
    String orderId, {
    bool? active,
    String? guestName,
    String? orderInfo,
    String? orderStatus,
    String? customerId,
    String? fsNo,
  }) async {
    final response = await mapDioErrors(
      () => _dio.patch<Map<String, dynamic>>(
        '${_base(businessId)}/fs-orders/$orderId',
        data: {
          'active': ?active,
          'guestName': ?guestName,
          'orderInfo': ?orderInfo,
          if (orderStatus != null && orderStatus.trim().isNotEmpty)
            'orderStatus': orderStatus.trim(),
          if (customerId != null && customerId.isNotEmpty) 'customerId': customerId,
          if (fsNo != null && fsNo.trim().isNotEmpty) 'fsNo': fsNo.trim(),
        },
      ),
    );
    return PaymentFsOrder.fromJson(response.data!);
  }

  Future<PaymentItem> selectPaymentFsOrder(
    String businessId,
    String paymentId, {
    required String fsOrderId,
  }) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/$paymentId/fs-order',
        data: {'fsOrderId': fsOrderId},
      ),
    );
    return PaymentItem.fromJson(response.data!);
  }

  Future<PaymentItem> matchPaymentCustomer(
    String businessId,
    String paymentId, {
    String? customerId,
    String? phone,
  }) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/$paymentId/match',
        data: {
          'customerId': ?customerId,
          'phone': ?phone,
        },
      ),
    );
    return PaymentItem.fromJson(response.data!);
  }

  Future<PaymentItem> verifyPayment(
    String businessId,
    String paymentId, {
    required bool approved,
    String? note,
    String? confirmedReference,
    String? confirmedAmountEtb,
    bool confirmPriorRewardedPayment = false,
  }) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/$paymentId/verify',
        data: {
          'approved': approved,
          if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
          if (confirmedReference != null && confirmedReference.trim().isNotEmpty)
            'confirmedReference': confirmedReference.trim(),
          if (confirmedAmountEtb != null && confirmedAmountEtb.trim().isNotEmpty)
            'confirmedAmountEtb': confirmedAmountEtb.trim(),
          if (confirmPriorRewardedPayment) 'confirmPriorRewardedPayment': true,
        },
      ),
    );
    return PaymentItem.fromJson(response.data!);
  }

  Future<PaymentItem> processPayment(
    String businessId,
    String paymentId, {
    bool confirmSeparatePayment = false,
  }) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/$paymentId/process',
        data: confirmSeparatePayment ? {'confirmSeparatePayment': true} : null,
      ),
    );
    return PaymentItem.fromJson(response.data!['payment'] as Map<String, dynamic>);
  }

  Future<PaymentItem> ignorePayment(String businessId, String paymentId, String reason) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/$paymentId/ignore',
        data: {'reason': reason},
      ),
    );
    return PaymentItem.fromJson(response.data!);
  }

  Future<PaymentEvidenceSummary> paymentEvidence(
    String businessId,
    String paymentId,
  ) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/payments/$paymentId/evidence'),
    );
    return PaymentEvidenceSummary.fromJson(data);
  }

  Future<({PaymentEvidenceItem evidence, bool duplicate})> uploadPaymentEvidence(
    String businessId,
    String paymentId,
    String filePath,
  ) async {
    final lower = filePath.toLowerCase();
    final isJpeg = lower.endsWith('.jpg') || lower.endsWith('.jpeg');
    final file = await MultipartFile.fromFile(
      filePath,
      filename: isJpeg ? 'evidence.jpg' : 'evidence.png',
      contentType: DioMediaType('image', isJpeg ? 'jpeg' : 'png'),
    );
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/$paymentId/evidence',
        data: FormData.fromMap({'file': file}),
      ),
    );
    final body = response.data!;
    return (
      evidence: PaymentEvidenceItem.fromJson(
        Map<String, dynamic>.from(body['evidence'] as Map),
      ),
      duplicate: body['duplicate'] == true,
    );
  }

  Future<PaymentEvidenceItem> processPaymentEvidence(
    String businessId,
    String paymentId,
    String evidenceId,
  ) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/$paymentId/evidence/process',
        data: {'evidenceId': evidenceId},
      ),
    );
    return PaymentEvidenceItem.fromJson(response.data!);
  }

  Future<PaymentEvidenceItem> cropPaymentEvidence(
    String businessId,
    String paymentId,
    String evidenceId, {
    required double left,
    required double top,
    required double width,
    required double height,
  }) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/$paymentId/evidence/$evidenceId/crop',
        data: {
          'left': left,
          'top': top,
          'width': width,
          'height': height,
        },
      ),
    );
    return PaymentEvidenceItem.fromJson(response.data!);
  }

  Future<Uint8List> paymentEvidenceImage(
    String businessId,
    String paymentId,
    String evidenceId,
  ) async {
    final response = await mapDioErrors(
      () => _dio.get<List<int>>(
        '${_base(businessId)}/payments/$paymentId/evidence/$evidenceId/image',
        options: Options(responseType: ResponseType.bytes),
      ),
    );
    return Uint8List.fromList(response.data ?? const []);
  }

  Future<PaymentScanResult> scanPayment(
    String businessId,
    PaymentScanRequest request,
  ) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/scan',
        data: request.toJson(),
      ),
    );
    return PaymentScanResult.fromJson(response.data!);
  }

  /// Verify from photo/screenshot/shared SMS. The backend (never the app)
  /// opens the official receipt link and returns one verification outcome.
  Future<PaymentScanResult> verifyPaymentReceipt(
    String businessId,
    PaymentScanRequest request, {
    String? imagePath,
  }) async {
    if (imagePath == null || imagePath.isEmpty) {
      final response = await mapDioErrors(
        () => _dio.post<Map<String, dynamic>>(
          '${_base(businessId)}/payments/receipt-verify',
          data: request.toJson(),
        ),
      );
      return PaymentScanResult.fromJson(response.data!);
    }
    final fields = <String, String>{};
    request.toJson().forEach((key, value) {
      if (value != null) fields[key] = value.toString();
    });
    final lower = imagePath.toLowerCase();
    final isJpeg = lower.endsWith('.jpg') || lower.endsWith('.jpeg');
    final file = await MultipartFile.fromFile(
      imagePath,
      filename: isJpeg ? 'receipt.jpg' : 'receipt.png',
      contentType: DioMediaType('image', isJpeg ? 'jpeg' : 'png'),
    );
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/receipt-verify/photo',
        data: FormData.fromMap({...fields, 'file': file}),
      ),
    );
    return PaymentScanResult.fromJson(response.data!);
  }

  Future<List<PaymentItem>> scanPayments(String businessId) async {
    final response = await mapDioErrors(
      () => _dio.get<List<dynamic>>('${_base(businessId)}/payments/scans'),
    );
    return (response.data ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(PaymentItem.fromJson)
        .toList(growable: false);
  }

  Future<void> registerPaymentDevice(
    String businessId, {
    required String providerId,
    required String deviceId,
  }) async {
    await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/devices',
        data: {'providerId': providerId, 'deviceId': deviceId},
      ),
    );
  }

  Future<PaymentItem> scanPaymentDetail(String businessId, String paymentId) async {
    final data = await mapDioErrors(
      () => _getMap('${_base(businessId)}/payments/scans/$paymentId'),
    );
    return PaymentItem.fromJson(data);
  }

  Future<PaymentItem> linkPaymentCandidate(
    String businessId,
    String paymentId, {
    required String targetPaymentId,
  }) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/$paymentId/link-candidate',
        data: {'targetPaymentId': targetPaymentId},
      ),
    );
    return PaymentItem.fromJson(response.data!);
  }

  Future<PaymentItem> approveStaffEarn(String businessId, String paymentId) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/$paymentId/approve-staff-earn',
      ),
    );
    return PaymentItem.fromJson(response.data!);
  }

  Future<List<PaymentReceivingAccount>> receivingAccounts(String businessId) async {
    final response = await mapDioErrors(
      () => _dio.get<List<dynamic>>('${_base(businessId)}/payments/receiving-accounts'),
    );
    return (response.data ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(PaymentReceivingAccount.fromJson)
        .toList(growable: false);
  }

  Future<PaymentReceivingAccount> createReceivingAccount(
    String businessId, {
    required String providerId,
    required String receiverName,
    required String accountNumber,
  }) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>(
        '${_base(businessId)}/payments/receiving-accounts',
        data: {
          'providerId': providerId,
          'receiverName': receiverName,
          'accountNumber': accountNumber,
          'active': true,
        },
      ),
    );
    return PaymentReceivingAccount.fromJson(response.data!);
  }

  Future<PaymentReceivingAccount> setReceivingAccountActive(
    String businessId,
    String accountId, {
    required bool active,
  }) async {
    final response = await mapDioErrors(
      () => _dio.patch<Map<String, dynamic>>(
        '${_base(businessId)}/payments/receiving-accounts/$accountId',
        data: {'active': active},
      ),
    );
    return PaymentReceivingAccount.fromJson(response.data!);
  }

  Future<void> removeReceivingAccount(String businessId, String accountId) async {
    await mapDioErrors(
      () => _dio.delete<Map<String, dynamic>>(
        '${_base(businessId)}/payments/receiving-accounts/$accountId',
      ),
    );
  }

  Future<List<SmsReviewItem>> smsReviews(String businessId, {String? status = 'PENDING'}) async {
    final data = await mapDioErrors(
      () => _getMap(
        '${_base(businessId)}/payments/sms-reviews',
        query: {'status': ?status},
      ),
    );
    return ((data['data'] as List<dynamic>?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(SmsReviewItem.fromJson)
        .toList(growable: false);
  }

  Future<SmsReviewItem> resolveSmsReview(
    String businessId,
    String reviewId, {
    required String status,
    String? note,
  }) async {
    final response = await mapDioErrors(
      () => _dio.patch<Map<String, dynamic>>(
        '${_base(businessId)}/payments/sms-reviews/$reviewId',
        data: {
          'status': status,
          if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
        },
      ),
    );
    return SmsReviewItem.fromJson(response.data!);
  }
}

final ownerApiProvider = Provider<OwnerApi>((ref) => OwnerApi(ref.read(dioProvider)));
