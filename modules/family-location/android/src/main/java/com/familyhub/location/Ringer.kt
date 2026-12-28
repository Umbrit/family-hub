package com.familyhub.location

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator

/** "Where's my phone?": rings at full volume on the alarm channel, which silent and vibrate modes don't mute. */
internal object Ringer {
  private const val CHANNEL = "find-phone"
  private const val NOTE_ID = 7302
  private const val MAX_MS = 60_000L
  private val main = Handler(Looper.getMainLooper())

  private var id: String? = null
  private var player: MediaPlayer? = null
  private var oldVolume = -1
  private var lock: PowerManager.WakeLock? = null
  private var done = ArrayDeque<String>()

  fun start(context: Context, ring: String, by: String) {
    val app = context.applicationContext
    main.post {
      if (id != null || ring in done) return@post
      id = ring
      lock = (app.getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "familyhub:ring").apply { acquire(MAX_MS + 10_000) }
      Store.of(app).log("ringing")
      note(app, by)
      sound(app)
      vibrate(app)
      Sync.ring(app, ring, "ringing") { }
      main.postDelayed(object : Runnable {
        override fun run() {
          if (id != ring) return
          // the person who rang it can stop it too
          Sync.ring(app, ring, "check") { s -> if (s == "stopped") main.post { if (id == ring) stop(app, tell = false) } }
          main.postDelayed(this, 4_000)
        }
      }, 4_000)
      main.postDelayed({ if (id == ring) stop(app) }, MAX_MS)
    }
  }

  private fun sound(app: Context) {
    val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    runCatching {
      oldVolume = am.getStreamVolume(AudioManager.STREAM_ALARM)
      am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
    }.onFailure { Store.of(app).log("ring volume: ${it.message}") }
    val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
    // not every phone has every default sound set
    val sounds = listOf(RingtoneManager.TYPE_ALARM, RingtoneManager.TYPE_RINGTONE, RingtoneManager.TYPE_NOTIFICATION)
      .flatMap { listOf(RingtoneManager.getActualDefaultRingtoneUri(app, it), RingtoneManager.getDefaultUri(it)) }.filterNotNull()
    for (uri in sounds) {
      val p = MediaPlayer()
      try {
        p.setAudioAttributes(attrs)
        p.setDataSource(app, uri)
        p.isLooping = true
        p.setVolume(1f, 1f)
        p.prepare()
        p.start()
        player = p
        return
      } catch (e: Exception) {
        p.release()
      }
    }
    Store.of(app).log("ring: no sound could be played")
  }

  @Suppress("DEPRECATION")
  private fun vibrate(app: Context) {
    runCatching {
      (app.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator).vibrate(
        VibrationEffect.createWaveform(longArrayOf(0, 700, 400), 0),
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build(),
      )
    }
  }

  private fun note(app: Context, by: String) {
    val nm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Find my phone", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "Rings this phone loudly when your family is looking for it"
        setSound(null, null) // the ringing itself is played separately, at full volume
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      })
    }
    val stop = PendingIntent.getBroadcast(app, 7302, Intent(app, RingStopReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val n = Notification.Builder(app, CHANNEL).setSmallIcon(Sync.icon(app)).setColor(Color.parseColor("#4F46E5"))
      .setContentTitle("Found it!").setContentText("$by is looking for this phone. Tap to stop.")
      .setCategory(Notification.CATEGORY_ALARM).setVisibility(Notification.VISIBILITY_PUBLIC).setOngoing(true)
      .setContentIntent(stop).setDeleteIntent(stop)
      .addAction(Notification.Action.Builder(null, "Stop ringing", stop).build()).build()
    runCatching { nm.notify(NOTE_ID, n) }
  }

  fun stop(context: Context, tell: Boolean = true) {
    val app = context.applicationContext
    val ring = id ?: return
    id = null
    done.addLast(ring)
    if (done.size > 20) done.removeFirst()
    runCatching { player?.stop() }
    runCatching { player?.release() }
    player = null
    runCatching {
      if (oldVolume >= 0) (app.getSystemService(Context.AUDIO_SERVICE) as AudioManager).setStreamVolume(AudioManager.STREAM_ALARM, oldVolume, 0)
    }
    oldVolume = -1
    @Suppress("DEPRECATION")
    runCatching { (app.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator).cancel() }
    (app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTE_ID)
    if (tell) Sync.ring(app, ring, "stopped") { }
    runCatching { lock?.release() }
    lock = null
  }
}

class RingStopReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) = Ringer.stop(context)
}
