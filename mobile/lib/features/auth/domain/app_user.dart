enum UserRole {
  client,
  staff,
  owner,
  superAdmin;

  static UserRole fromApi(String value) => switch (value) {
        'STAFF' => staff,
        'OWNER' => owner,
        'SUPER_ADMIN' => superAdmin,
        _ => client,
      };
}

class AppUser {
  const AppUser({
    required this.id,
    required this.phone,
    required this.role,
    required this.status,
    required this.language,
    this.email,
    this.fullName,
    this.bio,
    this.avatarUrl,
  });

  final String id;
  final String phone;
  final String? email;
  final String? fullName;
  final String? bio;
  final String? avatarUrl;
  final UserRole role;
  final String status;
  final String language;

  factory AppUser.fromJson(Map<String, dynamic> json) => AppUser(
        id: json['id'] as String,
        phone: json['phone'] as String,
        email: json['email'] as String?,
        fullName: json['fullName'] as String?,
        bio: json['bio'] as String?,
        avatarUrl: json['avatarUrl'] as String?,
        role: UserRole.fromApi(json['role'] as String),
        status: json['status'] as String? ?? 'ACTIVE',
        language: json['language'] as String? ?? 'EN',
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'phone': phone,
        'email': email,
        'fullName': fullName,
        'bio': bio,
        'avatarUrl': avatarUrl,
        'role': role.name,
        'status': status,
        'language': language,
      };

  /// Roles round-trip as API enums, so a cached user can be re-read unchanged.
  factory AppUser.fromCache(Map<String, dynamic> json) {
    final roleName = json['role'] as String? ?? 'client';
    return AppUser(
      id: json['id'] as String,
      phone: json['phone'] as String,
      email: json['email'] as String?,
      fullName: json['fullName'] as String?,
      bio: json['bio'] as String?,
      avatarUrl: json['avatarUrl'] as String?,
      role: UserRole.values.firstWhere((role) => role.name == roleName, orElse: () => UserRole.client),
      status: json['status'] as String? ?? 'ACTIVE',
      language: json['language'] as String? ?? 'EN',
    );
  }
}
