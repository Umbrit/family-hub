package com.familyhub.location

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class FamilyLocationModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private fun tell(what: String, why: String? = null) {
    context.sendBroadcast(Intent(context, ControlReceiver::class.java).putExtra("do", what).putExtra("why", why))
  }

  private fun unrestricted(): Boolean =
    (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(context.packageName)

  override fun definition() = ModuleDefinition {
    Name("FamilyLocation")

    // Call while the app is on screen. The settings are saved first, so every wake-up route can use them.
    AsyncFunction("start") { url: String, anon: String, key: String, saver: Boolean ->
      val store = Store.of(context)
      store.set(Store.URL, url)
      store.set(Store.ANON, anon)
      if (key.isNotEmpty()) store.set(Store.KEY, key) // empty = keep the one we have
      store.setFlag(Store.SAVER, saver)
      store.set("off_reason", null)
      store.setFlag(Store.ENABLED, true)
      // started from here rather than from the other process: this one is the one Android sees on screen
      ContextCompat.startForegroundService(context, Intent(context, SharingService::class.java).putExtra("reason", "app"))
      Unit
    }

    AsyncFunction("stop") { why: String ->
      Store.of(context).setFlag(Store.ENABLED, false)
      tell("stop", why)
    }

    /** signing out: nothing of this account stays on the phone */
    AsyncFunction("forget") {
      val store = Store.of(context)
      store.setFlag(Store.ENABLED, false)
      listOf(Store.KEY, Store.SEEN, Store.KEPT, Store.OFFLINE, Store.WATCHED, Store.ACTIVE).forEach { store.set(it, null) }
      store.clearPoints()
      tell("stop", "signed out")
    }

    AsyncFunction("setOpen") { open: Boolean -> tell(if (open) "open" else "closed") }
    AsyncFunction("sync") { -> tell("sync") }

    AsyncFunction("status") {
      val store = Store.of(context)
      @Suppress("DEPRECATION")
      val alive = (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getRunningServices(50)
        .any { it.service.className == SharingService::class.java.name && it.foreground }
      mapOf(
        "enabled" to store.enabled,
        "hasKey" to !store.get(Store.KEY).isNullOrEmpty(),
        "running" to alive,
        "offReason" to store.get("off_reason"),
        "queued" to store.queued(),
        "lastOk" to store.long(Store.LAST_OK).toDouble(),
        "lastFix" to store.long(Store.LAST_FIX).toDouble(),
        "lastError" to store.get(Store.LAST_ERROR),
        "state" to store.get(Store.STATE),
        "unrestricted" to unrestricted(),
      )
    }

    /** Android's own one-tap "let this app run in the background?" question */
    @SuppressLint("BatteryLife")
    AsyncFunction("askUnrestricted") {
      if (!unrestricted()) {
        val activity = appContext.throwingActivity
        val ask = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
        runCatching { activity.startActivity(ask) }.onFailure { activity.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
      }
    }
  }
}
