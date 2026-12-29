import 'package:flutter/material.dart';

/// Centralized WAFA design tokens — the official Deep Navy + Jade Mint +
/// Soft Ivory identity. Shared by every screen (client, staff and owner).
/// Also mirrored in `app_theme.dart` for legacy `AppColors` consumers.
abstract final class AppPalette {
  // WAFA brand — WAFA Green primary, Jade Mint signature accent.
  static const primary = Color(0xFF0F7B57); // WAFA Green
  static const secondary = Color(0xFF0B5F43); // Deep Green
  static const accent = Color(0xFF72E6B5); // Jade Mint
  static const primaryDark = Color(0xFF063D2C); // deeper green for gradients
  static const lavender = Color(0xFFE4F8F0); // soft jade tint (legacy name)

  // Light surfaces — Soft Ivory background + Pure White cards.
  static const lightBackground = Color(0xFFF5F5F0); // Soft Ivory
  static const lightSurface = Color(0xFFFFFFFF); // Pure White
  static const lightSurfaceAlt = Color(0xFFEDF5F2);
  static const lightBorder = Color(0xFFD9E8E2);
  static const lightText = Color(0xFF10231C); // deep green ink
  static const lightTextSecondary = Color(0xFF5F756C); // muted green-gray

  // Dark surfaces — deep green background + elevated green surfaces.
  static const darkBackground = Color(0xFF063D2C);
  static const darkSurface = Color(0xFF0B5F43);
  static const darkSurfaceAlt = Color(0xFF114F3A);
  static const darkBorder = Color(0xFF1C6B50);
  static const darkText = Color(0xFFF5F5F0);
  static const darkTextSecondary = Color(0xFFA9D6C5);

  // Semantic.
  static const success = Color(0xFF16A36A);
  static const warning = Color(0xFFE9A23B);
  static const danger = Color(0xFFDC4C64);
  static const info = Color(0xFF3B82F6);
}

/// Reusable brand gradients for hero surfaces and primary CTAs.
abstract final class AppGradients {
  static const primaryLinear = LinearGradient(
    colors: [AppPalette.primaryDark, AppPalette.primary, Color(0xFF14855F)],
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
  );

  static const ctaLinear = LinearGradient(
    colors: [AppPalette.primary, AppPalette.secondary],
    begin: Alignment.centerLeft,
    end: Alignment.centerRight,
  );

  static const coinLinear = LinearGradient(
    colors: [Color(0xFFA7F3D8), AppPalette.accent],
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
  );
}

/// Consistent 8-point spacing system.
abstract final class AppSpace {
  static const xs = 4.0;
  static const sm = 8.0;
  static const md = 12.0;
  static const lg = 16.0;
  static const xl = 20.0;
  static const xxl = 28.0;
  static const gutter = 20.0;
}

abstract final class AppRadius {
  static const sm = 10.0;
  static const md = 16.0;
  static const lg = 22.0;
  static const xl = 28.0;
  static const pill = 999.0;
}

/// Builds the light [ThemeData] — Soft Ivory backgrounds with Midnight Navy.
ThemeData buildAppLightTheme() {
  final scheme = const ColorScheme.light(
    primary: AppPalette.primary,
    onPrimary: Colors.white,
    primaryContainer: AppPalette.lavender,
    onPrimaryContainer: AppPalette.primaryDark,
    secondary: AppPalette.secondary,
    onSecondary: Colors.white,
    surface: AppPalette.lightSurface,
    onSurface: AppPalette.lightText,
    surfaceContainerHighest: AppPalette.lightSurfaceAlt,
    error: AppPalette.danger,
    onError: Colors.white,
    outline: AppPalette.lightBorder,
  );

  return _baseTheme(scheme, AppPalette.lightBackground).copyWith(
    appBarTheme: const AppBarTheme(
      backgroundColor: AppPalette.lightBackground,
      surfaceTintColor: Colors.transparent,
      foregroundColor: AppPalette.lightText,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: TextStyle(
        color: AppPalette.lightText,
        fontSize: 20,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.4,
      ),
    ),
    navigationBarTheme: _navBar(
      background: AppPalette.lightSurface,
      indicator: AppPalette.lavender,
      selected: AppPalette.primary,
      unselected: AppPalette.lightTextSecondary,
    ),
    cardTheme: _card(AppPalette.lightSurface, AppPalette.lightBorder),
    dividerTheme: const DividerThemeData(
      color: AppPalette.lightBorder,
      thickness: 1,
      space: 1,
    ),
    inputDecorationTheme: _input(
      fill: AppPalette.lightSurface,
      border: AppPalette.lightBorder,
      focused: AppPalette.primary,
      text: AppPalette.lightText,
      hint: AppPalette.lightTextSecondary,
    ),
    chipTheme: _chip(
      background: AppPalette.lightSurface,
      selected: AppPalette.primary,
      label: AppPalette.lightText,
    ),
    snackBarTheme: const SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: AppPalette.primaryDark,
      contentTextStyle: TextStyle(color: Colors.white),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.all(Radius.circular(AppRadius.md)),
      ),
    ),
    bottomSheetTheme: const BottomSheetThemeData(
      backgroundColor: AppPalette.lightSurface,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.xl)),
      ),
    ),
  );
}

/// Builds the dark [ThemeData] — Midnight Navy surfaces with Jade Mint accents.
ThemeData buildAppDarkTheme() {
  final scheme = const ColorScheme.dark(
    primary: AppPalette.accent,
    onPrimary: AppPalette.primaryDark,
    primaryContainer: AppPalette.primaryDark,
    onPrimaryContainer: AppPalette.lavender,
    secondary: AppPalette.secondary,
    onSecondary: Colors.white,
    surface: AppPalette.darkSurface,
    onSurface: AppPalette.darkText,
    surfaceContainerHighest: AppPalette.darkSurfaceAlt,
    error: Color(0xFFFCA5A5),
    onError: Color(0xFF450A0A),
    outline: AppPalette.darkBorder,
  );

  return _baseTheme(scheme, AppPalette.darkBackground).copyWith(
    appBarTheme: const AppBarTheme(
      backgroundColor: AppPalette.darkBackground,
      surfaceTintColor: Colors.transparent,
      foregroundColor: AppPalette.darkText,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: TextStyle(
        color: AppPalette.darkText,
        fontSize: 20,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.4,
      ),
    ),
    navigationBarTheme: _navBar(
      background: AppPalette.darkSurface,
      indicator: AppPalette.primaryDark,
      selected: AppPalette.accent,
      unselected: AppPalette.darkTextSecondary,
    ),
    cardTheme: _card(AppPalette.darkSurface, AppPalette.darkBorder),
    dividerTheme: const DividerThemeData(
      color: AppPalette.darkBorder,
      thickness: 1,
      space: 1,
    ),
    inputDecorationTheme: _input(
      fill: AppPalette.darkSurfaceAlt,
      border: AppPalette.darkBorder,
      focused: AppPalette.accent,
      text: AppPalette.darkText,
      hint: AppPalette.darkTextSecondary,
    ),
    chipTheme: _chip(
      background: AppPalette.darkSurfaceAlt,
      selected: AppPalette.accent,
      label: AppPalette.darkText,
    ),
    snackBarTheme: const SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: AppPalette.darkSurfaceAlt,
      contentTextStyle: TextStyle(color: AppPalette.darkText),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.all(Radius.circular(AppRadius.md)),
      ),
    ),
    bottomSheetTheme: const BottomSheetThemeData(
      backgroundColor: AppPalette.darkSurface,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.xl)),
      ),
    ),
  );
}

ThemeData _baseTheme(ColorScheme scheme, Color scaffold) {
  final rounded = RoundedRectangleBorder(
    borderRadius: BorderRadius.circular(AppRadius.md),
  );

  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: scaffold,
    fontFamilyFallback: const ['Noto Sans Ethiopic', 'Noto Sans', 'Roboto'],
    visualDensity: VisualDensity.standard,
    textTheme: const TextTheme(
      displaySmall: TextStyle(
        fontSize: 32,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.8,
      ),
      headlineMedium: TextStyle(
        fontSize: 26,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.6,
      ),
      headlineSmall: TextStyle(
        fontSize: 22,
        fontWeight: FontWeight.w800,
        letterSpacing: -0.4,
      ),
      titleLarge: TextStyle(
        fontSize: 19,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.3,
      ),
      titleMedium: TextStyle(
        fontSize: 16,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.2,
      ),
      titleSmall: TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
      bodyLarge: TextStyle(fontSize: 15, height: 1.45),
      bodyMedium: TextStyle(fontSize: 14, height: 1.45),
      bodySmall: TextStyle(fontSize: 12.5, height: 1.4),
      labelLarge: TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
      labelMedium: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
      labelSmall: TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: scheme.primary,
        foregroundColor: scheme.onPrimary,
        minimumSize: const Size.fromHeight(54),
        shape: rounded,
        textStyle: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: scheme.primary,
        minimumSize: const Size.fromHeight(54),
        side: BorderSide(color: scheme.primary.withValues(alpha: 0.4)),
        shape: rounded,
        textStyle: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(foregroundColor: scheme.primary),
    ),
    progressIndicatorTheme: ProgressIndicatorThemeData(color: scheme.primary),
  );
}

NavigationBarThemeData _navBar({
  required Color background,
  required Color indicator,
  required Color selected,
  required Color unselected,
}) {
  return NavigationBarThemeData(
    backgroundColor: background,
    surfaceTintColor: Colors.transparent,
    elevation: 0,
    height: 68,
    labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
    indicatorColor: indicator,
    iconTheme: WidgetStateProperty.resolveWith(
      (states) => IconThemeData(
        color: states.contains(WidgetState.selected) ? selected : unselected,
        size: 24,
      ),
    ),
    labelTextStyle: WidgetStateProperty.resolveWith(
      (states) => TextStyle(
        fontSize: 11,
        fontWeight: states.contains(WidgetState.selected)
            ? FontWeight.w700
            : FontWeight.w500,
        color: states.contains(WidgetState.selected) ? selected : unselected,
      ),
    ),
  );
}

CardThemeData _card(Color color, Color border) {
  return CardThemeData(
    color: color,
    surfaceTintColor: Colors.transparent,
    elevation: 0,
    margin: EdgeInsets.zero,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(AppRadius.lg),
      side: BorderSide(color: border),
    ),
  );
}

InputDecorationTheme _input({
  required Color fill,
  required Color border,
  required Color focused,
  required Color text,
  required Color hint,
}) {
  OutlineInputBorder edge(Color color, [double width = 1]) =>
      OutlineInputBorder(
        borderRadius: BorderRadius.circular(AppRadius.md),
        borderSide: BorderSide(color: color, width: width),
      );

  return InputDecorationTheme(
    filled: true,
    fillColor: fill,
    contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
    hintStyle: TextStyle(color: hint),
    labelStyle: TextStyle(color: hint, fontWeight: FontWeight.w600),
    border: edge(border),
    enabledBorder: edge(border),
    focusedBorder: edge(focused, 1.6),
    errorBorder: edge(AppPalette.danger),
    focusedErrorBorder: edge(AppPalette.danger, 1.6),
  );
}

ChipThemeData _chip({
  required Color background,
  required Color selected,
  required Color label,
}) {
  return ChipThemeData(
    backgroundColor: background,
    selectedColor: selected,
    labelStyle: TextStyle(
      fontSize: 13,
      fontWeight: FontWeight.w600,
      color: label,
    ),
    secondaryLabelStyle: TextStyle(fontSize: 13, color: Colors.white),
    side: BorderSide.none,
    shape: const StadiumBorder(),
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
  );
}
