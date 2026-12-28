package com.familyhub.location

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.location.Location
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource

/**
 * Everything that can bring the service back if Android ends it. They are independent on purpose:
 *  - an exact alarm every minute (Android spaces these out in deep sleep unless battery use is unrestricted)
 *  - a geofence around where the phone last was (leaving it wakes us)
 *  - slow background location updates held by Google Play services
 *  - a 15-minute job, the phone starting up, and the app being updated
 * Android allows a location service to be started from the background after an exact alarm, a
 * geofence event, start-up, or when battery use is unrestricted.
 */
internal object Wake {
  const val ALARM = "com.familyhub.location.ALARM"
  const val FENCE = "com.familyhub.location.FENCE"
  const val FIX = "com.familyhub.location.FIX"
  private const val JOB_ID = 48201

  private fun intent(context: Context, action: String, mutable: Boolean = false): PendingIntent =
    PendingIntent.getBroadcast(
      context, action.hashCode(), Intent(context, WakeReceiver::class.java).setAction(action),
      // Play services fills in the location, so those two must be changeable
      PendingIntent.FLAG_UPDATE_CURRENT or (if (mutable && Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else if (mutable) 0 else PendingIntent.FLAG_IMMUTABLE),
    )

  fun alarm(context: Context, inMs: Long) {
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val at = SystemClock.elapsedRealtime() + inMs
    val pi = intent(context, ALARM)
    try {
      if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi)
      else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi)
    } catch (e: SecurityException) {
      am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi)
    }
  }

  /** the slower nets; safe to call again at any time */
  @SuppressLint("MissingPermission")
  fun nets(context: Context) {
    runCatching {
      val js = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
      if (js.getPendingJob(JOB_ID) == null) {
        js.schedule(JobInfo.Builder(JOB_ID, ComponentName(context, WatchdogJob::class.java)).setPeriodic(15 * 60_000L).setPersisted(true).build())
      }
    }
    runCatching {
      LocationServices.getFusedLocationProviderClient(context).requestLocationUpdates(
        LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, 5 * 60_000L).setMinUpdateIntervalMillis(60_000L).build(),
        intent(context, FIX, mutable = true),
      )
    }
  }

  @SuppressLint("MissingPermission")
  fun fence(context: Context, lat: Double, lng: Double) {
    runCatching {
      val fence = Geofence.Builder().setRequestId("here").setCircularRegion(lat, lng, 120f)
        .setExpirationDuration(Geofence.NEVER_EXPIRE).setTransitionTypes(Geofence.GEOFENCE_TRANSITION_EXIT).build()
      LocationServices.getGeofencingClient(context)
        .addGeofences(GeofencingRequest.Builder().setInitialTrigger(0).addGeofence(fence).build(), intent(context, FENCE, mutable = true))
    }
  }

  fun cancelAll(context: Context) {
    (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).cancel(intent(context, ALARM))
    runCatching { (context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler).cancel(JOB_ID) }
    runCatching { LocationServices.getFusedLocationProviderClient(context).removeLocationUpdates(intent(context, FIX, mutable = true)) }
    runCatching { LocationServices.getGeofencingClient(context).removeGeofences(intent(context, FENCE, mutable = true)) }
  }

  /** Make sure the service is running; if Android won't allow it right now, at least report where we are. */
  fun kick(context: Context, reason: String, done: () -> Unit = {}) {
    val store = Store.of(context)
    if (!store.enabled) return done()
    alarm(context, 60_000)
    if (SharingService.running) {
      SharingService.tick(reason)
      return done()
    }
    if (!mayStart(context, reason)) {
      // starting anyway would crash; the alarm keeps checking, so it picks up once permission is back
      if (store.get(Store.STATE) != "no permission") store.log("no location permission ($reason)")
      store.set(Store.STATE, "no permission")
      return done()
    }
    try {
      ContextCompat.startForegroundService(context, Intent(context, SharingService::class.java).putExtra("reason", reason))
      done()
    } catch (e: Exception) {
      store.log("can't start ($reason): ${e.javaClass.simpleName}")
      oneShot(context, done)
    }
  }

  private fun mayStart(context: Context, reason: String): Boolean {
    fun has(p: String) = ContextCompat.checkSelfPermission(context, p) == android.content.pm.PackageManager.PERMISSION_GRANTED
    val any = has(android.Manifest.permission.ACCESS_FINE_LOCATION) || has(android.Manifest.permission.ACCESS_COARSE_LOCATION)
    // "only while using the app": can only be started with the app on screen
    return any && (reason == "app" || Build.VERSION.SDK_INT < 29 || has(android.Manifest.permission.ACCESS_BACKGROUND_LOCATION))
  }

  @SuppressLint("MissingPermission")
  private fun oneShot(context: Context, done: () -> Unit) {
    val main = Handler(Looper.getMainLooper())
    var finished = false
    val finish = {
      if (!finished) {
        finished = true
        Sync.run(context) { main.post(done) }
      }
    }
    main.postDelayed(finish, 7_000)
    try {
      LocationServices.getFusedLocationProviderClient(context).getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, CancellationTokenSource().token)
        .addOnCompleteListener {
          (if (it.isSuccessful) it.result else null)?.let { l: Location -> Sync.save(context, l) }
          finish()
        }
    } catch (e: SecurityException) {
      finish()
    }
  }
}

class WakeReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val reason = when (intent.action) {
      Wake.ALARM -> "alarm"
      Wake.FENCE -> "fence"
      Wake.FIX -> "fix"
      Intent.ACTION_BOOT_COMPLETED -> "boot"
      Intent.ACTION_MY_PACKAGE_REPLACED -> "update"
      else -> return
    }
    val pending = goAsync()
    val app = context.applicationContext
    try {
      if (reason == "fix") LocationResult.extractResult(intent)?.locations?.forEach { SharingService.offer(app, it) }
      if (reason == "boot" || reason == "update") if (Store.of(app).enabled) Wake.nets(app)
      Wake.kick(app, reason) { runCatching { pending.finish() } }
    } catch (e: Exception) {
      runCatching { Store.of(app).log("wake $reason: ${e.javaClass.simpleName} ${e.message}") }
      runCatching { pending.finish() }
    }
  }
}

class WatchdogJob : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    Wake.kick(applicationContext, "job") { jobFinished(params, false) }
    return true
  }

  override fun onStopJob(params: JobParameters) = false
}
