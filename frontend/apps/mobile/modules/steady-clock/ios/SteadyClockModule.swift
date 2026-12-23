import ExpoModulesCore

public class SteadyClockModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SteadyClock")

    // `mach_continuous_time` in nanoseconds: it goes on while the phone sleeps.
    Function("now") { () -> Double in
      Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000
    }
  }
}
