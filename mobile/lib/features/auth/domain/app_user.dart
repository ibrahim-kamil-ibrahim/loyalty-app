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

/// Minimal business reference returned by `GET /me` for owners.
class OwnedBusinessRef {
  const OwnedBusinessRef({
    required this.id,
    required this.name,
    required this.status,
  });

  final String id;
  final String name;
  final String status;

  factory OwnedBusinessRef.fromJson(Map<String, dynamic> json) => OwnedBusinessRef(
        id: json['id'] as String,
        name: json['name'] as String? ?? 'Business',
        status: json['status'] as String? ?? 'PENDING',
      );

  Map<String, dynamic> toJson() => {'id': id, 'name': name, 'status': status};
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
    this.ownedBusinesses = const [],
    this.staffBusinessId,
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
  final List<OwnedBusinessRef> ownedBusinesses;
  final String? staffBusinessId;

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
        ownedBusinesses: (json['ownedBusinesses'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(OwnedBusinessRef.fromJson)
            .toList(growable: false),
        staffBusinessId: json['staffBusinessId'] as String?,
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
        'ownedBusinesses': ownedBusinesses.map((b) => b.toJson()).toList(),
        'staffBusinessId': staffBusinessId,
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
      role: UserRole.values.firstWhere(
        (role) => role.name == roleName,
        orElse: () => UserRole.client,
      ),
      status: json['status'] as String? ?? 'ACTIVE',
      language: json['language'] as String? ?? 'EN',
      ownedBusinesses: (json['ownedBusinesses'] as List<dynamic>? ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(OwnedBusinessRef.fromJson)
          .toList(growable: false),
      staffBusinessId: json['staffBusinessId'] as String?,
    );
  }
}
