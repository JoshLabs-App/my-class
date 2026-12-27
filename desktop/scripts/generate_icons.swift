import AppKit
import Foundation

let rootDir = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : FileManager.default.currentDirectoryPath)
let srcIconURL = rootDir.appendingPathComponent("public/icons/icon.png")
let outDir = rootDir.appendingPathComponent("desktop/build/icons")
let winDir = rootDir.appendingPathComponent("desktop/windows")

try FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
try FileManager.default.createDirectory(at: winDir, withIntermediateDirectories: true)

guard let srcImg = NSImage(contentsOf: srcIconURL) else {
    fputs("Failed to load \(srcIconURL.path)\n", stderr)
    exit(1)
}

// Brand dark brown (#46220F sampled from icon.png corner)
let brandBrown = NSColor(srgbRed: 0x46 / 255.0, green: 0x22 / 255.0, blue: 0x0F / 255.0, alpha: 1.0)

func renderRoundedIcon(canvasSize: Int, padding: CGFloat, cornerRadius: CGFloat, withShadow: Bool) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: canvasSize,
        pixelsHigh: canvasSize,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: canvasSize * 4,
        bitsPerPixel: 32
    )!

    NSGraphicsContext.saveGraphicsState()
    let ctx = NSGraphicsContext(bitmapImageRep: rep)!
    ctx.imageInterpolation = .high
    NSGraphicsContext.current = ctx

    let fullRect = NSRect(x: 0, y: 0, width: CGFloat(canvasSize), height: CGFloat(canvasSize))
    NSColor.clear.setFill()
    fullRect.fill()

    let cardRect = fullRect.insetBy(dx: padding, dy: padding)
    let path = NSBezierPath(roundedRect: cardRect, xRadius: cornerRadius, yRadius: cornerRadius)

    if withShadow {
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowColor = NSColor(calibratedWhite: 0, alpha: 0.28)
        shadow.shadowBlurRadius = CGFloat(canvasSize) * 0.024
        shadow.shadowOffset = NSSize(width: 0, height: -CGFloat(canvasSize) * 0.012)
        shadow.set()
        brandBrown.setFill()
        path.fill()
        NSGraphicsContext.restoreGraphicsState()
    }

    NSGraphicsContext.saveGraphicsState()
    path.addClip()
    brandBrown.setFill()
    cardRect.fill()
    srcImg.draw(in: cardRect, from: .zero, operation: .sourceOver, fraction: 1.0)
    // Subtle inner rim highlight for macOS native polish
    let borderPath = NSBezierPath(roundedRect: cardRect.insetBy(dx: max(1, CGFloat(canvasSize) * 0.002), dy: max(1, CGFloat(canvasSize) * 0.002)), xRadius: cornerRadius, yRadius: cornerRadius)
    borderPath.lineWidth = max(1, CGFloat(canvasSize) * 0.003)
    NSColor(calibratedWhite: 1.0, alpha: 0.10).setStroke()
    borderPath.stroke()
    NSGraphicsContext.restoreGraphicsState()

    NSGraphicsContext.restoreGraphicsState()
    return rep
}

// 1. macOS 1024x1024 Apple HIG squircle (824x824 body inside 1024x1024 canvas)
let macRep = renderRoundedIcon(canvasSize: 1024, padding: 100, cornerRadius: 185, withShadow: true)
let macPngData = macRep.representation(using: .png, properties: [:])!
let macPngURL = outDir.appendingPathComponent("icon_1024.png")
try macPngData.write(to: macPngURL)

// 2. Windows multi-size ICO (256, 64, 48, 32, 16 — full bleed with crisp 20% rounded corners)
let icoSizes = [256, 64, 48, 32, 16]
var pngPayloads: [(Int, Data)] = []
for sz in icoSizes {
    let pad: CGFloat = sz >= 64 ? CGFloat(sz) * 0.03 : 0
    let radius = CGFloat(sz) * 0.20
    let rep = renderRoundedIcon(canvasSize: sz, padding: pad, cornerRadius: radius, withShadow: false)
    let png = rep.representation(using: .png, properties: [:])!
    pngPayloads.append((sz, png))
    if sz == 64 {
        // Export raw 64x64 RGBA top-to-bottom for tao::window::Icon::from_rgba
        guard let ptr = rep.bitmapData else { exit(1) }
        let raw = Data(bytes: ptr, count: 64 * 64 * 4)
        try raw.write(to: winDir.appendingPathComponent("icon-64.rgba"))
    }
}

// Build binary .ico file (ICONDIR + ICONDIRENTRY[] + PNG blobs)
var ico = Data()
func appendU16(_ v: UInt16) { var le = v.littleEndian; ico.append(Data(bytes: &le, count: 2)) }
func appendU32(_ v: UInt32) { var le = v.littleEndian; ico.append(Data(bytes: &le, count: 4)) }

appendU16(0) // Reserved
appendU16(1) // Type 1 = ICO
appendU16(UInt16(pngPayloads.count))

var offset = UInt32(6 + 16 * pngPayloads.count)
for (sz, data) in pngPayloads {
    ico.append(sz == 256 ? 0 : UInt8(sz)) // width
    ico.append(sz == 256 ? 0 : UInt8(sz)) // height
    ico.append(0) // palette
    ico.append(0) // reserved
    appendU16(1)  // color planes
    appendU16(32) // bits per pixel
    appendU32(UInt32(data.count))
    appendU32(offset)
    offset += UInt32(data.count)
}
for (_, data) in pngPayloads {
    ico.append(data)
}
let icoURL = winDir.appendingPathComponent("AppIcon.ico")
try ico.write(to: icoURL)
print("Generated macOS icon_1024.png (\(macPngData.count) B), Windows AppIcon.ico (\(ico.count) B), and icon-64.rgba")
