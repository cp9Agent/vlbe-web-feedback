package expo.modules.vlbevision

import com.oney.WebRTCModule.videoEffects.ProcessorProvider
import com.oney.WebRTCModule.videoEffects.VideoFrameProcessorFactoryInterface
import expo.modules.kotlin.modules.Module
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.modules.ModuleDefinition

// JS bridge for VlBΞ Vision on Android. Registers a WebRTC VideoFrameProcessor named "vlbe_vision"; JS turns it on
// for the local camera track with track._setVideoEffects(["vlbe_vision"]).
class VlbeVisionModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VlbeVision")

    OnCreate {
      VisionStore.init(appContext.reactContext?.applicationContext)
      ProcessorProvider.addProcessor("vlbe_vision", VideoFrameProcessorFactoryInterface { VisionFrameProcessor() })
    }

    Function("setSettings") { json: String -> VisionStore.set(json) }
    Function("getStats") { VisionStore.statsJson() }
    Function("vitals") { VisionStore.vitals() }
    // Camera controls on the live track's running Camera2 session (CamCtl). Where a phone can't, JS falls back to the
    // GPU versions below: crop zoom and spot brightness in the capture processor (viewers see both).
    Function("cameraInfo") { id: String, _front: Boolean -> CamCtl.info(appContext.reactContext as? ReactContext, id) }
    Function("cameraZoom") { z: Double, id: String, _front: Boolean -> CamCtl.setZoom(appContext.reactContext as? ReactContext, id, z.toFloat()) }
    Function("cameraFocus") { x: Double, y: Double, id: String, _front: Boolean ->
      if (CamCtl.focus(appContext.reactContext as? ReactContext, id, x.toFloat(), y.toFloat())) "hardware" else "none"
    }
    Function("cameraExposure") { ev: Double, id: String, _front: Boolean -> CamCtl.setEv(appContext.reactContext as? ReactContext, id, ev.toFloat()) }
    Function("cameraTorch") { on: Boolean, level: Double, id: String, _front: Boolean -> CamCtl.setTorch(appContext.reactContext as? ReactContext, id, on, level.toFloat()) }
    Function("cameraLight") { id: String, _front: Boolean -> CamCtl.light(appContext.reactContext as? ReactContext, id) }
    // GPU fallbacks
    Function("gpuZoom") { z: Double -> VisionStore.zoom = z.toFloat().coerceIn(1f, VisionStore.MAX_ZOOM) }
    Function("gpuMeter") { x: Double, y: Double -> VisionStore.meter = if (x < 0) null else floatArrayOf(x.toFloat(), y.toFloat()) }
    Function("gpuEv") { ev: Double -> VisionStore.ev = ev.toFloat().coerceIn(-2f, 2f) }
    Function("capabilities") { "{\"face\":false,\"person\":true,\"registered\":true}" }
  }
}
