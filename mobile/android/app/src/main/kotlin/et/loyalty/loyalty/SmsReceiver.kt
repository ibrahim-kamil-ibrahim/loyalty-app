package et.loyalty.loyalty

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Telephony
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/**
 * Queues payment-looking SMS notifications while the owner has explicitly
 * enabled Smart Payment Rewards monitoring.
 *
 * Privacy safeguards:
 *  - disabled by default; the receiver is a no-op until the owner enables it;
 *  - OTP-only / password / PIN messages are dropped; payment alerts that merely
 *    say "do not share your OTP/PIN" are still recognized as payments;
 *  - only a bounded queue (50) of sender/body/receivedAt is kept in app-private
 *    prefs until the Flutter app drains it and clears the queue;
 *  - the Dart layer re-validates every message and never keeps raw SMS.
 */
class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
            context.checkSelfPermission(Manifest.permission.RECEIVE_SMS) !=
            PackageManager.PERMISSION_GRANTED
        ) return

        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        val parts = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        if (parts.isEmpty()) return
        val sender = parts.firstNotNullOfOrNull { it.displayOriginatingAddress } ?: return
        val body = parts.joinToString("") { it.displayMessageBody ?: "" }.trim()
        if (body.isEmpty()) return
        val receivedAt = parts.firstOrNull()?.timestampMillis?.takeIf { it > 0 }
            ?: System.currentTimeMillis()
        val lower = body.lowercase()

        // Diagnostics only (timestamps/counts, never message content).
        prefs.edit().putLong(KEY_LAST_RECEIVED_AT, receivedAt).commit()

        // Login OTP auto-fill: only active for a short window while the user is
        // waiting for a WAFA verification or redemption code.
        if (prefs.getBoolean(KEY_OTP_CAPTURE, false) &&
            OTP_CAPTURE_HINT_REGEX.containsMatchIn(lower)
        ) {
            val code = OTP_CODE_REGEX.find(body)?.groupValues?.get(1)
            if (code != null) {
                prefs.edit().putString(KEY_PENDING_OTP, code).apply()
            }
        }

        if (!prefs.getBoolean(KEY_MONITORING, false)) return

        val isCreditCue = CREDIT_HINT_REGEX.containsMatchIn(lower)
        val hasCurrencyCue = CURRENCY_HINT_REGEX.containsMatchIn(lower)
        val isPaymentLike = isCreditCue && hasCurrencyCue &&
            PAYMENT_HINT_REGEX.containsMatchIn(lower)

        // Payment SMS often ends with "Do not share your OTP/PIN". Only drop a
        // message as OTP/password when it is NOT a credit-payment alert.
        if (OTP_REGEX.containsMatchIn(lower) && !isPaymentLike) return

        val senderLower = sender.lowercase()
        val senderKnown = KNOWN_SENDERS.any { senderLower.contains(it) }
        // Unknown senders are queued only for strong payment-looking alerts;
        // Dart marks them UNRECOGNIZED (never rewarded) so the owner can see
        // the SMS arrived. Unrelated messages are dropped.
        if (!senderKnown && !isPaymentLike) return
        if (!PAYMENT_HINT_REGEX.containsMatchIn(lower)) return

        try {
            val queue = JSONArray(prefs.getString(KEY_PENDING, "[]") ?: "[]")
            val entry = JSONObject()
                .put("sender", sender)
                .put("body", body.take(2000))
                .put("receivedAt", receivedAt)
            queue.put(entry)
            val trimmed = JSONArray()
            val start = maxOf(0, queue.length() - MAX_QUEUE)
            for (i in start until queue.length()) trimmed.put(queue.get(i))
            // commit() so a process kill right after the broadcast cannot lose
            // the queued SMS before it hits disk.
            prefs.edit()
                .putString(KEY_PENDING, trimmed.toString())
                .putLong(KEY_LAST_QUEUED_AT, receivedAt)
                .commit()
            Log.d(TAG, "queued payment-like SMS (queue=${trimmed.length()})")
        } catch (e: Exception) {
            Log.w(TAG, "failed to queue SMS", e)
        }
    }

    companion object {
        const val PREFS_NAME = "wafa_sms"
        const val KEY_MONITORING = "monitoring_enabled"
        const val KEY_PENDING = "pending_messages"
        const val KEY_REQUESTED = "permission_requested"
        const val KEY_OTP_CAPTURE = "otp_capture_enabled"
        const val KEY_PENDING_OTP = "pending_otp_code"
        const val KEY_LAST_RECEIVED_AT = "last_sms_received_at"
        const val KEY_LAST_QUEUED_AT = "last_sms_queued_at"
        private const val MAX_QUEUE = 50
        private const val TAG = "WafaSms"

        private val OTP_REGEX = Regex(
            "\\b(otp|one[\\s-]?time|verification\\s*code|verify\\s*code|password|passcode|pin)\\b"
        )
        private val OTP_CAPTURE_HINT_REGEX = Regex(
            "verification\\s*code|redemption\\s*code"
        )
        private val OTP_CODE_REGEX = Regex("\\b(\\d{6})\\b")
        private val CURRENCY_HINT_REGEX = Regex("\\b(etb|birr)\\b|\\betb\\s*[0-9]|ብር")
        private val CREDIT_HINT_REGEX = Regex(
            "\\b(credited|received|deposited|deposit|transferred to you|sent you|added to your account)\\b"
        )
        private val PAYMENT_HINT_REGEX = Regex(
            "\\b(etb|birr|credited|received|debited|paid|sent|transferred|withdrawn|deposit)\\b|ብር"
        )
        private val KNOWN_SENDERS = listOf(
            "cbe", "awash", "dashen", "abyssinia", "boa", "wegagen", "zemen",
            "hibret", "united bank", "bunna", "berhan", "coop", "oromia",
            "enat", "ahadu", "telebirr", "ebirr", "e-birr", "kaafi", "coopay", "siinqee",
            "cbo", "zamzam", "zam zam", "127"
        )
    }
}
