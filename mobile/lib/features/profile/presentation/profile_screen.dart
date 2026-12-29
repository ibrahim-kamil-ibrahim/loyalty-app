import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../../core/config/app_env.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/storage/prefs.dart';
import '../../../core/theme/app_design.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/theme/theme_mode_controller.dart';
import '../../../core/widgets/brand.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/application/locale_controller.dart';
import '../../auth/domain/app_user.dart';
import '../../security/app_lock_controller.dart';

/// Account, editable profile (name, email, bio, picture), language, sign-out and deletion.
class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key, this.picker});

  /// Injectable for widget tests.
  final ImagePicker? picker;

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  static final _emailPattern = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');

  final _name = TextEditingController();
  final _email = TextEditingController();
  final _bio = TextEditingController();
  final _emailFocus = FocusNode();
  final _bioFocus = FocusNode();

  bool _initialized = false;
  bool _savingProfile = false;
  bool _uploadingAvatar = false;
  bool _namePromptDismissed = false;
  String? _profileError;
  String? _profileSuccess;
  String? _avatarError;

  @override
  void initState() {
    super.initState();
    _namePromptDismissed =
        ref
            .read(sharedPreferencesProvider)
            .getBool(PrefKeys.namePromptDismissed) ??
        false;
  }

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _bio.dispose();
    _emailFocus.dispose();
    _bioFocus.dispose();
    super.dispose();
  }

  void _syncControllers(AppUser? user) {
    if (_initialized || user == null) return;
    _initialized = true;
    _name.text = user.fullName ?? '';
    _email.text = user.email ?? '';
    _bio.text = user.bio ?? '';
  }

  Future<void> _saveProfile() async {
    final l10n = AppLocalizations.of(context);
    final name = _name.text.trim();
    final email = _email.text.trim();
    final bio = _bio.text.trim();

    if (name.isNotEmpty && name.length > 80) {
      setState(() {
        _profileError = l10n.profileNameTooLong;
        _profileSuccess = null;
      });
      return;
    }
    if (email.isNotEmpty && !_emailPattern.hasMatch(email)) {
      setState(() {
        _profileError = l10n.signupEmailInvalid;
        _profileSuccess = null;
      });
      return;
    }
    if (bio.length > 160) {
      setState(() {
        _profileError = l10n.profileBioTooLong;
        _profileSuccess = null;
      });
      return;
    }

    setState(() {
      _savingProfile = true;
      _profileError = null;
      _profileSuccess = null;
    });

    try {
      await ref
          .read(authControllerProvider.notifier)
          .updateProfile(
            fullName: name.isEmpty ? null : name,
            email: email, // empty string removes email on backend
            bio: bio,
          );
      if (mounted) {
        setState(() => _profileSuccess = l10n.profileSaved);
      }
    } on ApiException catch (error) {
      if (mounted) {
        // Keep typed text intact when offline or on validation error.
        setState(
          () => _profileError = error.isNetworkError
              ? l10n.errorNetwork
              : error.message,
        );
      }
    } catch (_) {
      if (mounted) setState(() => _profileError = l10n.errorUnexpected);
    } finally {
      if (mounted) setState(() => _savingProfile = false);
    }
  }

  Future<void> _pickAvatar(ImageSource source) async {
    final l10n = AppLocalizations.of(context);
    final picker = widget.picker ?? ImagePicker();

    setState(() => _avatarError = null);

    try {
      final picked = await picker.pickImage(
        source: source,
        maxWidth: 1024,
        maxHeight: 1024,
        imageQuality: 85,
      );
      if (picked == null) return;

      if (!mounted) return;
      setState(() => _uploadingAvatar = true);
      await ref.read(authControllerProvider.notifier).uploadAvatar(picked.path);
    } on PlatformException {
      if (mounted) setState(() => _avatarError = l10n.profileAvatarPickError);
    } on ApiException catch (error) {
      if (mounted) {
        setState(
          () => _avatarError = error.isNetworkError
              ? l10n.errorNetwork
              : error.message,
        );
      }
    } catch (_) {
      if (mounted) setState(() => _avatarError = l10n.profileAvatarPickError);
    } finally {
      if (mounted) setState(() => _uploadingAvatar = false);
    }
  }

  Future<void> _removeAvatar() async {
    final l10n = AppLocalizations.of(context);
    setState(() {
      _uploadingAvatar = true;
      _avatarError = null;
    });
    try {
      await ref.read(authControllerProvider.notifier).deleteAvatar();
    } on ApiException catch (error) {
      if (mounted) {
        setState(
          () => _avatarError = error.isNetworkError
              ? l10n.errorNetwork
              : error.message,
        );
      }
    } catch (_) {
      if (mounted) setState(() => _avatarError = l10n.errorUnexpected);
    } finally {
      if (mounted) setState(() => _uploadingAvatar = false);
    }
  }

  void _showAvatarSheet(AppUser user) {
    final l10n = AppLocalizations.of(context);
    showModalBottomSheet<void>(
      context: context,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: Text(l10n.profileAvatarGallery),
              onTap: () {
                Navigator.of(sheetContext).pop();
                _pickAvatar(ImageSource.gallery);
              },
            ),
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: Text(l10n.profileAvatarCamera),
              onTap: () {
                Navigator.of(sheetContext).pop();
                _pickAvatar(ImageSource.camera);
              },
            ),
            if (user.avatarUrl != null && user.avatarUrl!.isNotEmpty)
              ListTile(
                leading: const Icon(
                  Icons.delete_outline,
                  color: AppColors.danger,
                ),
                title: Text(
                  l10n.profileAvatarRemove,
                  style: const TextStyle(color: AppColors.danger),
                ),
                onTap: () {
                  Navigator.of(sheetContext).pop();
                  _removeAvatar();
                },
              ),
          ],
        ),
      ),
    );
  }

  Future<void> _dismissNamePrompt() async {
    setState(() => _namePromptDismissed = true);
    await ref
        .read(sharedPreferencesProvider)
        .setBool(PrefKeys.namePromptDismissed, true);
  }

  Future<void> _confirmLogout(BuildContext context, WidgetRef ref) async {
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.logoutTitle),
        content: Text(l10n.logoutBody),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.commonCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.commonConfirm),
          ),
        ],
      ),
    );

    if (confirmed == true) {
      await ref.read(authControllerProvider.notifier).logout();
    }
  }

  /// Danger-zone delete: explains the anonymization, sends optional password
  /// (required only for password accounts), then signs out locally.
  Future<void> _confirmDelete(BuildContext context, WidgetRef ref) async {
    final l10n = AppLocalizations.of(context);
    var password = '';
    String? error;
    var loading = false;

    await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setState) {
          Future<void> submit() async {
            setState(() {
              loading = true;
              error = null;
            });
            try {
              await ref
                  .read(authControllerProvider.notifier)
                  .deleteAccount(password: password.isEmpty ? null : password);
              if (dialogContext.mounted) Navigator.of(dialogContext).pop(true);
            } on ApiException catch (exception) {
              if (dialogContext.mounted) {
                setState(() {
                  loading = false;
                  error = exception.message;
                });
              }
            } catch (_) {
              if (dialogContext.mounted) {
                setState(() {
                  loading = false;
                  error = l10n.errorUnexpected;
                });
              }
            }
          }

          return AlertDialog(
            title: Text(l10n.profileDeleteTitle),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(l10n.profileDeleteBody),
                const SizedBox(height: 16),
                TextField(
                  obscureText: true,
                  enabled: !loading,
                  autocorrect: false,
                  enableSuggestions: false,
                  onChanged: (value) => password = value,
                  decoration: InputDecoration(
                    labelText: l10n.passwordLabel,
                    helperText: l10n.profileDeletePasswordOptionalHint,
                    errorText: error,
                  ),
                  onSubmitted: (_) => submit(),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: loading
                    ? null
                    : () => Navigator.of(dialogContext).pop(false),
                child: Text(l10n.commonCancel),
              ),
              FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: AppColors.danger,
                  foregroundColor: Colors.white,
                ),
                onPressed: loading ? null : submit,
                child: loading
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text(l10n.profileDeleteSubmit),
              ),
            ],
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final user = ref.watch(authControllerProvider).value;
    _syncControllers(user);

    final locale =
        ref.watch(localeControllerProvider) ?? Localizations.localeOf(context);

    final languages = [
      (code: 'en', label: 'English'),
      (code: 'am', label: 'አማርኛ'),
      (code: 'om', label: 'Afaan Oromoo'),
      (code: 'so', label: 'Soomaali'),
    ];

    final fullName = user?.fullName?.trim();
    final hasName = fullName != null && fullName.isNotEmpty;
    final secondary = [
      if (hasName) user!.phone,
      if (user?.role != null) _roleLabel(l10n, user!.role),
    ].join(' · ');

    final avatarUrl = user?.avatarUrl;
    final resolvedAvatar = avatarUrl != null && avatarUrl.isNotEmpty
        ? (avatarUrl.startsWith('http')
              ? avatarUrl
              : '${AppEnv.apiBaseUrl}$avatarUrl')
        : null;

    return Scaffold(
      appBar: AppBar(title: Text(l10n.profileTitle)),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 28),
        children: [
          AppCard(
            child: Row(
              children: [
                GestureDetector(
                  onTap: user == null || _uploadingAvatar
                      ? null
                      : () => _showAvatarSheet(user),
                  child: Stack(
                    children: [
                      if (resolvedAvatar != null)
                        CircleAvatar(
                          radius: 28,
                          backgroundColor: AppColors.navy,
                          backgroundImage: NetworkImage(resolvedAvatar),
                        )
                      else
                        CircleAvatar(
                          radius: 28,
                          backgroundColor: AppColors.navy,
                          child: Text(
                            (hasName ? fullName : (user?.phone ?? '?'))
                                .substring(0, 1)
                                .toUpperCase(),
                            style: const TextStyle(
                              color: AppColors.gold,
                              fontSize: 22,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ),
                      if (_uploadingAvatar)
                        const Positioned.fill(
                          child: CircleAvatar(
                            backgroundColor: Colors.black45,
                            child: SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: Colors.white,
                              ),
                            ),
                          ),
                        )
                      else
                        Positioned(
                          right: 0,
                          bottom: 0,
                          child: Container(
                            padding: const EdgeInsets.all(4),
                            decoration: const BoxDecoration(
                              color: AppColors.gold,
                              shape: BoxShape.circle,
                            ),
                            child: const Icon(
                              Icons.camera_alt_rounded,
                              size: 12,
                              color: AppColors.navy,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        hasName ? fullName : user?.phone ?? '—',
                        style: theme.textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        secondary,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.onSurface.withValues(
                            alpha: 0.55,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                if (user != null)
                  TextButton(
                    onPressed: _uploadingAvatar
                        ? null
                        : () => _showAvatarSheet(user),
                    child: Text(l10n.profileAvatarChange),
                  ),
              ],
            ),
          ),
          if (_avatarError != null) ...[
            const SizedBox(height: 8),
            Text(
              _avatarError!,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.error,
              ),
            ),
          ],
          if (user != null && !hasName && !_namePromptDismissed) ...[
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              decoration: BoxDecoration(
                color: AppColors.goldSoft,
                borderRadius: BorderRadius.circular(14),
              ),
              child: Row(
                children: [
                  const Icon(
                    Icons.person_outline_rounded,
                    size: 20,
                    color: Color(0xFF10231C),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      l10n.profileAddNamePrompt,
                      style: const TextStyle(
                        fontSize: 13,
                        color: Color(0xFF10231C),
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: l10n.commonClose,
                    onPressed: _dismissNamePrompt,
                    icon: const Icon(
                      Icons.close_rounded,
                      size: 18,
                      color: Color(0xFF10231C),
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (user != null && user.role == UserRole.client) ...[
            const SizedBox(height: 20),
            _SectionTitle(title: l10n.profileEditSection),
            AppCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: _name,
                    textCapitalization: TextCapitalization.words,
                    textInputAction: TextInputAction.next,
                    autocorrect: false,
                    maxLength: 80,
                    onSubmitted: (_) => _emailFocus.requestFocus(),
                    decoration: InputDecoration(
                      labelText: l10n.fullNameLabel,
                      counterText: '',
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _email,
                    focusNode: _emailFocus,
                    keyboardType: TextInputType.emailAddress,
                    textInputAction: TextInputAction.next,
                    autocorrect: false,
                    onSubmitted: (_) => _bioFocus.requestFocus(),
                    decoration: InputDecoration(
                      labelText: l10n.signupEmailLabel,
                      hintText: l10n.profileEmailOptionalHint,
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _bio,
                    focusNode: _bioFocus,
                    autocorrect: false,
                    maxLength: 160,
                    maxLines: 3,
                    minLines: 2,
                    decoration: InputDecoration(
                      labelText: l10n.profileBioLabel,
                      hintText: l10n.profileBioHint,
                    ),
                  ),
                  if (_profileError != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      _profileError!,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.error,
                      ),
                    ),
                  ],
                  if (_profileSuccess != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      _profileSuccess!,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: AppColors.success,
                      ),
                    ),
                  ],
                  const SizedBox(height: 14),
                  FilledButton(
                    onPressed: _savingProfile ? null : _saveProfile,
                    child: _savingProfile
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : Text(l10n.profileSave),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 20),
          _SectionTitle(title: l10n.profileLanguage),
          AppCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                for (int i = 0; i < languages.length; i++) ...[
                  if (i > 0) const Divider(indent: 16, endIndent: 16),
                  ListTile(
                    title: Text(
                      languages[i].label,
                      style: TextStyle(
                        fontWeight: locale.languageCode == languages[i].code
                            ? FontWeight.w700
                            : FontWeight.w500,
                      ),
                    ),
                    trailing: locale.languageCode == languages[i].code
                        ? const Icon(
                            Icons.check_circle_rounded,
                            color: AppColors.success,
                          )
                        : Icon(
                            Icons.circle_outlined,
                            color: theme.colorScheme.onSurface.withValues(
                              alpha: 0.25,
                            ),
                          ),
                    onTap: () => ref
                        .read(localeControllerProvider.notifier)
                        .setLocale(Locale(languages[i].code)),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 20),
          _SectionTitle(title: l10n.themeSection),
          _ThemeSection(current: ref.watch(themeModeControllerProvider)),
          const SizedBox(height: 20),
          _SectionTitle(title: l10n.appLockSection),
          const _AppLockSection(),
          const SizedBox(height: 20),
          _SectionTitle(title: l10n.profileSettings),
          AppCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                ListTile(
                  leading: const Icon(Icons.info_outline_rounded),
                  title: Text(l10n.appTitle),
                  subtitle: const Text('v0.1.0'),
                ),
                const Divider(indent: 16, endIndent: 16),
                ListTile(
                  leading: const Icon(
                    Icons.logout_rounded,
                    color: AppColors.danger,
                  ),
                  title: Text(
                    l10n.profileLogout,
                    style: const TextStyle(
                      color: AppColors.danger,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  onTap: () => _confirmLogout(context, ref),
                ),
                const Divider(indent: 16, endIndent: 16),
                ListTile(
                  leading: const Icon(
                    Icons.delete_forever_outlined,
                    color: AppColors.danger,
                  ),
                  title: Text(
                    l10n.profileDeleteAccount,
                    style: const TextStyle(
                      color: AppColors.danger,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  onTap: () => _confirmDelete(context, ref),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  static String _roleLabel(AppLocalizations l10n, Object role) {
    final name = role.toString().split('.').last;
    return switch (name) {
      'staff' => l10n.profileRoleStaff,
      _ => l10n.profileRoleClient,
    };
  }
}

class _AppLockSection extends ConsumerWidget {
  const _AppLockSection();

  Future<void> _configurePin(BuildContext context, WidgetRef ref, bool enable) async {
    final l10n = AppLocalizations.of(context);
    final controller = ref.read(appLockControllerProvider.notifier);

    if (!enable) {
      await controller.disablePin();
      return;
    }

    var pin = '';
    var confirm = '';
    String? error;

    final chosen = await showDialog<String>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) => AlertDialog(
          title: Text(l10n.appLockSetPinTitle),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                autofocus: true,
                obscureText: true,
                keyboardType: TextInputType.number,
                maxLength: 4,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                decoration: InputDecoration(
                  labelText: l10n.appLockPinLabel,
                  counterText: '',
                ),
                onChanged: (v) => pin = v,
              ),
              const SizedBox(height: 12),
              TextField(
                obscureText: true,
                keyboardType: TextInputType.number,
                maxLength: 4,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                decoration: InputDecoration(
                  labelText: l10n.appLockConfirmPinLabel,
                  errorText: error,
                  counterText: '',
                ),
                onChanged: (v) => confirm = v,
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: Text(l10n.commonCancel),
            ),
            FilledButton(
              onPressed: () {
                if (pin.length != 4) {
                  setDialogState(() => error = l10n.appLockPinInvalid);
                  return;
                }
                if (pin != confirm) {
                  setDialogState(() => error = l10n.appLockPinMismatch);
                  return;
                }
                Navigator.of(dialogContext).pop(pin);
              },
              child: Text(l10n.commonContinue),
            ),
          ],
        ),
      ),
    );

    if (chosen != null) {
      await controller.setPin(chosen);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final lockState = ref.watch(appLockControllerProvider);

    return AppCard(
      padding: EdgeInsets.zero,
      child: Column(
        children: [
          SwitchListTile(
            secondary: const Icon(Icons.pin_outlined),
            title: Text(l10n.appLockPinToggle),
            subtitle: Text(l10n.appLockPinSubtitle),
            value: lockState.hasPin,
            onChanged: (value) => _configurePin(context, ref, value),
          ),
          if (lockState.hasPin && lockState.biometricAvailable) ...[
            const Divider(indent: 16, endIndent: 16),
            SwitchListTile(
              secondary: const Icon(Icons.fingerprint_rounded),
              title: Text(l10n.appLockBiometricToggle),
              subtitle: Text(l10n.appLockBiometricSubtitle),
              value: lockState.biometricEnabled,
              onChanged: (value) => ref
                  .read(appLockControllerProvider.notifier)
                  .setBiometricEnabled(value),
            ),
          ],
        ],
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle({required this.title});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8, left: 4),
      child: Text(
        title.toUpperCase(),
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          letterSpacing: 1.2,
          fontWeight: FontWeight.w700,
          color: Theme.of(context).colorScheme.onSurface.withValues(alpha: 0.5),
        ),
      ),
    );
  }
}

/// Appearance selector: system / light / dark, persisted via [ThemeModeController].
class _ThemeSection extends ConsumerWidget {
  const _ThemeSection({required this.current});

  final ThemeMode current;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final options = [
      (
        mode: ThemeMode.system,
        label: l10n.themeSystem,
        icon: Icons.brightness_auto_rounded,
      ),
      (
        mode: ThemeMode.light,
        label: l10n.themeLight,
        icon: Icons.light_mode_rounded,
      ),
      (
        mode: ThemeMode.dark,
        label: l10n.themeDark,
        icon: Icons.dark_mode_rounded,
      ),
    ];

    return UiCard(
      padding: EdgeInsets.zero,
      child: Column(
        children: [
          for (int i = 0; i < options.length; i++) ...[
            if (i > 0) const Divider(indent: 16, endIndent: 16),
            ListTile(
              leading: Icon(options[i].icon),
              title: Text(
                options[i].label,
                style: TextStyle(
                  fontWeight: current == options[i].mode
                      ? FontWeight.w700
                      : FontWeight.w500,
                ),
              ),
              trailing: current == options[i].mode
                  ? const Icon(
                      Icons.check_circle_rounded,
                      color: AppPalette.success,
                    )
                  : Icon(
                      Icons.circle_outlined,
                      color: theme.colorScheme.onSurface.withValues(
                        alpha: 0.25,
                      ),
                    ),
              onTap: () => ref
                  .read(themeModeControllerProvider.notifier)
                  .setThemeMode(options[i].mode),
            ),
          ],
        ],
      ),
    );
  }
}
