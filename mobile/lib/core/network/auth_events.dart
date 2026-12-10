import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Broadcasts "the session is gone" from the network layer to the auth layer
/// without core importing any feature.
class AuthEvents {
  final _controller = StreamController<void>.broadcast();

  Stream<void> get sessionLost => _controller.stream;

  void emitSessionLost() => _controller.add(null);

  void dispose() => _controller.close();
}

final authEventsProvider = Provider<AuthEvents>((ref) {
  final events = AuthEvents();
  ref.onDispose(events.dispose);
  return events;
});
