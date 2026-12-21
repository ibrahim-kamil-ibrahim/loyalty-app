package et.loyalty.loyalty

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterFragmentActivity() {
    /**
     * Creates the Android notification channel that background FCM messages
     * post to. The channel id must match `PushService.channelId` in the Dart
     * app (and `ANDROID_NOTIFICATION_CHANNEL_ID` in the backend); the name is
     * passed from Dart so it follows the in-app language.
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
    }

    private fun createNotificationChannel(id: String, name: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH)
        val manager = getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(channel)
    }

    companion object {
        private const val CHANNEL_NAMESPACE = "loyalty/push"
    }
}
