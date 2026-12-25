import AVFoundation
import Darwin
import ExpoModulesCore
import UIKit

// JS bridge for VlBΞ Vision. The processor itself is Objective-C (VLBVisionProcessor.m) because it plugs into
// livekit-react-native-webrtc's Objective-C video-effects API; we talk to it through the ObjC runtime.
public class VlbeVisionModule: Module {
  private func cls(_ name: String) -> AnyObject? { NSClassFromString(name) }
  private var battery: (level: Float, state: Int) = (-1, 0)

  // Phone vitals for the Performance Lab: real process CPU (all threads), memory footprint, battery, heat.
  // iOS has no public GPU-usage API, so GPU is reported as unavailable.
  private func vitals() -> [String: Any] {
    var r: [String: Any] = ["gpu_pct": NSNull(), "cores": ProcessInfo.processInfo.activeProcessorCount,
                            "total_mb": Double(ProcessInfo.processInfo.physicalMemory) / 1_048_576,
                            "low_power": ProcessInfo.processInfo.isLowPowerModeEnabled,
                            "thermal": ["nominal", "fair", "serious", "critical"][min(ProcessInfo.processInfo.thermalState.rawValue, 3)]]
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
    let kr = withUnsafeMutablePointer(to: &info) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) } }
    if kr == KERN_SUCCESS { r["mem_mb"] = Double(info.phys_footprint) / 1_048_576 }
    var threads: thread_act_array_t?
    var tc = mach_msg_type_number_t(0)
    if task_threads(mach_task_self_, &threads, &tc) == KERN_SUCCESS, let threads = threads {
      var total = 0.0
      for i in 0..<Int(tc) {
        var t = thread_basic_info()
        var cnt = mach_msg_type_number_t(MemoryLayout<thread_basic_info_data_t>.size / MemoryLayout<integer_t>.size)
        let k = withUnsafeMutablePointer(to: &t) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(cnt)) { thread_info(threads[i], thread_flavor_t(THREAD_BASIC_INFO), $0, &cnt) } }
        if k == KERN_SUCCESS && (t.flags & TH_FLAGS_IDLE) == 0 { total += Double(t.cpu_usage) / Double(TH_USAGE_SCALE) * 100 }
      }
      vm_deallocate(mach_task_self_, vm_address_t(UInt(bitPattern: threads)), vm_size_t(Int(tc) * MemoryLayout<thread_t>.stride))
      r["cpu_pct"] = total / Double(max(ProcessInfo.processInfo.activeProcessorCount, 1))
    }
    DispatchQueue.main.async { // UIDevice is main-thread only: refresh for the next reading
      UIDevice.current.isBatteryMonitoringEnabled = true
      self.battery = (UIDevice.current.batteryLevel, UIDevice.current.batteryState.rawValue)
    }
    if battery.level >= 0 { r["battery_pct"] = Double(battery.level) * 100; r["charging"] = battery.state == 2 || battery.state == 3 }
    return r
  }

  // The live camera is AVFoundation's wide-angle lens (what WebRTC's capturer uses); AVCaptureDevice objects are
  // shared, so configuring it here changes the running capture session: real optical/sensor zoom, focus and exposure.
  private func device(_ front: Bool) -> AVCaptureDevice? {
    AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: front ? .front : .back)
  }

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

    Function("vitals") { () -> String in
      let d = try? JSONSerialization.data(withJSONObject: self.vitals())
      return d.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }

    // Zoom the live camera. Returns the max zoom this lens allows (capped at 10x for quality).
    Function("cameraZoom") { (z: Double, front: Bool) -> Double in
      guard let d = self.device(front) else { return 1 }
      let mx = max(1, min(Double(d.activeFormat.videoMaxZoomFactor), 10))
      do { try d.lockForConfiguration(); d.videoZoomFactor = CGFloat(max(1, min(z, mx))); d.unlockForConfiguration() } catch {}
      return mx
    }

    // Focus + expose on a spot. x/y are the true (un-mirrored) upright picture, 0..1 from the top-left.
    Function("cameraFocus") { (x: Double, y: Double, front: Bool) -> String in
      guard let d = self.device(front), x >= 0 else { return "none" }
      let p = CGPoint(x: y, y: 1 - x) // upright portrait -> sensor (landscape) coordinates
      var did = false
      do {
        try d.lockForConfiguration()
        if d.isFocusPointOfInterestSupported && d.isFocusModeSupported(.autoFocus) { d.focusPointOfInterest = p; d.focusMode = .autoFocus; did = true }
        if d.isExposurePointOfInterestSupported && d.isExposureModeSupported(.continuousAutoExposure) { d.exposurePointOfInterest = p; d.exposureMode = .continuousAutoExposure; did = true }
        d.isSubjectAreaChangeMonitoringEnabled = false
        d.unlockForConfiguration()
      } catch { return "none" }
      return did ? "hardware" : "none"
    }

    Function("capabilities") { () -> String in
      let registered = (self.cls("VLBVisionProcessor")?.perform(NSSelectorFromString("isRegistered"))?.takeUnretainedValue() as? NSNumber)?.boolValue ?? false
      return "{\"face\":true,\"person\":\(registered),\"registered\":\(registered)}"
    }
  }
}
