Pod::Spec.new do |s|
  s.name           = 'VlbeVision'
  s.version        = '1.0.0'
  s.summary        = 'VlBΞ Vision: GPU camera effects inside the WebRTC capture pipeline'
  s.description    = 'Core Image + Vision processor registered with livekit-react-native-webrtc video effects'
  s.license        = 'MIT'
  s.author         = 'VlBΞ'
  s.homepage       = 'https://vlbe.app'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'livekit-react-native-webrtc'
  s.dependency 'LiveKitWebRTC'
  s.frameworks = 'CoreImage', 'Vision', 'Metal', 'CoreVideo', 'QuartzCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
