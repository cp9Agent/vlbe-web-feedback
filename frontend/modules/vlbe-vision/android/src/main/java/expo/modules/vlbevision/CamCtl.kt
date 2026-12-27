package expo.modules.vlbevision

import android.graphics.Rect
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.params.MeteringRectangle
import android.os.Build
import android.os.Handler
import android.util.Log
import android.util.Range
import android.view.Surface
import com.facebook.react.bridge.ReactContext
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// Hardware camera controls on Android. WebRTC owns the Camera2 session, so we reach the running session of the
// live track (react-native-webrtc -> capturer -> Camera2Session) and re-issue its repeating request with our extras:
// optical/logical zoom (CONTROL_ZOOM_RATIO, incl. 0.5x ultra-wide on phones that expose it), focus + metering
// regions, exposure compensation and the torch. Same session, same surface: no restart. If any step isn't
// possible on a phone, the caller falls back to the GPU versions (crop zoom, brightness) or reports "not available".
object CamCtl {
  private var torch = false; private var torchLevel = 1f; private var zoom = 1f; private var ev = 0; private var spot: FloatArray? = null
  private var lastSession: Any? = null

  private fun field(o: Any?, name: String): Any? {
    var c: Class<*>? = o?.javaClass
    while (c != null) {
      try { val f = c.getDeclaredField(name); f.isAccessible = true; return f.get(o) } catch (_: NoSuchFieldException) { c = c.superclass }
    }
    return null
  }

  // Smart Low Light: what the sensor reports for each frame of our repeating request
  @Volatile private var iso = 0; @Volatile private var expNs = 0L; private var requested = false
  private val results = object : CameraCaptureSession.CaptureCallback() {
    override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest, result: android.hardware.camera2.TotalCaptureResult) {
      result.get(android.hardware.camera2.CaptureResult.SENSOR_SENSITIVITY)?.let { iso = it }
      result.get(android.hardware.camera2.CaptureResult.SENSOR_EXPOSURE_TIME)?.let { expNs = it }
    }
  }
  // Torch brightness (Android 15+ phones that support it), looked up by name so older SDKs still compile
  @Suppress("UNCHECKED_CAST")
  private val strengthKey: CaptureRequest.Key<Int>? = try { CaptureRequest::class.java.getField("FLASH_STRENGTH_LEVEL").get(null) as CaptureRequest.Key<Int> } catch (_: Throwable) { null }
  @Suppress("UNCHECKED_CAST")
  private fun strengthMax(ch: CameraCharacteristics): Int = try {
    (ch.get(CameraCharacteristics::class.java.getField("FLASH_TORCH_STRENGTH_MAX_LEVEL").get(null) as CameraCharacteristics.Key<Int>)) ?: 1
  } catch (_: Throwable) { 1 }

  private class S(val dev: CameraDevice, val cs: CameraCaptureSession, val surface: Surface, val handler: Handler, val fps: Range<Int>, val ch: CameraCharacteristics)

  private fun session(ctx: ReactContext?, trackId: String): S? = try {
    @Suppress("UNCHECKED_CAST")
    val cls = Class.forName("com.oney.WebRTCModule.WebRTCModule") as Class<com.facebook.react.bridge.NativeModule>
    val mod = ctx?.getNativeModule(cls)
    val tracks = field(field(mod, "getUserMediaImpl"), "tracks") as? Map<*, *>
    val s = field(field(field(tracks?.get(trackId), "videoCaptureController"), "videoCapturer"), "currentSession")
    if (s !== lastSession) { lastSession = s; torch = false; zoom = 1f; ev = 0; spot = null; requested = false } // new lens / restarted camera
    val dev = field(s, "cameraDevice") as CameraDevice
    val fmt = field(s, "captureFormat")
    val fr = field(fmt, "framerate")
    val unit = (field(s, "fpsUnitFactor") as? Int) ?: 1
    val fps = Range((field(fr, "min") as Int) / unit, (field(fr, "max") as Int) / unit)
    val mgr = ctx!!.getSystemService(android.content.Context.CAMERA_SERVICE) as CameraManager
    S(dev, field(s, "captureSession") as CameraCaptureSession, field(s, "surface") as Surface, field(s, "cameraThreadHandler") as Handler, fps, mgr.getCameraCharacteristics(dev.id))
  } catch (t: Throwable) { Log.w("VlbeVision", "camera controls unavailable", t); null }

  private fun zoomRange(ch: CameraCharacteristics): Range<Float>? =
    if (Build.VERSION.SDK_INT >= 30) ch.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE) else null

  fun info(ctx: ReactContext?, trackId: String): String {
    val s = session(ctx, trackId) ?: return JSONObject().put("hw", false).toString()
    val zr = zoomRange(s.ch)
    val evr = s.ch.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE)
    val step = s.ch.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_STEP)?.toFloat() ?: 0f
    return JSONObject().put("hw", true)
      .put("minZoom", (zr?.lower ?: 1f).toDouble()).put("maxZoom", min(zr?.upper ?: 1f, 10f).toDouble()) // no ZOOM_RATIO (Android < 11): GPU zoom
      .put("torch", s.ch.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true).put("torchLevels", strengthMax(s.ch) > 1)
      .put("evMin", if (evr != null && step > 0) max(-2f, evr.lower * step).toDouble() else 0.0)
      .put("evMax", if (evr != null && step > 0) min(2f, evr.upper * step).toDouble() else 0.0)
      .toString()
  }

  private fun apply(s: S): Boolean = try {
    val b = s.dev.createCaptureRequest(CameraDevice.TEMPLATE_RECORD)
    // the same base settings WebRTC's Camera2Session uses
    b.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, s.fps)
    b.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
    b.set(CaptureRequest.CONTROL_AE_LOCK, false)
    b.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
    b.addTarget(s.surface)
    if (torch) {
      b.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_TORCH)
      val mx = strengthMax(s.ch)
      if (mx > 1) strengthKey?.let { b.set(it, (torchLevel * mx).roundToInt().coerceIn(1, mx)) }
    }
    if (Build.VERSION.SDK_INT >= 30 && zoomRange(s.ch) != null) b.set(CaptureRequest.CONTROL_ZOOM_RATIO, zoom)
    b.set(CaptureRequest.CONTROL_AE_EXPOSURE_COMPENSATION, ev)
    spot?.let { (bx, by) ->
      val a: Rect = s.ch.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE) ?: return@let
      val r = (min(a.width(), a.height()) * 0.08f).roundToInt()
      val cx = (a.left + bx * a.width()).roundToInt(); val cy = (a.top + by * a.height()).roundToInt()
      val m = arrayOf(MeteringRectangle(max(a.left, cx - r), max(a.top, cy - r), r * 2, r * 2, MeteringRectangle.METERING_WEIGHT_MAX - 1))
      if ((s.ch.get(CameraCharacteristics.CONTROL_MAX_REGIONS_AF) ?: 0) > 0) b.set(CaptureRequest.CONTROL_AF_REGIONS, m)
      if ((s.ch.get(CameraCharacteristics.CONTROL_MAX_REGIONS_AE) ?: 0) > 0) b.set(CaptureRequest.CONTROL_AE_REGIONS, m)
    }
    val req = b.build()
    requested = true
    s.handler.post { try { s.cs.setRepeatingRequest(req, results, s.handler) } catch (t: Throwable) { Log.w("VlbeVision", "camera request failed", t) } }
    true
  } catch (t: Throwable) { Log.w("VlbeVision", "camera request failed", t); false }

  fun setZoom(ctx: ReactContext?, trackId: String, z: Float): Boolean {
    val s = session(ctx, trackId) ?: return false
    val zr = zoomRange(s.ch) ?: return false
    zoom = z.coerceIn(zr.lower, zr.upper); return apply(s)
  }
  fun setTorch(ctx: ReactContext?, trackId: String, on: Boolean, level: Float): Boolean {
    val s = session(ctx, trackId) ?: return false
    if (s.ch.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) != true) return false
    torch = on; torchLevel = level.coerceIn(0.05f, 1f); return apply(s)
  }
  fun light(ctx: ReactContext?, trackId: String): String {
    val s = session(ctx, trackId) ?: return "{}"
    if (!requested) apply(s) // start our request so the sensor reports ISO / exposure
    val maxIso = s.ch.get(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE)?.upper ?: 0
    return JSONObject().put("iso", iso).put("maxIso", maxIso).put("exp", expNs / 1e9).toString()
  }
  fun setEv(ctx: ReactContext?, trackId: String, stops: Float): Boolean {
    val s = session(ctx, trackId) ?: return false
    val evr = s.ch.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE) ?: return false
    val step = s.ch.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_STEP)?.toFloat() ?: return false
    if (step <= 0f) return false
    ev = (stops / step).roundToInt().coerceIn(evr.lower, evr.upper); return apply(s)
  }
  /** x,y: true upright picture 0..1 from top-left (x < 0: back to automatic). Mapped to the sensor using its orientation. */
  fun focus(ctx: ReactContext?, trackId: String, x: Float, y: Float): Boolean {
    val s = session(ctx, trackId) ?: return false
    if (x < 0) { spot = null; ev = 0; return apply(s) }
    val orient = s.ch.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
    val front = s.ch.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT
    // upright portrait picture -> sensor (landscape) coordinates; the front sensor is mirrored relative to the true picture
    val ux = if (front) 1f - x else x
    spot = when (orient) { 90 -> floatArrayOf(y, 1f - ux); 270 -> floatArrayOf(1f - y, ux); 180 -> floatArrayOf(1f - ux, 1f - y); else -> floatArrayOf(ux, y) }
    return apply(s)
  }
}
