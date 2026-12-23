package app.steady.clock

import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SteadyClockModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SteadyClock")

    // Goes on while the phone sleeps, unlike `System.nanoTime()`, which `performance.now()` reads.
    Function("now") {
      SystemClock.elapsedRealtimeNanos() / 1_000_000.0
    }
  }
}
