package com.vaultflow.os

import android.app.Notification
import android.content.Context
import android.content.Intent
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.regex.Pattern

class TransactionNotificationService : NotificationListenerService() {

    companion object {
        const val ACTION_AUTO_TX = "com.vaultflow.os.AUTO_TX_RECEIVED"
        private const val PREFS_NAME = "vaultflow_auto_tx"
        private const val KEY_QUEUE = "pending_queue"
        private const val KEY_DEDUP = "recent_dedup"
        private const val DEDUP_WINDOW_MS = 90_000L

        private val IGNORED_PACKAGES = setOf(
            "com.vaultflow.os",
            "com.cashflow.os",
            "com.whatsapp",
            "com.whatsapp.w4b",
            "org.telegram.messenger",
            "org.telegram.messenger.web",
            "com.instagram.android",
            "com.facebook.orca",
            "com.facebook.katana",
            "com.snapchat.android",
            "com.twitter.android",
            "com.discord",
            "com.reddit.frontpage",
            "com.google.android.youtube",
            "com.spotify.music",
            "com.android.systemui"
        )

        private val IGNORE_KEYWORDS = listOf(
            "otp", "one time password", "verification code", "secret code", "login code",
            "cvv", "mpin", "upi pin", "do not share",
            "cashback offer", "win upto", "win up to", "flat ", "% off", "use code",
            "apply now", "pre-approved", "pre approved", "loan offer", "credit limit",
            "claim now", "congratulations", "reward unlocked", "scratch card",
            "has requested", "requested money", "requesting", "collect request",
            "payment request", "approve request", "mandate", "autopay upcoming",
            "due on", "bill generated", "reminder", "emi due",
            "failed", "declined", "unsuccessful", "cancelled", "canceled",
            "could not be processed", "insufficient", "expired", "pending", "rejected"
        )

        private val CREDIT_KEYWORDS = listOf(
            "credited", "received", "deposited", "added to", "refund",
            "sent you", "paid you", "money received", "received from", "credited to",
            "credited with", "credited by"
        )

        private val DEBIT_KEYWORDS = listOf(
            "debited", "paid to", "you paid", "spent", "sent to", "transferred",
            "deducted", "withdrawn", "payment of", "paid rs", "paid ₹", "paid inr",
            "debited by", "debited from", "debited with", "purchase of", "dr."
        )

        private val AMOUNT_PATTERN = Pattern.compile(
            "(?:(?:rs\\.?|inr|₹)\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?))|(?:(?:debited|credited|paid|received|spent|sent|of|by)\\s+(?:rs\\.?|inr|₹)?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?))",
            Pattern.CASE_INSENSITIVE
        )

        private val MERCHANT_PATTERN = Pattern.compile(
            "(?:paid to|sent to|transferred to|to|at|from|by)\\s+([A-Za-z0-9 &._-]{2,32})",
            Pattern.CASE_INSENSITIVE
        )

        fun drainQueue(context: Context): String {
            synchronized(this) {
                val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                val raw = prefs.getString(KEY_QUEUE, "[]") ?: "[]"
                if (raw != "[]") {
                    prefs.edit().putString(KEY_QUEUE, "[]").apply()
                }
                return raw
            }
        }

        fun enqueueSimulated(
            context: Context,
            type: String,
            amount: Double,
            merchant: String,
            accountHint: String
        ) {
            val obj = JSONObject().apply {
                put("tsMs", System.currentTimeMillis())
                put("type", type)
                put("amount", amount)
                put("merchant", merchant.ifBlank { "Test Merchant" })
                put("accountHint", accountHint.ifBlank { "UPI" })
                put("pkg", "simulator")
                put("simulated", true)
            }
            pushToQueue(context, obj, skipDedup = true)
        }

        private fun pushToQueue(context: Context, item: JSONObject, skipDedup: Boolean = false) {
            synchronized(this) {
                val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                val now = System.currentTimeMillis()
                val sig = "${item.optString("type")}_${String.format(Locale.US, "%.2f", item.optDouble("amount"))}"

                if (!skipDedup) {
                    val dedupRaw = prefs.getString(KEY_DEDUP, "{}") ?: "{}"
                    val dedupObj = try { JSONObject(dedupRaw) } catch (_: Exception) { JSONObject() }

                    val lastTs = dedupObj.optLong(sig, 0L)
                    if (lastTs > 0L && (now - lastTs) < DEDUP_WINDOW_MS) {
                        return
                    }

                    val pruned = JSONObject()
                    val keys = dedupObj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        val ts = dedupObj.optLong(k, 0L)
                        if (now - ts < DEDUP_WINDOW_MS * 2) {
                            pruned.put(k, ts)
                        }
                    }
                    pruned.put(sig, now)
                    prefs.edit().putString(KEY_DEDUP, pruned.toString()).apply()
                }

                val queueRaw = prefs.getString(KEY_QUEUE, "[]") ?: "[]"
                val arr = try { JSONArray(queueRaw) } catch (_: Exception) { JSONArray() }
                arr.put(item)

                val trimmed = JSONArray()
                val start = (arr.length() - 100).coerceAtLeast(0)
                for (i in start until arr.length()) {
                    trimmed.put(arr.get(i))
                }
                prefs.edit().putString(KEY_QUEUE, trimmed.toString()).apply()

                val intent = Intent(ACTION_AUTO_TX).apply {
                    setPackage(context.packageName)
                }
                context.sendBroadcast(intent)
            }
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (IGNORED_PACKAGES.contains(pkg)) return
        if ((sbn.notification.flags and Notification.FLAG_ONGOING_EVENT) != 0) return

        val extras = sbn.notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim() ?: ""
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim() ?: ""
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim() ?: ""
        val body = if (bigText.length > text.length) bigText else text
        val combined = "$title $body".trim()
        if (combined.length < 8) return

        val lower = combined.lowercase(Locale.US)

        for (bad in IGNORE_KEYWORDS) {
            if (lower.contains(bad)) return
        }

        val hasCredit = CREDIT_KEYWORDS.any { lower.contains(it) }
        val hasDebit = DEBIT_KEYWORDS.any { lower.contains(it) }
        if (!hasCredit && !hasDebit) return

        val txType = when {
            hasCredit && !hasDebit -> "CREDIT"
            hasDebit && !hasCredit -> "DEBIT"
            else -> {
                val cIdx = CREDIT_KEYWORDS.map { lower.indexOf(it) }.filter { it >= 0 }.minOrNull() ?: Int.MAX_VALUE
                val dIdx = DEBIT_KEYWORDS.map { lower.indexOf(it) }.filter { it >= 0 }.minOrNull() ?: Int.MAX_VALUE
                if (cIdx < dIdx) "CREDIT" else "DEBIT"
            }
        }

        val matcher = AMOUNT_PATTERN.matcher(combined)
        var amount = 0.0
        while (matcher.find()) {
            val rawNum = matcher.group(1) ?: matcher.group(2) ?: continue
            val parsed = rawNum.replace(",", "").toDoubleOrNull() ?: continue
            if (parsed in 1.0..10_000_000.0) {
                amount = parsed
                break
            }
        }
        if (amount <= 0.0) return

        val merchant = extractMerchant(title, body, txType)
        val accountHint = detectAccountHint(pkg, combined)

        val item = JSONObject().apply {
            put("tsMs", sbn.postTime.takeIf { it > 0L } ?: System.currentTimeMillis())
            put("type", txType)
            put("amount", amount)
            put("merchant", merchant)
            put("accountHint", accountHint)
            put("pkg", pkg)
            put("simulated", false)
        }
        pushToQueue(applicationContext, item, skipDedup = false)
    }

    private fun extractMerchant(title: String, body: String, txType: String): String {
        val m = MERCHANT_PATTERN.matcher(body)
        if (m.find()) {
            val raw = m.group(1)?.trim() ?: ""
            val cleaned = raw
                .replace(Regex("\\b(on|via|using|upi|ref|a/c|acct|account|avl|bal|balance)\\b.*", RegexOption.IGNORE_CASE), "")
                .trim(' ', '.', '-', ',', ':')
            if (cleaned.length in 2..30 && !cleaned.matches(Regex("^[0-9xX*]+$"))) {
                return cleaned
            }
        }
        if (title.isNotBlank() && title.length <= 28 && !title.lowercase(Locale.US).contains("bank")) {
            return title.trim()
        }
        return if (txType == "CREDIT") "Auto Credit" else "Auto UPI"
    }

    private fun detectAccountHint(pkg: String, text: String): String {
        val lower = text.lowercase(Locale.US)
        return when {
            lower.contains("sbi") -> "SBI"
            lower.contains("hdfc") -> "HDFC"
            lower.contains("icici") -> "ICICI"
            lower.contains("axis") -> "Axis"
            lower.contains("kotak") -> "Kotak"
            lower.contains("pnb") -> "PNB"
            lower.contains("bob") || lower.contains("baroda") -> "BOB"
            lower.contains("canara") -> "Canara"
            lower.contains("fampay") -> "FamPay"
            pkg.contains("paisa") -> "GPay"
            pkg.contains("phonepe") -> "PhonePe"
            pkg.contains("paytm") -> "Paytm"
            pkg.contains("cred") || pkg.contains("dreamplug") -> "CRED"
            else -> "UPI"
        }
    }
}
