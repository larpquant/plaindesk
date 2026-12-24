// Draws the Plaindesk app icon (same sun and peaks as public/icons.svg) into an .iconset folder.
import AppKit
let out = CommandLine.arguments[1]
try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
func draw(_ px: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = CGFloat(px) / 1024
    // Apple's icon grid: an 824 pt rounded square centred on a 1024 canvas.
    let tile = NSRect(x: 100 * s, y: 100 * s, width: 824 * s, height: 824 * s)
    NSColor(srgbRed: 37/255, green: 39/255, blue: 36/255, alpha: 1).setFill()
    NSBezierPath(roundedRect: tile, xRadius: 185 * s, yRadius: 185 * s).fill()
    let k = tile.width / 32
    func p(_ x: CGFloat, _ y: CGFloat) -> NSPoint { NSPoint(x: tile.minX + x * k, y: tile.maxY - y * k) }
    let sun = NSBezierPath()
    sun.appendArc(withCenter: p(20.5, 10.4), radius: 4.3 * k, startAngle: 0, endAngle: 360)
    NSColor(srgbRed: 1, green: 151/255, blue: 95/255, alpha: 1).setFill()
    sun.fill()
    let peaks = NSBezierPath()
    peaks.move(to: p(4, 23)); peaks.line(to: p(12.8, 8.8)); peaks.line(to: p(15.8, 13.7)); peaks.line(to: p(10, 23)); peaks.close()
    peaks.move(to: p(12.2, 23)); peaks.line(to: p(17, 15.1)); peaks.line(to: p(20, 20)); peaks.line(to: p(23, 15.1)); peaks.line(to: p(28, 23)); peaks.close()
    NSColor(srgbRed: 1, green: 253/255, blue: 246/255, alpha: 1).setFill()
    peaks.fill()
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}
for size in [16, 32, 128, 256, 512] {
    try! draw(size).write(to: URL(fileURLWithPath: "\(out)/icon_\(size)x\(size).png"))
    try! draw(size * 2).write(to: URL(fileURLWithPath: "\(out)/icon_\(size)x\(size)@2x.png"))
}
