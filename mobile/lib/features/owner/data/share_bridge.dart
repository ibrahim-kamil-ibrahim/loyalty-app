import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// One untrusted Android share payload passed from the native share target.
class SharePayload {
  const SharePayload({
    required this.shareId,
    required this.kind,
    this.text,
    this.path,
    this.mime,
    this.byteSize,
    this.errorCode,
  });

  final String shareId;

  /// text | image | error
  final String kind;
  final String? text;
  final String? path;
  final String? mime;
  final int? byteSize;
  final String? errorCode;

  static SharePayload? fromMap(dynamic raw) {
    if (raw is! Map) return null;
    final map = Map<String, dynamic>.from(raw);
    final id = map['shareId'];
    final kind = map['kind'];
    if (id is! String || id.isEmpty || kind is! String) return null;
    return SharePayload(
      shareId: id,
      kind: kind,
      text: map['text'] is String ? map['text'] as String : null,
      path: map['path'] is String ? map['path'] as String : null,
      mime: map['mime'] is String ? map['mime'] as String : null,
      byteSize: map['byteSize'] is num ? (map['byteSize'] as num).toInt() : null,
      errorCode: map['errorCode'] is String ? map['errorCode'] as String : null,
    );
  }
}

abstract class ShareBridge {
  Stream<SharePayload> get shares;

  Future<void> setListenerReady();

  Future<SharePayload?> getPendingShare();

  Future<void> consumeShare(String shareId);

  void dispose();
}

class MethodChannelShareBridge implements ShareBridge {
  MethodChannelShareBridge() {
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'onShare') {
        final payload = SharePayload.fromMap(call.arguments);
        if (payload != null && !_controller.isClosed) _controller.add(payload);
      }
      return null;
    });
  }

  static const _channel = MethodChannel('wafa/share');
  final _controller = StreamController<SharePayload>.broadcast();

  @override
  Stream<SharePayload> get shares => _controller.stream;

  @override
  Future<void> setListenerReady() async {
    try {
      await _channel.invokeMethod<void>('setListenerReady');
    } catch (_) {
      // Non-Android / tests: no native share channel.
    }
  }

  @override
  Future<SharePayload?> getPendingShare() async {
    try {
      final raw = await _channel.invokeMethod<dynamic>('getPendingShare');
      return SharePayload.fromMap(raw);
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> consumeShare(String shareId) async {
    try {
      await _channel.invokeMethod<void>('consumeShare', {'shareId': shareId});
    } catch (_) {
      // Non-Android / tests: no native share channel.
    }
  }

  @override
  void dispose() {
    _channel.setMethodCallHandler(null);
    _controller.close();
  }
}

final shareBridgeProvider = Provider<ShareBridge>((ref) {
  final bridge = MethodChannelShareBridge();
  ref.onDispose(bridge.dispose);
  return bridge;
});
