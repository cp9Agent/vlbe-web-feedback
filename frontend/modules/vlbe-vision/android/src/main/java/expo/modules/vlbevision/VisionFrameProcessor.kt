package expo.modules.vlbevision

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.opengl.GLUtils
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.segmentation.Segmentation
import com.google.mlkit.vision.segmentation.selfie.SelfieSegmenterOptions
import com.oney.WebRTCModule.videoEffects.VideoFrameProcessor
import livekit.org.webrtc.RendererCommon
import livekit.org.webrtc.SurfaceTextureHelper
import livekit.org.webrtc.TextureBufferImpl
import livekit.org.webrtc.VideoFrame
import livekit.org.webrtc.YuvConverter
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.concurrent.Executors
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

// VlBΞ Vision for Android: runs inside WebRTC's capture pipeline on the camera's GL thread. The camera texture is
// drawn through the shared VlBΞ shader (GPU) into our own texture, which WebRTC then encodes and sends, so every
// viewer and guest receives the processed video. Any failure falls back to the original frame.
class VisionFrameProcessor : VideoFrameProcessor {
  private var gl: VisionGl? = null
  private var fails = 0

  override fun process(frame: VideoFrame, helper: SurfaceTextureHelper): VideoFrame {
    val cfg = VisionStore.settings
    val s = if (cfg?.on == true) cfg else if (VisionStore.assist) VisionStore.NEUTRAL else null
    val buf = frame.buffer
    if (s == null || fails > 5 || buf !is VideoFrame.TextureBuffer || Looper.myLooper() != helper.handler.looper) {
      frame.retain(); return frame // the caller releases what we return, so a pass-through needs its own reference
    }
    return try {
      val g = gl ?: VisionGl(VisionStore.shader()).also { gl = it }
      g.render(frame, buf, helper, s) ?: run { frame.retain(); frame }
    } catch (t: Throwable) {
      fails++
      Log.w("VlbeVision", "frame processing failed, sending original", t)
      frame.retain(); frame
    }
  }
}

private class Slot(val tex: Int, val fbo: Int, val w: Int, val h: Int) { @Volatile var busy = false }

private val GRADES = mapOf(
  "obsidian" to floatArrayOf(-0.02f, -0.01f, 0.02f, 0.07f, 0.04f, -0.04f, 1.18f, 0.85f, 0.2f, 0.02f),
  "blockbuster" to floatArrayOf(-0.04f, 0.03f, 0.07f, 0.08f, 0.03f, -0.05f, 1.15f, 1.05f, 0.1f, 0f),
  "film" to floatArrayOf(0.02f, 0.01f, 0.03f, 0.05f, 0.03f, -0.02f, 0.95f, 0.9f, 0.25f, 0.07f),
  "noir" to floatArrayOf(0f, 0f, 0f, 0f, 0f, 0f, 1.3f, 0f, 0f, 0.03f),
  "crystal" to floatArrayOf(0f, 0.01f, 0.04f, -0.01f, 0.01f, 0.03f, 1.05f, 1.05f, -0.2f, 0f),
  "velvet" to floatArrayOf(0.03f, -0.01f, 0.02f, 0.06f, 0.01f, 0.02f, 1.02f, 0.95f, 0.1f, 0.04f),
  "neon" to floatArrayOf(0.03f, -0.02f, 0.09f, -0.03f, 0.06f, 0.07f, 1.2f, 1.25f, -0.15f, 0f),
  "moon" to floatArrayOf(-0.02f, 0f, 0.06f, -0.02f, 0.01f, 0.05f, 1.08f, 0.7f, -0.35f, 0.03f),
  "golden" to floatArrayOf(0.03f, 0f, -0.03f, 0.09f, 0.05f, -0.04f, 1.05f, 1.1f, 0.45f, 0.02f),
  "holo" to floatArrayOf(0.04f, -0.02f, 0.07f, -0.02f, 0.05f, 0.06f, 1.1f, 1.3f, 0f, 0.02f),
)

private class VisionGl(frag: String) {
  private val vert = """
    attribute vec2 aPos;
    uniform mat4 uTexMat;
    varying vec2 vUv;
    varying vec2 vTc;
    void main() { vUv = aPos * 0.5 + 0.5; vTc = vUv; gl_Position = vec4(aPos, 0.0, 1.0); }
  """.trimIndent()
  private val progOes = link("#define OES_INPUT\n$frag")
  private val progRgb = link(frag)
  private val locs = HashMap<String, Int>()
  private val quad: FloatBuffer = ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder()).asFloatBuffer().apply { put(floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f)); position(0) }
  private val slots = ArrayList<Slot>()
  private val yuv = YuvConverter()
  private val texMask = genTex(); private val texBg = genTex()
  private var small: Slot? = null
  private val io = Executors.newSingleThreadExecutor()
  private val segmenter = Segmentation.getClient(SelfieSegmenterOptions.Builder().setDetectorMode(SelfieSegmenterOptions.STREAM_MODE).build())
  @Volatile private var segBusy = false
  @Volatile private var pendingMask: Triple<ByteArray, Int, Int>? = null
  @Volatile private var pendingBg: Bitmap? = null
  private var hasMask = false; private var hasBg = false; private var bgUrl: String? = null
  private var bgXf = floatArrayOf(1f, 1f, 0f, 0f); private var bgAvg = floatArrayOf(0.3f, 0.3f, 0.3f); private var bgAspect = 1f
  @Volatile private var faceC = floatArrayOf(0.5f, 0.6f)
  @Volatile private var luma = 0.5f
  private var zoomCur = 1f; @Volatile private var meterLuma = 0.45f
  private var autoEV = 0f; private var n = 0; private var level = 2; private var avgMs = 10.0
  private val t0 = SystemClock.elapsedRealtime(); private var frames = 0; private var fpsT = SystemClock.elapsedRealtime()

  private fun compile(type: Int, src: String): Int {
    val s = GLES20.glCreateShader(type); GLES20.glShaderSource(s, src); GLES20.glCompileShader(s)
    val ok = IntArray(1); GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0)
    if (ok[0] == 0) throw RuntimeException("shader: " + GLES20.glGetShaderInfoLog(s))
    return s
  }
  private fun link(frag: String): Int {
    val p = GLES20.glCreateProgram()
    GLES20.glAttachShader(p, compile(GLES20.GL_VERTEX_SHADER, vert)); GLES20.glAttachShader(p, compile(GLES20.GL_FRAGMENT_SHADER, frag))
    GLES20.glLinkProgram(p)
    val ok = IntArray(1); GLES20.glGetProgramiv(p, GLES20.GL_LINK_STATUS, ok, 0)
    if (ok[0] == 0) throw RuntimeException("link: " + GLES20.glGetProgramInfoLog(p))
    return p
  }
  private fun genTex(): Int {
    val t = IntArray(1); GLES20.glGenTextures(1, t, 0)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, t[0])
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR); GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE); GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
    return t[0]
  }
  private fun makeSlot(w: Int, h: Int): Slot {
    val t = genTex()
    GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, w, h, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null)
    val f = IntArray(1); GLES20.glGenFramebuffers(1, f, 0)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, f[0]); GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, t, 0)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
    return Slot(t, f[0], w, h)
  }
  private fun freeSlot(s: Slot) { GLES20.glDeleteTextures(1, intArrayOf(s.tex), 0); GLES20.glDeleteFramebuffers(1, intArrayOf(s.fbo), 0) }

  private var prog = 0
  private fun loc(name: String) = locs.getOrPut("$prog:$name") { GLES20.glGetUniformLocation(prog, name) }
  private fun u(name: String, vararg v: Float) {
    val l = loc(name); if (l < 0) return
    when (v.size) { 1 -> GLES20.glUniform1f(l, v[0]); 2 -> GLES20.glUniform2f(l, v[0], v[1]); 3 -> GLES20.glUniform3f(l, v[0], v[1], v[2]); else -> GLES20.glUniform4f(l, v[0], v[1], v[2], v[3]) }
  }

  fun render(frame: VideoFrame, buf: VideoFrame.TextureBuffer, helper: SurfaceTextureHelper, s: VisionSettings): VideoFrame? {
    val start = SystemClock.elapsedRealtime()
    val w = buf.width; val h = buf.height
    val rot = frame.rotation
    if (slots.isNotEmpty() && (slots[0].w != w || slots[0].h != h)) { slots.filter { !it.busy }.forEach { freeSlot(it) }; slots.clear() }
    if (slots.isEmpty()) repeat(3) { slots.add(makeSlot(w, h)) }
    val slot = slots.firstOrNull { !it.busy } ?: return null // encoder still holds every texture: send this frame untouched
    n++
    val th = VisionStore.thermal()
    if (level > s.maxLevel) level = s.maxLevel // Performance Lab mode
    if (th >= 4) level = min(level, if (th >= 5) 0 else 1) // PowerManager.THERMAL_STATUS_SEVERE / CRITICAL

    pendingMask?.let { (bytes, mw, mh) ->
      GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texMask); GLES20.glPixelStorei(GLES20.GL_UNPACK_ALIGNMENT, 1)
      GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_LUMINANCE, mw, mh, 0, GLES20.GL_LUMINANCE, GLES20.GL_UNSIGNED_BYTE, ByteBuffer.wrap(bytes))
      pendingMask = null; hasMask = true
    }
    if (!s.needsPerson || level == 0) hasMask = false
    if (s.bg == "image" && s.bgUrl != bgUrl) loadBg(s.bgUrl)
    pendingBg?.let { bmp ->
      GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texBg); GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, bmp, 0)
      bgAspect = bmp.width.toFloat() / bmp.height; pendingBg = null; hasBg = true
      val avg = Bitmap.createScaledBitmap(bmp, 1, 1, true).getPixel(0, 0)
      bgAvg = floatArrayOf(((avg shr 16) and 255) / 255f, ((avg shr 8) and 255) / 255f, (avg and 255) / 255f)
      bmp.recycle()
    }

    val oes = buf.type == VideoFrame.TextureBuffer.Type.OES
    prog = if (oes) progOes else progRgb
    GLES20.glUseProgram(prog)
    // smooth zoom: crop around the centre of the camera texture before everything else
    zoomCur += (VisionStore.zoom - zoomCur) * 0.35f
    val m = android.graphics.Matrix(buf.transformMatrix)
    if (zoomCur > 1.005f) { m.preTranslate(0.5f, 0.5f); m.preScale(1f / zoomCur, 1f / zoomCur); m.preTranslate(-0.5f, -0.5f) }
    val texMat = RendererCommon.convertMatrixFromAndroidGraphicsMatrix(m)
    GLES20.glUniformMatrix4fv(loc("uTexMat"), 1, false, texMat, 0)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0); GLES20.glBindTexture(if (oes) GLES11Ext.GL_TEXTURE_EXTERNAL_OES else GLES20.GL_TEXTURE_2D, buf.textureId); GLES20.glUniform1i(loc("uTex"), 0)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE1); GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texMask); GLES20.glUniform1i(loc("uMask"), 1)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE2); GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texBg); GLES20.glUniform1i(loc("uBg"), 2)
    val a = GLES20.glGetAttribLocation(prog, "aPos")
    GLES20.glEnableVertexAttribArray(a); GLES20.glVertexAttribPointer(a, 2, GLES20.GL_FLOAT, false, 0, quad)

    // small neutral copy for AI segmentation + scene brightness (every few frames, off the GL thread afterwards)
    val wantSeg = s.needsPerson && level > 0 && !segBusy && n % (if (level == 2) 2 else 4) == 0
    if (wantSeg || n % (if (VisionStore.meter != null) 6 else 15) == 0) readSmall(w, h, rot, wantSeg)

    val upW = if (rot % 180 == 0) w else h; val upH = if (rot % 180 == 0) h else w
    setUniforms(s, w, h, rot, upW.toFloat() / upH)
    val target = if (VisionStore.meter != null) min(1.2f, max(-0.9f, (0.45f - meterLuma) * 2.2f)) // tap-to-brightness
      else if (s.autoLow) min(1.2f, max(0f, (0.42f - luma) * 2.6f)) else 0f
    autoEV += (target - autoEV) * 0.08f
    u("uAutoEV", autoEV + VisionStore.ev * 0.5f)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, slot.fbo)
    GLES20.glViewport(0, 0, w, h)
    GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
    GLES20.glFlush()

    slot.busy = true
    val out = TextureBufferImpl(w, h, VideoFrame.TextureBuffer.Type.RGB, slot.tex, Matrix(), helper.handler, yuv, Runnable { slot.busy = false })
    val ms = (SystemClock.elapsedRealtime() - start).toDouble()
    avgMs = avgMs * 0.92 + ms * 0.08; frames++
    if (avgMs > 26 && level > 0 && n % 30 == 0) level-- else if (avgMs < 12 && level < 2 && th < 3 && n % 150 == 0) level++
    val now = SystemClock.elapsedRealtime()
    if (now - fpsT > 1000) {
      VisionStore.putStats((frames * 1000.0 / (now - fpsT)).roundToInt(), (avgMs * 10).roundToInt() / 10.0, level, luma, listOf("nominal", "light", "moderate", "severe", "critical", "emergency", "shutdown").getOrElse(th) { "unknown" })
      frames = 0; fpsT = now
    }
    return VideoFrame(out, rot, frame.timestampNs)
  }

  private fun setUniforms(s: VisionSettings, w: Int, h: Int, rot: Int, aspect: Float) {
    val g = GRADES[s.grade]
    u("uTexel", 1f / w, 1f / h); u("uAspect", aspect); u("uRot", rot.toFloat()); u("uTime", (SystemClock.elapsedRealtime() - t0) / 1000f); u("uLevel", level.toFloat())
    u("uHasMask", if (hasMask) 1f else 0f); u("uHasBg", if (hasBg) 1f else 0f); u("uHasFace", 0f)
    u("uExposure", s.exposure); u("uContrast", s.contrast); u("uSat", s.saturation); u("uWarm", s.warmth)
    u("uSharpen", s.sharpen); u("uDenoise", s.denoise); u("uVig", s.vignette); u("uHdr", s.hdr)
    u("uSh", g?.get(0) ?: 0f, g?.get(1) ?: 0f, g?.get(2) ?: 0f); u("uHi", g?.get(3) ?: 0f, g?.get(4) ?: 0f, g?.get(5) ?: 0f)
    u("uGrade", g?.get(6) ?: 1f, g?.get(7) ?: 1f, g?.get(8) ?: 0f, g?.get(9) ?: 0f); u("uGradeAmt", if (g == null) 0f else s.gradeAmt)
    u("uSmooth", s.smooth); u("uBlemish", s.blemish)
    u("uFaceC", faceC[0], faceC[1]); u("uFaceR", 0.32f)
    val ang = Math.toRadians(s.lightAngle.toDouble())
    u("uLight", listOf("none", "ring", "studio", "rgb", "cinematic").indexOf(s.light).coerceAtLeast(0).toFloat()); u("uLightAmt", s.lightAmt); u("uShadows", s.shadows)
    u("uLightDir", cos(ang).toFloat(), sin(ang).toFloat()); u("uLightC1", *s.lightColor); u("uLightC2", *s.lightColor2)
    val anim = if (s.bgUrl?.startsWith("anim:") == true) listOf("", "aurora", "galaxy", "gold", "club").indexOf(s.bgUrl.substring(5)).coerceAtLeast(0) else 0
    u("uBgMode", listOf("none", "blur", "color", "image").indexOf(s.bg).coerceAtLeast(0).toFloat()); u("uBgAnim", anim.toFloat()); u("uBgAmt", s.bgAmt); u("uDepth", s.depth)
    u("uBgColor", *s.bgColor); u("uBgAvg", *(if (s.bg == "color") s.bgColor else bgAvg)); u("uBgMatch", s.bgMatch)
    bgXf = if (bgAspect > aspect) floatArrayOf(aspect / bgAspect, 1f, (1 - aspect / bgAspect) / 2, 0f) else floatArrayOf(1f, bgAspect / aspect, 0f, (1 - bgAspect / aspect) / 2)
    u("uBgXf", *bgXf)
    u("uFx", listOf("none", "aura", "fire", "lightning", "smoke", "sparkle").indexOf(s.fx).coerceAtLeast(0).toFloat()); u("uFxAmt", s.fxAmt); u("uFxColor", *s.fxColor)
  }

  private fun readSmall(w: Int, h: Int, rot: Int, seg: Boolean) {
    val sw = 192; val sh = max(8, (192f * h / w).roundToInt())
    val sm = small?.takeIf { it.w == sw && it.h == sh } ?: makeSlot(sw, sh).also { small?.let { o -> freeSlot(o) }; small = it }
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, sm.fbo); GLES20.glViewport(0, 0, sw, sh)
    // neutral pass: just the camera picture
    listOf("uHasMask", "uHasBg", "uHasFace", "uGradeAmt", "uAutoEV", "uExposure", "uContrast", "uSat", "uWarm", "uSharpen", "uDenoise", "uVig", "uHdr", "uSmooth", "uBlemish", "uLight", "uBgMode", "uDepth", "uFx").forEach { u(it, 0f) }
    u("uTexel", 1f / w, 1f / h); u("uRot", rot.toFloat())
    GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
    val px = ByteBuffer.allocateDirect(sw * sh * 4).order(ByteOrder.nativeOrder())
    GLES20.glReadPixels(0, 0, sw, sh, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, px)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
    var sum = 0L
    for (i in 0 until sw * sh step 7) { val o = i * 4; sum += (px.get(o).toInt() and 255) * 299 + (px.get(o + 1).toInt() and 255) * 587 + (px.get(o + 2).toInt() and 255) * 114 }
    luma = sum / 1000f / 255f / ((sw * sh + 6) / 7)
    VisionStore.meter?.let { (tx, ty) -> // tapped spot (upright, top-left) -> buffer pixel (GL rows bottom-first)
      val ux = tx; val uy = 1f - ty
      val (bx, by) = when (rot) { 90 -> Pair(1f - uy, ux); 180 -> Pair(1f - ux, 1f - uy); 270 -> Pair(uy, 1f - ux); else -> Pair(ux, uy) }
      val cx = (bx * sw).roundToInt(); val cy = (by * sh).roundToInt(); val r = max(4, sw / 16)
      var ls = 0L; var lc = 0
      for (yy in max(0, cy - r) until min(sh, cy + r)) for (xx in max(0, cx - r) until min(sw, cx + r)) {
        val o = (yy * sw + xx) * 4; ls += (px.get(o).toInt() and 255) * 299 + (px.get(o + 1).toInt() and 255) * 587 + (px.get(o + 2).toInt() and 255) * 114; lc++
      }
      if (lc > 0) meterLuma = ls / 1000f / 255f / lc
    }
    if (!seg) return
    segBusy = true
    px.position(0)
    val raw = Bitmap.createBitmap(sw, sh, Bitmap.Config.ARGB_8888); raw.copyPixelsFromBuffer(px)
    val bmp = Bitmap.createBitmap(raw, 0, 0, sw, sh, Matrix().apply { preScale(1f, -1f) }, false) // GL rows are bottom-first
    raw.recycle()
    segmenter.process(InputImage.fromBitmap(bmp, rot))
      .addOnSuccessListener { m ->
        try {
          val mb = m.buffer; mb.rewind()
          val mw = m.width; val mh = m.height
          val out = ByteArray(sw * sh)
          var cx = 0f; var cy = 0f; var cnt = 0f
          for (y in 0 until sh) for (x in 0 until sw) {
            // mask may come back upright (rotated); map each buffer pixel to its spot in the mask
            val (mx, my) = when {
              mw == sw && mh == sh -> Pair(x, y)
              rot == 90 -> Pair(sh - 1 - y, x)
              rot == 270 -> Pair(y, sw - 1 - x)
              else -> Pair((x * mw) / sw, (y * mh) / sh)
            }
            val v = if (mx in 0 until mw && my in 0 until mh) mb.getFloat((my * mw + mx) * 4) else 0f
            out[y * sw + x] = (v * 255f).toInt().coerceIn(0, 255).toByte()
            if (v > 0.5f) { cx += x; cy += y; cnt++ }
          }
          if (cnt > 20) { // body centre (buffer space, y up) -> upright, nudged up toward the head for lighting
            val px2 = cx / cnt / sw; val py2 = 1f - cy / cnt / sh
            val up = when (rot) { 90 -> floatArrayOf(py2, 1f - px2); 180 -> floatArrayOf(1f - px2, 1f - py2); 270 -> floatArrayOf(1f - py2, px2); else -> floatArrayOf(px2, py2) }
            faceC = floatArrayOf(up[0], min(0.9f, up[1] + 0.15f))
          }
          pendingMask = Triple(out, sw, sh)
        } finally { segBusy = false }
      }
      .addOnFailureListener { segBusy = false }
      .addOnCompleteListener { bmp.recycle() }
  }

  private fun loadBg(url: String?) {
    bgUrl = url; hasBg = false
    if (url == null || url.startsWith("anim:") || url.isEmpty()) return
    io.execute {
      try {
        val bmp = URL(url).openStream().use { BitmapFactory.decodeStream(it) }
        if (bmp != null && url == bgUrl) pendingBg = bmp
      } catch (e: Exception) { Log.w("VlbeVision", "background photo failed", e) }
    }
  }
}
