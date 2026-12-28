package com.familyhub.location

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Messages from the app's own process to the :location process. */
class ControlReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val app = context.applicationContext
    when (intent.getStringExtra("do")) {
      "start" -> { Wake.nets(app); Wake.kick(app, "app") }
      // (unless it was switched on again before this arrived)
      "stop" -> if (!Store.of(app).enabled) SharingService.shutDown(app, intent.getStringExtra("why") ?: "app")
      "open" -> SharingService.setOpen(true)
      "closed" -> SharingService.setOpen(false)
      "sync" -> Wake.kick(app, "app")
    }
  }
}
