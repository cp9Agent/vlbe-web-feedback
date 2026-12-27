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

  // The live camera is the AVCaptureDevice WebRTC is capturing from (its uniqueID comes from the track settings).
  // AVCaptureDevice objects are shared, so configuring it here changes the running capture session:
  // real lens zoom, focus, exposure and torch, with no restart.
  private func device(_ id: String, _ front: Bool) -> AVCaptureDevice? {
    AVCaptureDevice(uniqueID: id) ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: front ? .front : .back)
  }
  private func configure(_ d: AVCaptureDevice, _ f: (AVCaptureDevice) -> Void) -> Bool {
    do { try d.lockForConfiguration(); f(d); d.unlockForConfiguration(); return true } catch { return false }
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

    // What this lens can do: zoom range, torch, exposure bias range, and the 0.5x ultra-wide lens if the phone has one.
    Function("cameraInfo") { (id: String, front: Bool) -> String in
      guard let d = self.device(id, front) else { return "{}" }
      let uw = front ? nil : AVCaptureDevice.default(.builtInUltraWideCamera, for: .video, position: .back)
      let r: [String: Any] = ["hw": true, "minZoom": 1, "maxZoom": max(1, min(Double(d.activeFormat.videoMaxZoomFactor), 10)),
                              "torch": d.hasTorch && d.isTorchModeSupported(.on), "torchLevels": d.hasTorch, "evMin": max(-2, Double(d.minExposureTargetBias)), "evMax": min(2, Double(d.maxExposureTargetBias)),
                              "ultraWide": uw?.uniqueID ?? NSNull(), "isUltraWide": d.deviceType == .builtInUltraWideCamera]
      let j = try? JSONSerialization.data(withJSONObject: r)
      return j.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }

    Function("cameraZoom") { (z: Double, id: String, front: Bool) -> Bool in
      guard let d = self.device(id, front) else { return false }
      let mx = max(1, min(Double(d.activeFormat.videoMaxZoomFactor), 10))
      return self.configure(d) { $0.videoZoomFactor = CGFloat(max(1, min(z, mx))) }
    }

    // Focus + expose on a spot. x/y are the true (un-mirrored) upright picture, 0..1 from the top-left.
    Function("cameraFocus") { (x: Double, y: Double, id: String, front: Bool) -> String in
      guard let d = self.device(id, front) else { return "none" }
      let p = CGPoint(x: y, y: 1 - x) // upright portrait -> sensor (landscape) coordinates
      var did = false
      let ok = self.configure(d) { d in
        if x < 0 { // back to automatic, centred
          if d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
          if d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
          d.setExposureTargetBias(0, completionHandler: nil)
          return
        }
        if d.isFocusPointOfInterestSupported && d.isFocusModeSupported(.autoFocus) { d.focusPointOfInterest = p; d.focusMode = .autoFocus; did = true }
        if d.isExposurePointOfInterestSupported && d.isExposureModeSupported(.continuousAutoExposure) { d.exposurePointOfInterest = p; d.exposureMode = .continuousAutoExposure; did = true }
        d.isSubjectAreaChangeMonitoringEnabled = false
      }
      return ok && did ? "hardware" : "none"
    }

    // Fine brightness after a tap: exposure bias in EV stops (-2..2).
    Function("cameraExposure") { (ev: Double, id: String, front: Bool) -> Bool in
      guard let d = self.device(id, front) else { return false }
      let v = Float(max(Double(d.minExposureTargetBias), min(Double(d.maxExposureTargetBias), ev)))
      return self.configure(d) { $0.setExposureTargetBias(v, completionHandler: nil) }
    }

    // The phone's light (back lens only), kept on while the camera runs.
    // level 0.05..1 dims the light (stays below what heat allows).
    Function("cameraTorch") { (on: Bool, level: Double, id: String, front: Bool) -> Bool in
      guard let d = self.device(id, front), d.hasTorch, d.isTorchModeSupported(on ? .on : .off) else { return false }
      var ok = true
      let done = self.configure(d) { d in
        if on { do { try d.setTorchModeOn(level: max(0.05, min(Float(level), AVCaptureDevice.maxAvailableTorchLevel))) } catch { ok = false } } else { d.torchMode = .off }
      }
      return done && ok
    }

    // Smart Low Light: how hard the sensor is working (ISO near its max + long exposure = a dark room). No pixels read.
    Function("cameraLight") { (id: String, front: Bool) -> String in
      guard let d = self.device(id, front) else { return "{}" }
      let r: [String: Any] = ["iso": Double(d.iso), "maxIso": Double(d.activeFormat.maxISO), "exp": CMTimeGetSeconds(d.exposureDuration), "torchLevels": d.hasTorch]
      let j = try? JSONSerialization.data(withJSONObject: r)
      return j.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }

    Function("capabilities") { () -> String in
      let registered = (self.cls("VLBVisionProcessor")?.perform(NSSelectorFromString("isRegistered"))?.takeUnretainedValue() as? NSNumber)?.boolValue ?? false
      return "{\"face\":true,\"person\":\(registered),\"registered\":\(registered)}"
    }
  }
}
