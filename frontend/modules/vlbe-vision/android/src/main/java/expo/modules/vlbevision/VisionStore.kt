package expo.modules.vlbevision

import android.content.Context
import android.os.Build
import android.os.PowerManager
import org.json.JSONObject

// Settings from JS (same shape as src/vision/types.ts) + live stats for the studio panel.
class VisionSettings(j: JSONObject) {
  val on = j.optBoolean("on", false)
  val grade = j.optString("grade", "none"); val gradeAmt = j.optDouble("gradeAmt", 70.0).toFloat() / 100f
  val exposure = j.optDouble("exposure", 0.0).toFloat() / 100f; val contrast = j.optDouble("contrast", 0.0).toFloat() / 100f
  val saturation = j.optDouble("saturation", 0.0).toFloat() / 100f; val warmth = j.optDouble("warmth", 0.0).toFloat() / 100f
  val sharpen = j.optDouble("sharpen", 0.0).toFloat() / 100f; val denoise = j.optDouble("denoise", 0.0).toFloat() / 100f
  val vignette = j.optDouble("vignette", 0.0).toFloat() / 100f; val hdr = j.optDouble("hdr", 0.0).toFloat() / 100f
  val autoLow = j.optBoolean("autoLow", false)
  val smooth = j.optDouble("smooth", 0.0).toFloat() / 100f; val blemish = j.optDouble("blemish", 0.0).toFloat() / 100f
  val light = j.optString("light", "none"); val lightAmt = j.optDouble("lightAmt", 60.0).toFloat() / 100f
  val lightAngle = j.optDouble("lightAngle", 315.0).toFloat(); val shadows = j.optDouble("shadows", 30.0).toFloat() / 100f
  val lightColor = hex(j.optString("lightColor", "#FFE8C2")); val lightColor2 = hex(j.optString("lightColor2", "#3AA0FF"))
  val bg = j.optString("bg", "none"); val bgAmt = j.optDouble("bgAmt", 70.0).toFloat() / 100f
  val bgUrl: String? = if (j.isNull("bgUrl")) null else j.optString("bgUrl", "")
  val bgColor = hex(j.optString("bgColor", "#0B0B0F")); val bgMatch = j.optDouble("bgMatch", 40.0).toFloat() / 100f
  val depth = j.optDouble("depth", 0.0).toFloat() / 100f
  val fx = j.optString("fx", "none"); val fxAmt = j.optDouble("fxAmt", 60.0).toFloat() / 100f; val fxColor = hex(j.optString("fxColor", "#F5C451"))

  val maxLevel = j.optInt("maxLevel", 2)
  val needsPerson get() = bg != "none" || fx != "none" || depth > 0f || light != "none" || smooth > 0f || blemish > 0f

  companion object {
    fun hex(h: String): FloatArray {
      val n = try { h.removePrefix("#").padEnd(6, '0').take(6).toInt(16) } catch (e: Exception) { 0 }
      return floatArrayOf(((n shr 16) and 255) / 255f, ((n shr 8) and 255) / 255f, (n and 255) / 255f)
    }
  }
}

object VisionStore {
  @Volatile var settings: VisionSettings? = null
  @Volatile private var stats: String = "{}"
  private var power: PowerManager? = null
  private var shaderSrc: String? = null
  private var ctx: Context? = null

  fun init(c: Context?) { ctx = c; power = c?.getSystemService(Context.POWER_SERVICE) as? PowerManager }
  fun set(json: String) { settings = try { VisionSettings(JSONObject(json)) } catch (e: Exception) { settings } }
  fun statsJson() = stats
  fun putStats(fps: Int, ms: Double, level: Int, luma: Float, thermal: String) {
    stats = JSONObject().put("engine", "android-gles").put("fps", fps).put("ms", ms).put("level", level).put("luma", luma.toDouble()).put("warmth", 0).put("thermal", thermal).toString()
  }
  /** 0 nominal .. 4+ severe/critical/emergency (Android 10+). */
  fun thermal(): Int = if (Build.VERSION.SDK_INT >= 29) power?.currentThermalStatus ?: 0 else 0
  fun shader(): String = shaderSrc ?: (ctx?.assets?.open("vlbe_vision.frag")?.bufferedReader()?.use { it.readText() } ?: "").also { shaderSrc = it }
}
