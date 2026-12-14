// Prints what macOS Core Audio reports for the default output and input devices.
// Total device latency in frames = kAudioDevicePropertyLatency + kAudioDevicePropertySafetyOffset
//   + kAudioStreamPropertyLatency (first stream) + buffer frame size (one IO cycle).
// These are the OS's own reported numbers, not a measurement.
import CoreAudio
import Foundation
func u32(_ dev: AudioObjectID, _ sel: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope) -> UInt32? {
  var a = AudioObjectPropertyAddress(mSelector: sel, mScope: scope, mElement: kAudioObjectPropertyElementMain)
  var v: UInt32 = 0; var n = UInt32(MemoryLayout<UInt32>.size)
  return AudioObjectGetPropertyData(dev, &a, 0, nil, &n, &v) == noErr ? v : nil
}
func f64(_ dev: AudioObjectID, _ sel: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope) -> Double? {
  var a = AudioObjectPropertyAddress(mSelector: sel, mScope: scope, mElement: kAudioObjectPropertyElementMain)
  var v: Float64 = 0; var n = UInt32(MemoryLayout<Float64>.size)
  return AudioObjectGetPropertyData(dev, &a, 0, nil, &n, &v) == noErr ? v : nil
}
func name(_ dev: AudioObjectID) -> String {
  var a = AudioObjectPropertyAddress(mSelector: kAudioObjectPropertyName, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
  var s: Unmanaged<CFString>? = nil; var n = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  return AudioObjectGetPropertyData(dev, &a, 0, nil, &n, &s) == noErr ? (s!.takeRetainedValue() as String) : "?"
}
func firstStreamLatency(_ dev: AudioObjectID, _ scope: AudioObjectPropertyScope) -> UInt32? {
  var a = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyStreams, mScope: scope, mElement: kAudioObjectPropertyElementMain)
  var n: UInt32 = 0; guard AudioObjectGetPropertyDataSize(dev, &a, 0, nil, &n) == noErr, n > 0 else { return nil }
  var ids = [AudioStreamID](repeating: 0, count: Int(n) / MemoryLayout<AudioStreamID>.size)
  guard AudioObjectGetPropertyData(dev, &a, 0, nil, &n, &ids) == noErr else { return nil }
  return u32(ids[0], kAudioStreamPropertyLatency, kAudioObjectPropertyScopeGlobal)
}
var out: [[String: Any]] = []
for (label, sel, scope) in [("output", kAudioHardwarePropertyDefaultOutputDevice, kAudioDevicePropertyScopeOutput), ("input", kAudioHardwarePropertyDefaultInputDevice, kAudioDevicePropertyScopeInput)] {
  let dev = u32(AudioObjectID(kAudioObjectSystemObject), sel, kAudioObjectPropertyScopeGlobal)!
  let sr = f64(dev, kAudioDevicePropertyNominalSampleRate, kAudioObjectPropertyScopeGlobal) ?? 0
  let lat = u32(dev, kAudioDevicePropertyLatency, scope) ?? 0, safety = u32(dev, kAudioDevicePropertySafetyOffset, scope) ?? 0
  let stream = firstStreamLatency(dev, scope) ?? 0, buf = u32(dev, kAudioDevicePropertyBufferFrameSize, scope) ?? 0
  let ms = { (f: UInt32) in Double(f) / sr * 1000 }
  out.append(["role": label, "device": name(dev), "sampleRate": sr, "deviceLatencyFrames": lat, "safetyOffsetFrames": safety, "streamLatencyFrames": stream, "bufferFrames": buf,
              "fixedMs": ms(lat + safety + stream), "fixedPlusOneBufferMs": ms(lat + safety + stream + buf)])
}
print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys]), encoding: .utf8)!)
