import ExpoModulesCore

// JS bridge for VlBΞ Vision. The processor itself is Objective-C (VLBVisionProcessor.m) because it plugs into
// livekit-react-native-webrtc's Objective-C video-effects API; we talk to it through the ObjC runtime.
public class VlbeVisionModule: Module {
  private func cls(_ name: String) -> AnyObject? { NSClassFromString(name) }

  public func definition() -> ModuleDefinition {
    Name("VlbeVision")

    OnCreate {
      _ = self.cls("VLBVisionProcessor")?.perform(NSSelectorFromString("registerVision"))
    }

    Function("setSettings") { (json: String) in
      _ = self.cls("VLBVisionStore")?.perform(NSSelectorFromString("setJSON:"), with: json)
    }

    Function("getStats") { () -> String in
      return (self.cls("VLBVisionStore")?.perform(NSSelectorFromString("statsJSON"))?.takeUnretainedValue() as? String) ?? "{}"
    }

    Function("capabilities") { () -> String in
      let registered = (self.cls("VLBVisionProcessor")?.perform(NSSelectorFromString("isRegistered"))?.takeUnretainedValue() as? NSNumber)?.boolValue ?? false
      return "{\"face\":true,\"person\":\(registered),\"registered\":\(registered)}"
    }
  }
}
