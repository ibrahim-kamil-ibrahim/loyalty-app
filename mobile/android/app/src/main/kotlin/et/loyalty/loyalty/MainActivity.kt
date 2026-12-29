package et.loyalty.loyalty

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterFragmentActivity() {
    private var pendingSmsPermissionResult: MethodChannel.Result? = null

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
        private const val SMS_PERMISSION_REQUEST = 4501
    }
}
