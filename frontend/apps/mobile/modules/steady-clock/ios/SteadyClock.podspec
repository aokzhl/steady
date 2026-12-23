Pod::Spec.new do |s|
  s.name = 'SteadyClock'
  s.version = '1.0.0'
  s.summary = 'A clock that runs while the phone sleeps'
  s.author = 'Steady'
  s.homepage = 'https://github.com/aokzhl/steady'
  s.platforms = { :ios => '16.4' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
