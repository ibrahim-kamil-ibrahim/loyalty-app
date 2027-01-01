import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

import '../../../../core/theme/app_design.dart';

/// Simple normalized-rectangle crop selector for evidence photos.
/// Returns a Rect with values in 0..1 relative to the original image.
class EvidenceCropDialog extends StatefulWidget {
  const EvidenceCropDialog({
    super.key,
    required this.imageBytes,
    required this.title,
    required this.hint,
    required this.applyLabel,
  });

  final Uint8List imageBytes;
  final String title;
  final String hint;
  final String applyLabel;

  @override
  State<EvidenceCropDialog> createState() => _EvidenceCropDialogState();
}

enum _DragHandle { topLeft, topRight, bottomRight, bottomLeft, move }

class _EvidenceCropDialogState extends State<EvidenceCropDialog> {
  Rect _rect = const Rect.fromLTWH(0.06, 0.06, 0.88, 0.88);
  double? _aspectRatio;
  _DragHandle? _handle;
  Size _surfaceSize = Size.zero;

  static const _minSize = 0.06;

  @override
  void initState() {
    super.initState();
    _loadImage();
  }

  Future<void> _loadImage() async {
    try {
      final codec = await ui.instantiateImageCodec(widget.imageBytes);
      final frame = await codec.getNextFrame();
      if (!mounted) return;
      setState(() {
        _aspectRatio = frame.image.width / frame.image.height;
      });
    } catch (_) {
      if (mounted) setState(() => _aspectRatio = 1);
    }
  }

  Offset _toLocal(Offset normalized) =>
      Offset(normalized.dx * _surfaceSize.width, normalized.dy * _surfaceSize.height);

  _DragHandle _pickHandle(Offset local) {
    final handles = <_DragHandle, Offset>{
      _DragHandle.topLeft: _toLocal(_rect.topLeft),
      _DragHandle.topRight: _toLocal(_rect.topRight),
      _DragHandle.bottomRight: _toLocal(_rect.bottomRight),
      _DragHandle.bottomLeft: _toLocal(_rect.bottomLeft),
    };
    _DragHandle? nearest;
    double best = 48;
    for (final entry in handles.entries) {
      final distance = (entry.value - local).distance;
      if (distance < best) {
        best = distance;
        nearest = entry.key;
      }
    }
    if (nearest != null) return nearest;
    final center = _toLocal(_rect.center);
    if ((center - local).distance <= _rect.width * _surfaceSize.width * 0.5) {
      return _DragHandle.move;
    }
    return _DragHandle.topLeft;
  }

  void _updateRect(Offset delta) {
    if (_surfaceSize.width <= 0 || _surfaceSize.height <= 0) return;
    final dx = delta.dx / _surfaceSize.width;
    final dy = delta.dy / _surfaceSize.height;
    var left = _rect.left;
    var top = _rect.top;
    var right = _rect.right;
    var bottom = _rect.bottom;
    switch (_handle ?? _DragHandle.move) {
      case _DragHandle.topLeft:
        left = (left + dx).clamp(0.0, right - _minSize);
        top = (top + dy).clamp(0.0, bottom - _minSize);
      case _DragHandle.topRight:
        right = (right + dx).clamp(left + _minSize, 1.0);
        top = (top + dy).clamp(0.0, bottom - _minSize);
      case _DragHandle.bottomRight:
        right = (right + dx).clamp(left + _minSize, 1.0);
        bottom = (bottom + dy).clamp(top + _minSize, 1.0);
      case _DragHandle.bottomLeft:
        left = (left + dx).clamp(0.0, right - _minSize);
        bottom = (bottom + dy).clamp(top + _minSize, 1.0);
      case _DragHandle.move:
        final width = right - left;
        final height = bottom - top;
        left = (left + dx).clamp(0.0, 1.0 - width);
        top = (top + dy).clamp(0.0, 1.0 - height);
        right = left + width;
        bottom = top + height;
    }
    setState(() {
      _rect = Rect.fromLTRB(left, top, right, bottom);
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Text(widget.title),
      ),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
              child: Text(
                widget.hint,
                textAlign: TextAlign.center,
                style: theme.textTheme.bodySmall?.copyWith(color: Colors.white70),
              ),
            ),
            Expanded(
              child: _aspectRatio == null || _aspectRatio! <= 0
                  ? const Center(child: CircularProgressIndicator())
                  : Center(
                      child: AspectRatio(
                        aspectRatio: _aspectRatio!,
                        child: LayoutBuilder(
                          builder: (context, constraints) {
                            _surfaceSize = Size(constraints.maxWidth, constraints.maxHeight);
                            return GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onPanStart: (details) {
                                _handle = _pickHandle(details.localPosition);
                              },
                              onPanUpdate: (details) => _updateRect(details.delta),
                              onPanEnd: (_) => _handle = null,
                              child: Stack(
                                fit: StackFit.expand,
                                children: [
                                  Image.memory(widget.imageBytes, fit: BoxFit.fill),
                                  CustomPaint(
                                    painter: _CropOverlayPainter(
                                      rect: _rect,
                                      surface: _surfaceSize,
                                    ),
                                  ),
                                ],
                              ),
                            );
                          },
                        ),
                      ),
                    ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
              child: Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white,
                        side: const BorderSide(color: Colors.white54),
                        minimumSize: const Size(0, 48),
                      ),
                      onPressed: () => Navigator.of(context).pop(),
                      child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: FilledButton(
                      style: FilledButton.styleFrom(
                        backgroundColor: AppPalette.primary,
                        minimumSize: const Size(0, 48),
                      ),
                      onPressed: () {
                        final normalized = Rect.fromLTRB(
                          _rect.left.clamp(0.0, 1.0),
                          _rect.top.clamp(0.0, 1.0),
                          _rect.right.clamp(0.0, 1.0),
                          _rect.bottom.clamp(0.0, 1.0),
                        );
                        Navigator.of(context).pop(normalized);
                      },
                      child: Text(widget.applyLabel),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _CropOverlayPainter extends CustomPainter {
  const _CropOverlayPainter({required this.rect, required this.surface});

  final Rect rect;
  final Size surface;

  @override
  void paint(Canvas canvas, Size size) {
    final crop = Rect.fromLTRB(
      rect.left * size.width,
      rect.top * size.height,
      rect.right * size.width,
      rect.bottom * size.height,
    );
    final overlay = Path()
      ..addRect(Offset.zero & size)
      ..addRect(crop)
      ..fillType = PathFillType.evenOdd;
    canvas.drawPath(overlay, Paint()..color = Colors.black.withValues(alpha: 0.55));
    final border = Paint()
      ..color = AppPalette.primary
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.5;
    canvas.drawRect(crop, border);
    final handlePaint = Paint()..color = Colors.white;
    final handleBorder = Paint()
      ..color = AppPalette.primary
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2;
    for (final point in [crop.topLeft, crop.topRight, crop.bottomRight, crop.bottomLeft]) {
      canvas.drawCircle(point, 10, handlePaint);
      canvas.drawCircle(point, 10, handleBorder);
    }
    final thirds = Paint()
      ..color = Colors.white.withValues(alpha: 0.35)
      ..strokeWidth = 1;
    for (var i = 1; i <= 2; i += 1) {
      final x = crop.left + (crop.width * i / 3);
      final y = crop.top + (crop.height * i / 3);
      canvas.drawLine(Offset(x, crop.top), Offset(x, crop.bottom), thirds);
      canvas.drawLine(Offset(crop.left, y), Offset(crop.right, y), thirds);
    }
  }

  @override
  bool shouldRepaint(covariant _CropOverlayPainter oldDelegate) =>
      oldDelegate.rect != rect || oldDelegate.surface != surface;
}
