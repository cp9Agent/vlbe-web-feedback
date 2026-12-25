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
    Function("capabilities") { "{\"face\":false,\"person\":true,\"registered\":true}" }
  }
}
