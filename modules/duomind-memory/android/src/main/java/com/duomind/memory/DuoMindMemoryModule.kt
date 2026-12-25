package com.duomind.memory

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class DuoMindMemoryModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DuoMindMemory")

    AsyncFunction("getProcessMemoryBytesAsync") {
      readVmRssBytes()
    }
  }

  private fun readVmRssBytes(): Double? {
    return try {
      val statusFile = File("/proc/self/status")
      if (!statusFile.exists()) {
        return null
      }
      val match = Regex("VmRSS:\\s+(\\d+)\\s+kB").find(statusFile.readText())
        ?: return null
      match.groupValues[1].toLongOrNull()?.times(1024.0)
    } catch (_: Exception) {
      null
    }
  }
}
