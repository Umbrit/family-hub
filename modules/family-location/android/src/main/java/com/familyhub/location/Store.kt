package com.familyhub.location

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

/**
 * Settings, unsent points and the service's trail, in one small database.
 * SQLite is safe to share between the app's process and the :location process
 * (SharedPreferences is not).
 */
internal class Store private constructor(context: Context) :
  SQLiteOpenHelper(context.applicationContext, "family-location.db", null, 1) {

  override fun onConfigure(db: SQLiteDatabase) {
    db.enableWriteAheadLogging()
  }

  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL("create table kv (k text primary key, v text)")
    db.execSQL("create table points (t integer primary key, j text not null)")
    db.execSQL("create table log (id integer primary key autoincrement, t integer not null, m text not null)")
  }

  override fun onUpgrade(db: SQLiteDatabase, from: Int, to: Int) = Unit

  // ---- settings ----
  fun get(key: String): String? =
    readableDatabase.rawQuery("select v from kv where k = ?", arrayOf(key)).use { if (it.moveToFirst()) it.getString(0) else null }

  fun set(key: String, value: String?) {
    if (value == null) {
      writableDatabase.delete("kv", "k = ?", arrayOf(key))
    } else {
      writableDatabase.insertWithOnConflict("kv", null, ContentValues().apply { put("k", key); put("v", value) }, SQLiteDatabase.CONFLICT_REPLACE)
    }
  }

  fun long(key: String): Long = get(key)?.toLongOrNull() ?: 0L
  fun flag(key: String): Boolean = get(key) == "1"
  fun setFlag(key: String, on: Boolean) = set(key, if (on) "1" else "0")

  /** sharing is switched on and we know who this phone belongs to */
  val enabled: Boolean get() = flag(ENABLED) && !get(KEY).isNullOrEmpty() && !get(URL).isNullOrEmpty()

  // ---- unsent points ----
  fun addPoint(t: Long, json: String) {
    writableDatabase.insertWithOnConflict("points", null, ContentValues().apply { put("t", t); put("j", json) }, SQLiteDatabase.CONFLICT_REPLACE)
    val n = queued()
    // days without signal: thin out the oldest half instead of growing forever
    if (n > MAX_POINTS) {
      writableDatabase.execSQL("delete from points where t in (select t from points order by t limit ${MAX_POINTS / 2}) and (rowid % 2) = 0")
      if (queued() > MAX_POINTS) writableDatabase.execSQL("delete from points where t in (select t from points order by t limit ${MAX_POINTS / 4})")
    }
  }

  fun batch(limit: Int): List<Pair<Long, String>> =
    readableDatabase.rawQuery("select t, j from points order by t limit $limit", null).use { c ->
      buildList { while (c.moveToNext()) add(c.getLong(0) to c.getString(1)) }
    }

  fun removePoints(times: List<Long>) {
    if (times.isNotEmpty()) writableDatabase.execSQL("delete from points where t in (${times.joinToString(",")})")
  }

  fun clearPoints() {
    writableDatabase.delete("points", null, null)
  }

  fun queued(): Int = readableDatabase.rawQuery("select count(*) from points", null).use { it.moveToFirst(); it.getInt(0) }

  // ---- trail ----
  fun log(message: String) {
    try {
      writableDatabase.insert("log", null, ContentValues().apply { put("t", System.currentTimeMillis()); put("m", message.take(280)) })
      writableDatabase.execSQL("delete from log where id <= (select max(id) from log) - 200")
    } catch (_: Exception) {
      // the trail must never break sharing
    }
  }

  fun logBatch(limit: Int): Pair<Long, JSONArray> {
    var last = 0L
    val out = JSONArray()
    readableDatabase.rawQuery("select id, t, m from log order by id limit $limit", null).use { c ->
      while (c.moveToNext()) {
        last = c.getLong(0)
        out.put(JSONObject().put("t", c.getLong(1)).put("m", c.getString(2)))
      }
    }
    return last to out
  }

  fun removeLog(upTo: Long) {
    if (upTo > 0) writableDatabase.delete("log", "id <= ?", arrayOf(upTo.toString()))
  }

  companion object {
    const val ENABLED = "enabled"
    const val URL = "url"
    const val ANON = "anon"
    const val KEY = "key"
    const val SAVER = "saver"
    const val SEEN = "seen"
    const val ACTIVE = "active_at"
    const val OFFLINE = "offline_since"
    const val BEAT = "beat"
    const val LAST_OK = "last_ok"
    const val LAST_ERROR = "last_error"
    const val LAST_FIX = "last_fix"
    const val KEPT = "kept"
    const val WATCHED = "watched"
    const val EXIT = "exit_seen"
    const val STATE = "state"
    private const val MAX_POINTS = 4000

    @Volatile private var instance: Store? = null
    fun of(context: Context): Store = instance ?: synchronized(this) { instance ?: Store(context).also { instance = it } }
  }
}
