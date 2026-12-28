package com.familyhub.location

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.hardware.Sensor
import android.hardware.SensorManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority

/**
 * The always-on part. Runs in its own process with no React Native in it.
 *
 * Moving: a fix every 10 s (5 s while family are watching the map, 1 s while the app is open).
 * Still: Wi-Fi/mobile positions once a minute (no GPS, so it costs next to nothing); the phone's
 * own motion sensor, a geofence or a changed position switches straight back to moving.
 * None of those can be relied on alone (Play services repeats an old position, freshly dated, when
 * it has no Wi-Fi or mobile fix), so while still, GPS also takes a quick look: when a position is
 * vague, when Wi-Fi drops or changes, when the phone is picked up, and every 10 minutes anyway.
 * Any fix worth keeping is uploaded at once.
 */
class SharingService : Service() {
  private val main = Handler(Looper.getMainLooper())
  private lateinit var store: Store
  private lateinit var fused: FusedLocationProviderClient
  private var ready = false

  private var moving = true
  private var movingUntil = 0L
  private var anchor: Location? = null
  private var requested = -1L
  private var requestedPrecise = false
  private var requestedAt = 0L
  private var checkedAt = 0L
  private var checkGap = CHECK_MIN_MS
  private var lookUntil = 0L
  private var lastFixAt = 0L
  private var lastSync = 0L

  /** Android's own GPS, used only while Google Play services gives us nothing */
  private var backup = false
  private val backupListener = LocationListener { onFix(it, fromBackup = true) }

  @SuppressLint("MissingPermission")
  private fun setBackup(on: Boolean) {
    val lm = getSystemService(LOCATION_SERVICE) as LocationManager
    if (!on) {
      if (backup) runCatching { lm.removeUpdates(backupListener) }
      backup = false
      return
    }
    if (!backup) store.log("Play services gives no location: using the phone's own")
    backup = true
    for (p in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
      runCatching { if (lm.isProviderEnabled(p)) lm.requestLocationUpdates(p, interval(), 0f, backupListener, Looper.getMainLooper()) }
    }
  }

  private val callback = object : LocationCallback() {
    override fun onLocationResult(result: LocationResult) = result.locations.forEach { onFix(it) }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    store = Store.of(this)
    fused = LocationServices.getFusedLocationProviderClient(this)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Android insists on this within seconds of starting, whatever happens next
    if (!promote()) {
      stopSelf()
      return START_NOT_STICKY
    }
    if (!store.enabled) {
      quit()
      return START_NOT_STICKY
    }
    instance = this
    if (!ready) {
      ready = true
      noteExits()
      store.log("start ${intent?.getStringExtra("reason") ?: "restarted by Android"}")
      begin()
    } else {
      onTick(intent?.getStringExtra("reason") ?: "start")
    }
    return START_STICKY
  }

  private fun promote(): Boolean = try {
    if (Build.VERSION.SDK_INT >= 26) {
      val nm = getSystemService(NotificationManager::class.java)
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Location sharing", NotificationManager.IMPORTANCE_MIN).apply {
        description = "Keeps your location up to date for your family"
        setShowBadge(false)
      })
    }
    val n = Notification.Builder(this, CHANNEL)
      .setSmallIcon(Sync.icon(this)).setColor(Color.parseColor("#4F46E5"))
      .setContentTitle("Family Hub").setContentText("Location on")
      .setOngoing(true).setShowWhen(false).setCategory(Notification.CATEGORY_SERVICE)
      .setContentIntent(Sync.open(this, null, 1)).build()
    ServiceCompat.startForeground(this, NOTE_ID, n, if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0)
    true
  } catch (e: Exception) {
    // no location permission, or Android refused: the alarm tries again
    Store.of(this).log("not promoted: ${e.javaClass.simpleName} ${e.message}")
    false
  }

  private fun begin() {
    movingUntil = SystemClock.elapsedRealtime() + 2 * 60_000 // settle in quickly after any start
    val filter = IntentFilter().apply {
      addAction(Intent.ACTION_USER_PRESENT)
      addAction(Intent.ACTION_SCREEN_ON)
      addAction(Intent.ACTION_POWER_CONNECTED)
      addAction(Intent.ACTION_POWER_DISCONNECTED)
      addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED)
    }
    ContextCompat.registerReceiver(this, phoneEvents, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
    armMotion()
    runCatching {
      val wifi = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build()
      getSystemService(ConnectivityManager::class.java).registerNetworkCallback(wifi, network)
    }
    request()
    Wake.nets(this)
    onTick("begin")
    main.postDelayed(poll, POLL_MS)
  }

  private val phoneEvents = object : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
      // unlocking it or plugging it in/out means someone is there (the screen can light up by itself)
      if (i.action in setOf(Intent.ACTION_USER_PRESENT, Intent.ACTION_POWER_CONNECTED, Intent.ACTION_POWER_DISCONNECTED)) {
        store.set(Store.ACTIVE, System.currentTimeMillis().toString())
        lookSoon()
      }
      onTick("phone")
    }
  }

  // ---- how often ----
  private fun interval(): Long {
    val now = SystemClock.elapsedRealtime()
    val saver = store.flag(Store.SAVER)
    return when {
      now < openUntil -> if (moving) 1_000 else 5_000
      now < lookUntil -> 5_000
      moving && store.flag(Store.WATCHED) -> 5_000
      moving -> if (saver) 30_000 else 10_000
      store.flag(Store.WATCHED) -> 15_000
      else -> if (saver) 5 * 60_000 else 60_000
    }
  }

  /** GPS only when it's needed: on the move, or while someone is looking */
  private fun precise() = moving || SystemClock.elapsedRealtime() < maxOf(openUntil, lookUntil) || store.flag(Store.WATCHED)

  @SuppressLint("MissingPermission")
  private fun request(force: Boolean = false) {
    val ms = interval()
    if (!force && ms == requested && precise() == requestedPrecise) return
    requested = ms
    requestedPrecise = precise()
    if (backup) setBackup(true)
    requestedAt = SystemClock.elapsedRealtime()
    try {
      fused.requestLocationUpdates(
        LocationRequest.Builder(if (precise()) Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY, ms).setMinUpdateIntervalMillis(ms / 2).setMaxUpdateDelayMillis(0).build(),
        callback, Looper.getMainLooper(),
      ).addOnFailureListener {
        store.log("location request refused: ${it.message}")
        requested = -1
      }
    } catch (e: SecurityException) {
      store.log("no location permission")
      requested = -1
    }
  }

  private fun setMoving(on: Boolean) {
    if (on) {
      movingUntil = SystemClock.elapsedRealtime() + 5 * 60_000
      checkGap = CHECK_MIN_MS
      lookUntil = 0
    }
    if (moving == on) return
    moving = on
    if (!on) {
      armMotion()
      anchor?.let { Wake.fence(this, it.latitude, it.longitude) }
    }
    request()
  }

  /** the phone's low-power "someone has started moving" sensor; it fires once, then has to be armed again */
  private val motion = object : TriggerEventListener() {
    override fun onTrigger(event: TriggerEvent?) {
      store.set(Store.ACTIVE, System.currentTimeMillis().toString())
      setMoving(true)
    }
  }

  private fun armMotion() {
    runCatching {
      val sm = getSystemService(SENSOR_SERVICE) as SensorManager
      sm.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION)?.let { sm.requestTriggerSensor(motion, it) }
    }
  }

  /** a quick GPS look while still: up to 30 seconds, less if it answers sooner */
  private fun look() {
    if (moving) return
    checkedAt = SystemClock.elapsedRealtime()
    lookUntil = checkedAt + 30_000
    request()
    main.postDelayed({ request() }, 31_000)
  }

  private fun lookSoon() {
    if (!moving && SystemClock.elapsedRealtime() - checkedAt > 60_000) look()
  }

  private val network = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(n: Network) = main.post { lookSoon() }.let { }
    override fun onLost(n: Network) = main.post { lookSoon() }.let { }
  }

  private fun onFix(l: Location, fromBackup: Boolean = false) {
    if (!fromBackup && backup) {
      store.log("Play services is back")
      setBackup(false)
    }
    lastFixAt = SystemClock.elapsedRealtime()
    val acc = if (l.hasAccuracy()) l.accuracy else 100f
    val a = anchor
    val away = if (a == null) 0.0 else metres(a.latitude, a.longitude, l.latitude, l.longitude)
    val left = a != null && away > maxOf(40f, acc + 10)
    if (left || (l.hasSpeed() && l.speed >= 1.2f && acc <= 25)) setMoving(true)
    if (a == null || (left && acc <= 60) || (!left && acc < a.accuracy)) anchor = l
    if (moving && lastFixAt > movingUntil) setMoving(false)
    if (!moving) {
      if (acc <= 30 && requestedPrecise && lookUntil > 0) {
        // GPS had its look and we're still here
        lookUntil = 0
        checkGap = CHECK_MIN_MS
      } else if (acc > 60 && lastFixAt - checkedAt > checkGap) {
        // no answer from GPS either (deep indoors): ask less and less often
        checkGap = minOf(checkGap * 2, CHECK_MAX_MS)
        look()
      }
      request()
    }
    // sitting still: report the best position we had here, not each one's wobble
    val spot = anchor
    val out = if (!moving && !left && spot != null) Location(spot).apply { time = l.time; speed = 0f; removeBearing() } else l
    val kept = Sync.save(this, out)
    // send news straight away; otherwise look for alerts as often as makes sense
    if (kept || lastFixAt - lastSync > pollEvery()) sync()
  }

  // ---- talking to the server ----
  private fun awakeAnyway(): Boolean {
    val pm = getSystemService(POWER_SERVICE) as PowerManager
    return pm.isInteractive || moving || store.flag(Store.WATCHED) || SystemClock.elapsedRealtime() < openUntil
  }

  private fun pollEvery(): Long = when {
    awakeAnyway() -> POLL_MS
    store.flag(Store.SAVER) -> 5 * 60_000
    // waking the mobile radio costs more than Wi-Fi does
    getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered -> 2 * 60_000
    else -> 60_000
  }

  private fun sync() {
    lastSync = SystemClock.elapsedRealtime()
    Sync.run(this) { ok -> main.post { if (instance === this) { if (ok) request() ; beat() } } }
  }

  private val poll = object : Runnable {
    override fun run() {
      if (SystemClock.elapsedRealtime() - lastSync >= pollEvery() - 1_000) sync()
      main.postDelayed(this, POLL_MS)
    }
  }

  private fun onTick(reason: String) {
    val now = SystemClock.elapsedRealtime()
    Wake.alarm(this, if (store.flag(Store.SAVER)) 5 * 60_000 else 60_000)
    if (reason == "fence") setMoving(true)
    // (no position at all yet: keep GPS going, up to 10 minutes)
    if (moving && now > movingUntil + if (anchor == null) 8 * 60_000 else 0) setMoving(false)
    if (!moving && now - checkedAt > CHECK_MAX_MS) look()
    request()
    // fixes have dried up (Play services restarted, a stuck request): ask again from scratch
    val quiet = now - maxOf(lastFixAt, requestedAt)
    if (quiet > maxOf(3 * interval(), 60_000)) {
      store.log("no fix for ${quiet / 1000}s: asking again")
      fused.removeLocationUpdates(callback)
      request(force = true)
      askOnce()
      setBackup(true)
    }
    if (now - lastSync >= pollEvery() - 5_000) sync()
    beat()
  }

  @SuppressLint("MissingPermission")
  private fun askOnce() {
    runCatching {
      fused.getCurrentLocation(CurrentLocationRequest.Builder().setPriority(Priority.PRIORITY_HIGH_ACCURACY).setDurationMillis(25_000).setMaxUpdateAgeMillis(0).build(), null)
        .addOnSuccessListener { it?.let { l -> onFix(l) } }
    }
  }

  private fun beat() {
    store.set(Store.BEAT, System.currentTimeMillis().toString())
    store.set(Store.STATE, "${if (moving) "moving" else "still"} every ${requested / 1000}s")
  }

  /** Android keeps a record of why it ended each process: exactly what's needed when sharing stops. */
  private fun noteExits() {
    if (Build.VERSION.SDK_INT < 30) return
    runCatching {
      val am = getSystemService(ActivityManager::class.java)
      val seen = store.long(Store.EXIT)
      val list = am.getHistoricalProcessExitReasons(packageName, 0, 10).filter { it.timestamp > seen }
      list.sortedBy { it.timestamp }.forEach {
        store.log("ended ${java.time.Instant.ofEpochMilli(it.timestamp).toString().take(19)} ${it.processName.substringAfter(packageName).ifEmpty { "app" }} reason=${it.reason} importance=${it.importance} ${it.description ?: ""}")
      }
      list.maxOfOrNull { it.timestamp }?.let { store.set(Store.EXIT, it.toString()) }
    }
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    store.log("app swiped away")
    // some phones end every process of a swiped app moments later
    if (store.enabled) Wake.alarm(this, 3_000)
  }

  override fun onDestroy() {
    instance = null
    main.removeCallbacksAndMessages(null)
    if (ready) {
      runCatching { unregisterReceiver(phoneEvents) }
      runCatching { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network) }
      runCatching { fused.removeLocationUpdates(callback) }
      setBackup(false)
      if (store.enabled) {
        store.log("service destroyed")
        Wake.alarm(this, 3_000)
      }
    }
    super.onDestroy()
  }

  private fun quit() {
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  companion object {
    private const val CHANNEL = "location-quiet"
    private const val NOTE_ID = 7301
    private const val POLL_MS = 15_000L
    private const val CHECK_MIN_MS = 60_000L
    private const val CHECK_MAX_MS = 10 * 60_000L

    @Volatile private var instance: SharingService? = null
    /** until when the app counts as open on screen (this process's clock) */
    @Volatile private var openUntil = 0L
    val running: Boolean get() = instance != null

    fun tick(reason: String) {
      instance?.let { s -> s.main.post { if (instance === s) s.onTick(reason) } }
    }

    fun setOpen(on: Boolean) {
      openUntil = if (on) SystemClock.elapsedRealtime() + 45_000 else 0
      tick("open")
    }

    /** a fix from one of the wake-up routes */
    internal fun offer(context: Context, l: Location) {
      val s = instance
      if (s != null) s.main.post { s.onFix(l) } else Sync.save(context, l)
    }

    /** sharing is off (paused, signed out or another phone took over) */
    fun shutDown(context: Context, why: String) {
      val store = Store.of(context)
      store.log("off: $why")
      store.setFlag(Store.ENABLED, false)
      store.set("off_reason", why)
      Wake.cancelAll(context)
      instance?.let { s -> s.main.post { s.quit() } }
    }
  }
}
