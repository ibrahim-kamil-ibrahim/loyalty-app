import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Release signing is opt-in: android/key.properties or the ANDROID_KEYSTORE_*
// environment variables (see docs/android-release.md) sign the release build;
// otherwise it falls back to the debug keys so `flutter run --release` still
// works for demos. Environment variables win over the file (CI / secrets).
val keystorePropertiesFile = rootProject.file("key.properties")
val keystoreProperties = Properties().apply {
    if (keystorePropertiesFile.exists()) {
        FileInputStream(keystorePropertiesFile).use { load(it) }
    }
}
fun signingValue(property: String, env: String): String? =
    System.getenv(env)?.takeIf { it.isNotBlank() }
        ?: keystoreProperties.getProperty(property)?.takeIf { it.isNotBlank() }

val releaseStoreFile = signingValue("storeFile", "ANDROID_KEYSTORE_PATH")
val hasReleaseKeystore = releaseStoreFile != null

android {
    namespace = "et.loyalty.loyalty"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "et.loyalty.loyalty"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        create("release") {
            if (releaseStoreFile != null) {
                val alias = signingValue("keyAlias", "ANDROID_KEY_ALIAS")
                val storePass = signingValue("storePassword", "ANDROID_KEYSTORE_PASSWORD")
                val keyPass = signingValue("keyPassword", "ANDROID_KEY_PASSWORD")
                require(alias != null && storePass != null && keyPass != null) {
                    "Release signing needs keyAlias/storePassword/keyPassword in " +
                        "key.properties (or ANDROID_KEY_ALIAS/ANDROID_KEYSTORE_PASSWORD/" +
                        "ANDROID_KEY_PASSWORD) once a keystore is configured."
                }
                keyAlias = alias
                keyPassword = keyPass
                storeFile = file(releaseStoreFile)
                storePassword = storePass
            }
        }
    }

    buildTypes {
        release {
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            signingConfig = if (hasReleaseKeystore) {
                signingConfigs.getByName("release")
            } else {
                // No keystore configured: keep release builds runnable for
                // internal demos. Store uploads require a real keystore.
                signingConfigs.getByName("debug")
            }
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
