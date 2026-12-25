import ExpoModulesCore
import Darwin

public class DuoMindMemoryModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DuoMindMemory")

    AsyncFunction("getProcessMemoryBytesAsync") { () -> Double? in
      return Self.currentProcessMemoryBytes()
    }
  }

  private static func currentProcessMemoryBytes() -> Double? {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(
      MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size
    )
    let result: kern_return_t = withUnsafeMutablePointer(to: &info) { pointer in
      pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { integerPointer in
        task_info(
          mach_task_self_,
          task_flavor_t(TASK_VM_INFO),
          integerPointer,
          &count
        )
      }
    }
    guard result == KERN_SUCCESS else {
      return nil
    }
    // 使用 resident_size（常驻内存，包含 GGUF mmap 的文件页），与 Android VmRSS 口径一致；
    // phys_footprint 不含 clean 文件映射页，会明显低于模型文件实际占用。
    let residentBytes = info.resident_size
    return residentBytes > 0 ? Double(residentBytes) : nil
  }
}
