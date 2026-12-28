package com.familyhub.location

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.location.Location
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

internal fun metres(aLat: Double, aLng: Double, bLat: Double, bLng: Double): Double {
  val dLat = Math.toRadians(bLat - aLat)
  val dLng = Math.toRadians(bLng - aLng)
  val h = sin(dLat / 2).pow(2) + cos(Math.toRadians(aLat)) * cos(Math.toRadians(bLat)) * sin(dLng / 2).pow(2)
  return 2 * 6371000 * asin(sqrt(h))
}

/** Saves fixes and talks to the family server. One request does everything: points up, alerts and rings down. */
internal object Sync {
  private const val HEARTBEAT_MS = 4 * 60_000L
  private const val MIN_MOVE_M = 20.0
  private const val BATCH = 200
  private val worker = Executors.newSingleThreadExecutor()
  private val http = Executors.newCachedThreadPool()

  /** Keep a fix if it says something new: a move, or a sign of life every few minutes. Returns true if kept. */
  fun save(context: Context, l: Location): Boolean {
    val store = Store.of(context)
    val now = System.currentTimeMillis()
    val t = l.time
    // a clock that is far off would hide this person's later positions
    if (t > now + 5 * 60_000 || t < now - 24 * 3600_000L) return false
    store.set(Store.LAST_FIX, now.toString())
    val kept = store.get(Store.KEPT)?.let { runCatching { JSONObject(it) }.getOrNull() }
    if (kept != null) {
      val dt = t - kept.getLong("t")
      if (dt <= 0) return false
      val moved = metres(kept.getDouble("lat"), kept.getDouble("lng"), l.latitude, l.longitude)
      val fast = l.hasSpeed() && l.speed >= 1.5f
      val live = store.flag(Store.WATCHED) && dt >= 10_000
      if (moved < MIN_MOVE_M && !fast && dt < HEARTBEAT_MS && !live) return false
    }
    val j = JSONObject()
      .put("lat", l.latitude).put("lng", l.longitude)
      .put("accuracy", if (l.hasAccuracy()) l.accuracy.toDouble() else JSONObject.NULL)
      .put("speed", if (l.hasSpeed()) l.speed.toDouble() else JSONObject.NULL)
      .put("heading", if (l.hasBearing()) l.bearing.toDouble() else JSONObject.NULL)
      .put("alt", if (l.hasAltitude()) l.altitude else JSONObject.NULL)
      .put("t", t).toString()
    store.set(Store.KEPT, j)
    store.addPoint(t, j)
    return true
  }

  private val waiting = mutableListOf<(Boolean) -> Unit>()
  private var queued = false

  /**
   * Send everything waiting and fetch what's new. One at a time: calls made while another is
   * already queued share it. The phone is kept awake only while this works.
   */
  fun run(context: Context, onDone: ((ok: Boolean) -> Unit)? = null) {
    val app = context.applicationContext
    synchronized(waiting) {
      onDone?.let { waiting.add(it) }
      if (queued) return
      queued = true
    }
    val lock = (app.getSystemService(Context.POWER_SERVICE) as PowerManager)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "familyhub:sync").apply { setReferenceCounted(false); acquire(60_000) }
    worker.execute {
      val callbacks = synchronized(waiting) { queued = false; waiting.toList().also { waiting.clear() } }
      var ok = false
      try {
        ok = sync(app)
      } catch (e: Exception) {
        fail(Store.of(app), e)
      } finally {
        if (lock.isHeld) runCatching { lock.release() }
        callbacks.forEach { cb -> cb(ok) }
      }
    }
  }

  private fun fail(store: Store, e: Exception) {
    store.set(Store.LAST_ERROR, "${System.currentTimeMillis()} ${e.javaClass.simpleName} ${e.message ?: ""}".take(200))
    if (store.get(Store.OFFLINE) == null) store.set(Store.OFFLINE, System.currentTimeMillis().toString())
  }

  private fun sync(context: Context): Boolean {
    val store = Store.of(context)
    for (round in 0 until 20) {
      if (!store.enabled) return false
      val points = store.batch(BATCH)
      val (logTo, log) = store.logBatch(40)
      val battery = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
      val level = battery?.let {
        val scale = it.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        val raw = it.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        if (scale > 0 && raw >= 0) raw.toDouble() / scale else null
      }
      val body = JSONObject()
        .put("p_key", store.get(Store.KEY))
        .put("p_points", JSONArray().apply { points.forEach { put(JSONObject(it.second)) } })
        .put("p_battery", level ?: JSONObject.NULL)
        .put("p_charging", battery?.let { it.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0 } ?: JSONObject.NULL)
        .put("p_offline_since", iso(store.long(Store.OFFLINE)))
        .put("p_active", iso(store.long(Store.ACTIVE)))
        .put("p_seen", store.get(Store.SEEN) ?: JSONObject.NULL)
        .put("p_log", log)
      val reply = JSONObject(call(store, "device_sync", body))

      store.removePoints(points.map { it.first })
      store.removeLog(logTo)
      store.set(Store.OFFLINE, null)
      store.set(Store.LAST_ERROR, null)
      store.set(Store.LAST_OK, System.currentTimeMillis().toString())

      when (reply.optString("device")) {
        "active" -> Unit
        "" -> if (reply.optBoolean("paused")) { SharingService.shutDown(context, "paused"); return true }
        // signed out, replaced by another phone, or this key was renewed: go quiet until the app is opened
        else -> { SharingService.shutDown(context, reply.optString("device")); return true }
      }
      store.setFlag(Store.WATCHED, reply.optBoolean("watched"))
      show(context, store, reply.optJSONArray("notes"))
      if (store.get(Store.SEEN) == null) store.set(Store.SEEN, reply.optString("now"))
      reply.optJSONObject("ring")?.let { Ringer.start(context, it.getString("id"), it.optString("by", "Your family")) }
      if (points.size < BATCH) return true
    }
    return true
  }

  /** One POST with a hard overall deadline (Android's own timeouts don't cover a connection that trickles or DNS that hangs). */
  fun call(store: Store, fn: String, body: JSONObject): String {
    var conn: HttpURLConnection? = null
    val job: Future<String> = http.submit<String> {
      val c = URL("${store.get(Store.URL)}/rest/v1/rpc/$fn").openConnection() as HttpURLConnection
      conn = c
      c.requestMethod = "POST"
      c.connectTimeout = 12_000
      c.readTimeout = 20_000
      c.doOutput = true
      c.useCaches = false
      val anon = store.get(Store.ANON) ?: ""
      c.setRequestProperty("apikey", anon)
      c.setRequestProperty("Authorization", "Bearer $anon")
      c.setRequestProperty("Content-Type", "application/json")
      c.outputStream.use { it.write(body.toString().toByteArray()) }
      val code = c.responseCode
      val text = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
      c.disconnect()
      if (code !in 200..299) throw java.io.IOException("HTTP $code ${text.take(120)}")
      text
    }
    try {
      return job.get(30, TimeUnit.SECONDS)
    } catch (e: java.util.concurrent.ExecutionException) {
      throw (e.cause as? Exception) ?: e
    } catch (e: java.util.concurrent.TimeoutException) {
      job.cancel(true)
      runCatching { conn?.disconnect() }
      throw java.io.IOException("timed out")
    }
  }

  /** ring status, off the sync queue so a slow upload can't delay it */
  fun ring(context: Context, id: String, status: String, answer: (String) -> Unit) {
    val app = context.applicationContext
    http.execute {
      val s = runCatching {
        val store = Store.of(app)
        call(store, "device_ring", JSONObject().put("p_key", store.get(Store.KEY)).put("p_ring", id).put("p_status", status)).trim().trim('"')
      }.getOrDefault("")
      answer(s)
    }
  }

  private fun iso(ms: Long): Any = if (ms <= 0) JSONObject.NULL else java.time.Instant.ofEpochMilli(ms).toString()

  // ---- family alerts ----
  private fun show(context: Context, store: Store, notes: JSONArray?) {
    if (notes == null || notes.length() == 0) return
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    channels(context)
    for (i in 0 until notes.length()) {
      val n = notes.getJSONObject(i)
      val kind = n.optString("kind")
      val data = n.optJSONObject("data") ?: JSONObject()
      val urgent = kind == "sos"
      val b = Notification.Builder(context, if (urgent) "sos" else "alerts")
        .setSmallIcon(icon(context))
        .setColor(Color.parseColor("#4F46E5"))
        .setContentTitle(n.optString("title"))
        .setContentText(n.optString("body"))
        .setStyle(Notification.BigTextStyle().bigText(n.optString("body")))
        .setAutoCancel(true)
        .setWhen(runCatching { java.time.OffsetDateTime.parse(n.optString("at")).toInstant().toEpochMilli() }.getOrDefault(System.currentTimeMillis()))
        .setShowWhen(true)
        .setContentIntent(open(context, link(kind, data), n.optString("id").hashCode()))
      runCatching { nm.notify(n.optString("id"), 1, b.build()) }
      store.set(Store.SEEN, n.optString("at"))
    }
  }

  /** the screen a tapped alert opens */
  private fun link(kind: String, data: JSONObject): String {
    val user = data.optString("user_id").ifEmpty { data.optJSONArray("users")?.optString(0) ?: "" }
    return when {
      kind == "chat" && data.optBoolean("private") && user.isNotEmpty() -> "familyhub:///chat?with=${Uri.encode(user)}&t=${System.currentTimeMillis()}"
      kind == "chat" || kind == "checkin" -> "familyhub:///chat"
      kind == "support" && data.has("feedback_id") -> "familyhub:///report/${data.get("feedback_id")}"
      kind == "ping" -> "familyhub:///?checkin=1"
      user.isNotEmpty() -> "familyhub:///member/${Uri.encode(user)}"
      kind == "place" -> "familyhub:///activity"
      else -> "familyhub:///"
    }
  }

  fun open(context: Context, link: String?, code: Int): PendingIntent {
    val i = (if (link != null) Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(context.packageName) else context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent())
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(context, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  fun icon(context: Context): Int {
    val id = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (id != 0) id else context.applicationInfo.icon
  }

  fun channels(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    // same ids and names as the app creates: whoever gets there first wins, settings are kept
    nm.createNotificationChannel(NotificationChannel("alerts", "Family alerts", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Arrivals, departures, check-ins and messages"
      vibrationPattern = longArrayOf(0, 200, 150, 200)
    })
    nm.createNotificationChannel(NotificationChannel("sos", "SOS emergencies", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Emergency alerts from your family"
      vibrationPattern = longArrayOf(0, 500, 250, 500, 250, 500)
    })
  }

}
