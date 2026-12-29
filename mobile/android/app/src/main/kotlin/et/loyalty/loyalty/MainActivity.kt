package et.loyalty.loyalty

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterFragmentActivity() {
    private var pendingSmsPermissionResult: MethodChannel.Result? = null
    private var shareChannel: MethodChannel? = null
    private var pendingShare: MutableMap<String, Any?>? = null
    private var shareListenerReady = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        pruneShareCache()
        // Only extract a share from the launching intent once; restored
        // activity state or a recents relaunch must not replay it.
        handleShareIntent(intent, savedInstanceState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent, null)
    }

    private fun handleShareIntent(intent: Intent?, savedInstanceState: Bundle?) {
        if (intent == null) return
        if (intent.action != Intent.ACTION_SEND) return
        val fromHistory = (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
        if (savedInstanceState != null || fromHistory) {
            sanitizeShareIntent(intent)
            return
        }
        val payload = buildSharePayload(intent)
        sanitizeShareIntent(intent)
        if (payload != null) deliverShare(payload)
    }

    private fun sanitizeShareIntent(intent: Intent) {
        intent.action = Intent.ACTION_MAIN
        intent.removeExtra(Intent.EXTRA_TEXT)
        intent.removeExtra(Intent.EXTRA_STREAM)
        intent.removeExtra(Intent.EXTRA_TITLE)
        intent.clipData = null
        setIntent(intent)
    }

    private fun shareError(code: String): MutableMap<String, Any?> =
        mutableMapOf(
            "shareId" to UUID.randomUUID().toString(),
            "kind" to "error",
            "errorCode" to code,
        )

    private fun buildSharePayload(intent: Intent): MutableMap<String, Any?>? {
        val shareId = UUID.randomUUID().toString()
        val type = (intent.type ?: intent.clipData?.description?.getMimeType(0) ?: "*/*").lowercase()

        if (intent.clipData != null && intent.clipData!!.itemCount > 1) {
            return shareError("MULTI_ITEM_NOT_SUPPORTED")
        }
        val streamRaw = intent.extras?.get(Intent.EXTRA_STREAM)
        val uri: Uri? = when (streamRaw) {
            is Uri -> streamRaw
            is Array<*> -> {
                if (streamRaw.size > 1) return shareError("MULTI_ITEM_NOT_SUPPORTED")
                streamRaw.firstOrNull() as? Uri
            }
            is ArrayList<*> -> {
                if (streamRaw.size > 1) return shareError("MULTI_ITEM_NOT_SUPPORTED")
                streamRaw.firstOrNull() as? Uri
            }
            else -> intent.clipData?.takeIf { it.itemCount == 1 }?.getItemAt(0)?.uri
        }

        if (type.startsWith("text/")) {
            val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() ?: ""
            if (text.isBlank()) return shareError("UNSUPPORTED_CONTENT")
            if (text.length > MAX_SHARE_TEXT_CHARS) return shareError("TEXT_TOO_LONG")
            return mutableMapOf(
                "shareId" to shareId,
                "kind" to "text",
                "text" to text,
            )
        }

        if (type.startsWith("image/")) {
            if (uri == null) return shareError("INVALID_IMAGE")
            val resolver = contentResolver
            val mime = (resolver.getType(uri) ?: type).lowercase()
            if (!mime.startsWith("image/")) return shareError("INVALID_MIME")
            val sizeHint = try {
                resolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1L
            } catch (_: Exception) {
                -1L
            }
            if (sizeHint > MAX_SHARE_IMAGE_BYTES) return shareError("IMAGE_TOO_LARGE")
            val dir = File(cacheDir, SHARE_CACHE_DIR).apply { mkdirs() }
            val ext = when (mime) {
                "image/jpeg", "image/jpg" -> ".jpg"
                "image/png" -> ".png"
                "image/webp" -> ".webp"
                "image/gif" -> ".gif"
                else -> ".img"
            }
            val outFile = File(dir, shareId + ext)
            var copied = 0L
            try {
                val input = resolver.openInputStream(uri) ?: run {
                    outFile.delete()
                    return shareError("INVALID_IMAGE")
                }
                input.use { inputStream ->
                    FileOutputStream(outFile).use { output ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            val read = inputStream.read(buffer)
                            if (read < 0) break
                            copied += read
                            if (copied > MAX_SHARE_IMAGE_BYTES) {
                                throw IllegalStateException("too_large")
                            }
                            output.write(buffer, 0, read)
                        }
                    }
                }
            } catch (e: Exception) {
                outFile.delete()
                return shareError(
                    if (e.message == "too_large") "IMAGE_TOO_LARGE" else "INVALID_IMAGE"
                )
            }
            if (copied <= 0L) {
                outFile.delete()
                return shareError("INVALID_IMAGE")
            }
            return mutableMapOf(
                "shareId" to shareId,
                "kind" to "image",
                "path" to outFile.absolutePath,
                "mime" to mime,
                "byteSize" to copied,
            )
        }
        return shareError("UNSUPPORTED_CONTENT")
    }

    private fun deliverShare(payload: MutableMap<String, Any?>) {
        pendingShare = payload
        if (shareListenerReady) {
            try {
                shareChannel?.invokeMethod("onShare", payload)
            } catch (_: Exception) {
                // Dart can still pull the pending share.
            }
        }
    }

    private fun pruneShareCache() {
        try {
            val dir = File(cacheDir, SHARE_CACHE_DIR)
            if (!dir.exists()) return
            dir.listFiles()?.forEach { it.delete() }
        } catch (_: Exception) {
            // Best-effort temp cleanup.
        }
    }

    /**
     * Creates the Android notification channel that background FCM messages
     * post to. The channel id must match `PushService.channelId` in the Dart
     * app (and `ANDROID_NOTIFICATION_CHANNEL_ID` in the backend); the name is
     * passed from Dart so it follows the in-app language.
     *
     * Also exposes the owner app's SMS monitoring bridge (`wafa/sms`). SMS
     * permission is only requested when the owner explicitly enables Smart
     * Payment Rewards monitoring.
     */
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL_NAMESPACE)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "createNotificationChannel" -> {
                        val id = call.argument<String>("id")
                        val name = call.argument<String>("name")
                        if (id.isNullOrEmpty() || name.isNullOrEmpty()) {
                            result.error("bad_args", "id and name are required", null)
                        } else {
                            createNotificationChannel(id, name)
                            result.success(null)
                        }
                    }
                    else -> result.notImplemented()
                }
            }

        shareChannel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, SHARE_CHANNEL)
        shareChannel?.setMethodCallHandler { call, result ->
            when (call.method) {
                "setListenerReady" -> {
                    shareListenerReady = true
                    result.success(null)
                }
                "getPendingShare" -> result.success(pendingShare)
                "consumeShare" -> {
                    val shareId = call.argument<String>("shareId")
                    if (shareId != null && pendingShare?.get("shareId") == shareId) {
                        pendingShare = null
                    }
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, SMS_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "permissionStatus" -> result.success(smsPermissionStatus())
                    "requestPermission" -> requestSmsPermission(result)
                    "setMonitoringEnabled" -> {
                        val enabled = call.argument<Boolean>("enabled") ?: false
                        val prefs = getSharedPreferences(SmsReceiver.PREFS_NAME, MODE_PRIVATE)
                        val editor = prefs.edit().putBoolean(SmsReceiver.KEY_MONITORING, enabled)
                        if (!enabled) editor.remove(SmsReceiver.KEY_PENDING)
                        editor.apply()
                        result.success(null)
                    }
                    "setOtpCapture" -> {
                        val enabled = call.argument<Boolean>("enabled") ?: false
                        val prefs = getSharedPreferences(SmsReceiver.PREFS_NAME, MODE_PRIVATE)
                        val editor = prefs.edit().putBoolean(SmsReceiver.KEY_OTP_CAPTURE, enabled)
                        if (!enabled) editor.remove(SmsReceiver.KEY_PENDING_OTP)
                        editor.apply()
                        result.success(null)
                    }
                    "getPendingOtp" -> {
                        val prefs = getSharedPreferences(SmsReceiver.PREFS_NAME, MODE_PRIVATE)
                        result.success(prefs.getString(SmsReceiver.KEY_PENDING_OTP, null))
                    }
                    "clearPendingOtp" -> {
                        val prefs = getSharedPreferences(SmsReceiver.PREFS_NAME, MODE_PRIVATE)
                        prefs.edit().remove(SmsReceiver.KEY_PENDING_OTP).apply()
                        result.success(null)
                    }
                    "getPendingMessages" -> {
                        val prefs = getSharedPreferences(SmsReceiver.PREFS_NAME, MODE_PRIVATE)
                        result.success(prefs.getString(SmsReceiver.KEY_PENDING, "[]") ?: "[]")
                    }
                    "clearPendingMessages" -> {
                        val prefs = getSharedPreferences(SmsReceiver.PREFS_NAME, MODE_PRIVATE)
                        prefs.edit().remove(SmsReceiver.KEY_PENDING).apply()
                        result.success(null)
                    }
                    "openAppSettings" -> {
                        val intent = Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:$packageName")
                        )
                        startActivity(intent)
                        result.success(null)
                    }
                    "openBatterySettings" -> {
                        try {
                            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                        } catch (_: Exception) {
                            startActivity(
                                Intent(
                                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                    Uri.parse("package:$packageName")
                                )
                            )
                        }
                        result.success(null)
                    }
                    "batteryOptimizationStatus" -> result.success(batteryOptimizationStatus())
                    "smsDiagnostics" -> {
                        val prefs = getSharedPreferences(SmsReceiver.PREFS_NAME, MODE_PRIVATE)
                        val queue = try {
                            org.json.JSONArray(prefs.getString(SmsReceiver.KEY_PENDING, "[]") ?: "[]").length()
                        } catch (_: Exception) {
                            0
                        }
                        result.success(
                            mapOf(
                                "lastReceivedAt" to prefs.getLong(SmsReceiver.KEY_LAST_RECEIVED_AT, 0L),
                                "lastQueuedAt" to prefs.getLong(SmsReceiver.KEY_LAST_QUEUED_AT, 0L),
                                "pendingCount" to queue,
                                "monitoringEnabled" to prefs.getBoolean(SmsReceiver.KEY_MONITORING, false),
                            )
                        )
                    }
                    else -> result.notImplemented()
                }
            }
    }

    private fun smsPermissionStatus(): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
            checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED
        ) {
            return "granted"
        }
        val prefs = getSharedPreferences(SmsReceiver.PREFS_NAME, MODE_PRIVATE)
        val requested = prefs.getBoolean(SmsReceiver.KEY_REQUESTED, false)
        val canAskAgain = shouldShowRequestPermissionRationale(Manifest.permission.RECEIVE_SMS)
        return if (requested && !canAskAgain) "permanentlyDenied" else "denied"
    }

    private fun requestSmsPermission(result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
            checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED
        ) {
            result.success("granted")
            return
        }
        if (smsPermissionStatus() == "permanentlyDenied") {
            result.success("permanentlyDenied")
            return
        }
        if (pendingSmsPermissionResult != null) {
            result.error("busy", "A permission request is already in progress", null)
            return
        }
        val prefs = getSharedPreferences(SmsReceiver.PREFS_NAME, MODE_PRIVATE)
        prefs.edit().putBoolean(SmsReceiver.KEY_REQUESTED, true).apply()
        pendingSmsPermissionResult = result
        requestPermissions(arrayOf(Manifest.permission.RECEIVE_SMS), SMS_PERMISSION_REQUEST)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != SMS_PERMISSION_REQUEST) return
        val pending = pendingSmsPermissionResult ?: return
        pendingSmsPermissionResult = null
        val granted = grantResults.isNotEmpty() &&
            grantResults[0] == PackageManager.PERMISSION_GRANTED
        val status = when {
            granted -> "granted"
            !shouldShowRequestPermissionRationale(Manifest.permission.RECEIVE_SMS) -> "permanentlyDenied"
            else -> "denied"
        }
        pending.success(status)
    }

    private fun batteryOptimizationStatus(): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return "ignoring"
        val power = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return "unknown"
        return if (power.isIgnoringBatteryOptimizations(packageName)) "ignoring" else "optimized"
    }

    private fun createNotificationChannel(id: String, name: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH)
        val manager = getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(channel)
    }

    companion object {
        private const val CHANNEL_NAMESPACE = "loyalty/push"
        private const val SMS_CHANNEL = "wafa/sms"
        private const val SHARE_CHANNEL = "wafa/share"
        private const val SHARE_CACHE_DIR = "wafa_share_cache"
        private const val MAX_SHARE_TEXT_CHARS = 4000
        private const val MAX_SHARE_IMAGE_BYTES = 10L * 1024L * 1024L
        private const val SMS_PERMISSION_REQUEST = 4501
    }
}
