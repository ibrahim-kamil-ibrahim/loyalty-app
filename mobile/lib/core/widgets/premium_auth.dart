import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/app_design.dart';

/// Top and bottom stops of the light authentication backdrop (Soft Ivory → white).
const List<Color> lightAuthGradient = [Color(0xFFF5F5F0), Color(0xFFEDF7F3)];

/// Top and bottom stops of the dark authentication backdrop (deep green → WAFA Green).
const List<Color> darkAuthGradient = [Color(0xFF063D2C), Color(0xFF0B5F43)];

/// Scaffold background matching the bottom of the authentication backdrop,
/// so no unpainted sliver (system bar area, keyboard edge, inset gap) can
/// ever read as plain white behind the gradient.
Color authScaffoldBackground(BuildContext context) =>
    Theme.of(context).brightness == Brightness.dark
    ? darkAuthGradient.last
    : lightAuthGradient.last;

/// Premium layered WAFA backdrop (Midnight Navy / Jade Mint) for auth surfaces.
///
/// The decoration is a full-screen [Stack] layer ([Positioned.fill] inside
/// [StackFit.expand]): it always covers 100% of the available width and
/// height and never depends on the height of [child]. The painter draws
/// original, Flutter-native decoration — soft radial glows, large geometric
/// arcs and faint floating coin dots — at fractional positions, so it stays
/// responsive across screen sizes and adapts to light/dark brightness.
/// Lightweight (no assets), elegant and uncluttered.
class PremiumAuthBackground extends StatelessWidget {
  const PremiumAuthBackground({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return Stack(
      fit: StackFit.expand,
      children: [
        // Full-screen background layer — sized by the Scaffold body, not by
        // the content, so the gradient always runs edge to edge.
        Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: isDark ? darkAuthGradient : lightAuthGradient,
              ),
            ),
            child: CustomPaint(painter: _AuthBackgroundPainter(isDark: isDark)),
          ),
        ),
        // Foreground content; SafeArea and keyboard handling stay with the
        // calling screen, which keeps its layout unchanged.
        child,
      ],
    );
  }
}

class _AuthBackgroundPainter extends CustomPainter {
  const _AuthBackgroundPainter({required this.isDark});

  final bool isDark;

  @override
  void paint(Canvas canvas, Size size) {
    final brand = isDark ? AppPalette.accent : AppPalette.primary;

    // Soft glows.
    _glow(
      canvas,
      Offset(size.width * 0.88, size.height * 0.10),
      size.width * 0.75,
      (isDark ? AppPalette.secondary : AppPalette.secondary).withValues(
        alpha: isDark ? 0.32 : 0.16,
      ),
    );
    _glow(
      canvas,
      Offset(size.width * 0.06, size.height * 0.92),
      size.width * 0.65,
      brand.withValues(alpha: isDark ? 0.24 : 0.12),
    );

    // Large geometric arcs.
    final arc = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.3
      ..color = brand.withValues(alpha: isDark ? 0.16 : 0.10);
    canvas.drawCircle(
      Offset(size.width * 0.92, size.height * 0.26),
      size.width * 0.44,
      arc,
    );
    canvas.drawCircle(
      Offset(size.width * 0.02, size.height * 0.74),
      size.width * 0.36,
      arc,
    );
    canvas.drawCircle(
      Offset(size.width * 0.5, size.height * 1.12),
      size.width * 0.5,
      arc,
    );

    // Faint floating coin dots.
    final coin = Paint()..color = brand.withValues(alpha: isDark ? 0.12 : 0.08);
    for (final c in const [
      Offset(0.16, 0.18),
      Offset(0.80, 0.46),
      Offset(0.28, 0.60),
      Offset(0.90, 0.74),
      Offset(0.52, 0.06),
      Offset(0.66, 0.88),
    ]) {
      canvas.drawCircle(Offset(size.width * c.dx, size.height * c.dy), 5, coin);
    }
  }

  void _glow(Canvas canvas, Offset center, double radius, Color color) {
    final rect = Rect.fromCircle(center: center, radius: radius);
    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..shader = RadialGradient(colors: [color, color.withValues(alpha: 0)])
            .createShader(rect),
    );
  }

  @override
  bool shouldRepaint(covariant _AuthBackgroundPainter old) =>
      old.isDark != isDark;
}

/// A stylised loyalty coin used as the hero illustration on the welcome and
/// OTP surfaces. Purely decorative, drawn natively.
class CoinIllustration extends StatelessWidget {
  const CoinIllustration({super.key, this.size = 160});

  final double size;

  @override
  Widget build(BuildContext context) {
    return CustomPaint(size: Size.square(size), painter: _CoinPainter());
  }
}

class _CoinPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final r = size.width / 2;

    // Halo.
    canvas.drawCircle(
      center,
      r,
      Paint()
        ..shader = RadialGradient(
          colors: [
            AppPalette.accent.withValues(alpha: 0.35),
            AppPalette.accent.withValues(alpha: 0),
          ],
        ).createShader(Rect.fromCircle(center: center, radius: r)),
    );

    // Coin body.
    final body = Rect.fromCircle(center: center, radius: r * 0.70);
    canvas.drawCircle(
      center,
      r * 0.70,
      Paint()..shader = AppGradients.coinLinear.createShader(body),
    );

    // Rings.
    canvas.drawCircle(
      center,
      r * 0.70,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = r * 0.06
        ..color = Colors.white.withValues(alpha: 0.55),
    );
    canvas.drawCircle(
      center,
      r * 0.52,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = r * 0.03
        ..color = AppPalette.primaryDark.withValues(alpha: 0.4),
    );

    // Top-left highlight arc.
    canvas.drawArc(
      Rect.fromCircle(center: center, radius: r * 0.70),
      math.pi * 1.05,
      math.pi * 0.5,
      false,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = r * 0.05
        ..strokeCap = StrokeCap.round
        ..color = Colors.white.withValues(alpha: 0.7),
    );

    // Monogram.
    final painter = TextPainter(
      text: TextSpan(
        text: 'W',
        style: TextStyle(
          fontSize: r * 0.72,
          fontWeight: FontWeight.w800,
          color: AppPalette.primaryDark,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    painter.paint(
      canvas,
      center - Offset(painter.width / 2, painter.height / 2),
    );
  }

  @override
  bool shouldRepaint(covariant _CoinPainter old) => false;
}

/// Full-width gradient call-to-action with a subtle press animation.
class GradientCta extends StatefulWidget {
  const GradientCta({
    super.key,
    required this.label,
    this.onPressed,
    this.icon,
    this.busy = false,
    this.height = 56,
  });

  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool busy;
  final double height;

  @override
  State<GradientCta> createState() => _GradientCtaState();
}

class _GradientCtaState extends State<GradientCta> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onPressed != null && !widget.busy;
    return AnimatedScale(
      scale: _pressed && enabled ? 0.98 : 1.0,
      duration: const Duration(milliseconds: 90),
      curve: Curves.easeOut,
      child: Opacity(
        opacity: enabled ? 1 : 0.55,
        child: Material(
          color: Colors.transparent,
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: InkWell(
            borderRadius: BorderRadius.circular(AppRadius.md),
            onTap: enabled ? widget.onPressed : null,
            onTapDown: enabled ? (_) => setState(() => _pressed = true) : null,
            onTapUp: enabled ? (_) => setState(() => _pressed = false) : null,
            onTapCancel: enabled
                ? () => setState(() => _pressed = false)
                : null,
            child: Container(
              height: widget.height,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                gradient: AppGradients.ctaLinear,
                borderRadius: BorderRadius.circular(AppRadius.md),
                boxShadow: [
                  BoxShadow(
                    color: AppPalette.primary.withValues(alpha: 0.38),
                    blurRadius: 20,
                    offset: const Offset(0, 10),
                  ),
                ],
              ),
              child: widget.busy
                  ? const SizedBox(
                      width: 22,
                      height: 22,
                      child: CircularProgressIndicator(
                        strokeWidth: 2.4,
                        color: Colors.white,
                      ),
                    )
                  : Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (widget.icon != null) ...[
                          Icon(widget.icon, size: 20, color: Colors.white),
                          const SizedBox(width: AppSpace.sm),
                        ],
                        Text(
                          widget.label,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 16,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
            ),
          ),
        ),
      ),
    );
  }
}
