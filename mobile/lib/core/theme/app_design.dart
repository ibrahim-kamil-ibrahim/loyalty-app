import 'package:flutter/material.dart';

/// Centralized design tokens — the premium **LOYALTY COIN** purple fintech
/// identity. Shared by every screen; the authentication surfaces are the
/// showcase, but the same palette keeps the whole app on-brand.
///
/// The legacy [AppColors] (navy + gold) stay in `app_theme.dart` so the staff
/// screens keep their exact hardcoded identity.
abstract final class AppPalette {
  // Brand — LOYALTY COIN purple.
  static const primary = Color(0xFF6D28D9); // violet
  static const secondary = Color(0xFF8B5CF6); // soft violet
  static const accent = Color(0xFFA78BFA); // lavender accent
  static const primaryDark = Color(0xFF2E1065); // deep purple
  static const lavender = Color(0xFFEDE9FE); // light lavender

  // Light surfaces — soft off-white with lavender tints.
  static const lightBackground = Color(0xFFFAF9FE);
  static const lightSurface = Color(0xFFFFFFFF);
  static const lightSurfaceAlt = Color(0xFFF5F3FF);
  static const lightBorder = Color(0xFFE9E4F5);
  static const lightText = Color(0xFF1F2937);
  static const lightTextSecondary = Color(0xFF6B7280);

  // Dark surfaces — deep midnight purple with layered violet.
  static const darkBackground = Color(0xFF140A26);
  static const darkSurface = Color(0xFF1E1138);
  static const darkSurfaceAlt = Color(0xFF2A1B4D);
  static const darkBorder = Color(0xFF3B2A63);
  static const darkText = Color(0xFFF5F3FF);
  static const darkTextSecondary = Color(0xFFC4B5FD);

  // Semantic.
  static const success = Color(0xFF10B981);
  static const warning = Color(0xFFF59E0B);
  static const danger = Color(0xFFEF4444);
  static const info = Color(0xFF3B82F6);
}

/// Reusable brand gradients for hero surfaces and primary CTAs.
abstract final class AppGradients {
  static const primaryLinear = LinearGradient(
    colors: [AppPalette.primaryDark, AppPalette.primary, AppPalette.secondary],
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
  );

  static const ctaLinear = LinearGradient(
    colors: [AppPalette.primary, AppPalette.secondary],
    begin: Alignment.centerLeft,
    end: Alignment.centerRight,
  );

  static const coinLinear = LinearGradient(
    colors: [Color(0xFFFCD34D), Color(0xFFF59E0B)],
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

/// Builds the light [ThemeData] from the purple palette.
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

/// Builds the dark [ThemeData] — deep midnight purple with glowing violet.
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
