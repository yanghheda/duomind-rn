Pod::Spec.new do |s|
  s.name           = 'DuoMindMemory'
  s.version        = '1.0.0'
  s.summary        = 'DuoMind local process memory reader'
  s.description    = 'Reads the current process memory footprint on iOS for DuoMind benchmarks.'
  s.license        = 'MIT'
  s.author         = 'DuoMind'
  s.homepage       = 'https://example.com/duomind-memory'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://example.com/duomind-memory.git', :tag => s.version.to_s }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
