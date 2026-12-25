package expo.modules.vlbevision

import com.oney.WebRTCModule.videoEffects.ProcessorProvider
import com.oney.WebRTCModule.videoEffects.VideoFrameProcessorFactoryInterface
import expo.modules.kotlin.modules.Module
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
    // WebRTC owns the Camera2 session on Android, so zoom is a GPU crop in our capture processor (viewers see it)
    // and a tap meters brightness on that spot. Hardware focus stays on the camera's continuous autofocus.
    Function("cameraZoom") { z: Double, _front: Boolean -> VisionStore.zoom = z.toFloat().coerceIn(1f, VisionStore.MAX_ZOOM); VisionStore.MAX_ZOOM.toDouble() }
    Function("cameraFocus") { x: Double, y: Double, _front: Boolean ->
      VisionStore.meter = if (x < 0) null else floatArrayOf(x.toFloat(), y.toFloat()); if (x < 0) "none" else "brightness"
    }
    Function("capabilities") { "{\"face\":false,\"person\":true,\"registered\":true}" }
  }
}
