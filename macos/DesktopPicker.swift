import AppKit
import CoreGraphics
import CoreMedia
import CoreVideo
import Darwin
import ScreenCaptureKit

private let sampleRadius = 8
private let sampleSize = sampleRadius * 2 + 1
private let lensDiameter: CGFloat = 112
private let lensGap: CGFloat = 24

private struct PickerFailure: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

private final class FramePixels {
    let frame: CGRect
    let width: Int
    let height: Int
    private let buffer: CVPixelBuffer
    private let bytes: UnsafeMutablePointer<UInt8>
    private let stride: Int

    init?(buffer: CVPixelBuffer, frame: CGRect) {
        guard CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_32BGRA,
              CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess else { return nil }
        guard let base = CVPixelBufferGetBaseAddress(buffer) else {
            CVPixelBufferUnlockBaseAddress(buffer, .readOnly)
            return nil
        }
        self.buffer = buffer
        self.frame = frame
        width = CVPixelBufferGetWidth(buffer)
        height = CVPixelBufferGetHeight(buffer)
        stride = CVPixelBufferGetBytesPerRow(buffer)
        bytes = base.assumingMemoryBound(to: UInt8.self)
    }

    deinit { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }

    func rgb(at point: CGPoint) -> (UInt8, UInt8, UInt8)? {
        guard frame.contains(point), width > 0, height > 0 else { return nil }
        let x = min(width - 1, max(0, Int((point.x - frame.minX) * CGFloat(width) / frame.width)))
        let y = min(height - 1, max(0, Int((frame.maxY - point.y) * CGFloat(height) / frame.height)))
        let offset = y * stride + x * 4
        return (bytes[offset + 2], bytes[offset + 1], bytes[offset])
    }
}

@available(macOS 12.3, *)
private final class DisplayCapture: NSObject, SCStreamOutput, SCStreamDelegate {
    let displayID: CGDirectDisplayID
    let frame: CGRect
    private let width: Int
    private let height: Int
    private let queue: DispatchQueue
    private let lock = NSLock()
    private var buffer: CVPixelBuffer?
    private var stream: SCStream?
    var onFailure: ((Error) -> Void)?

    init(displayID: CGDirectDisplayID, frame: CGRect, scale: CGFloat) {
        self.displayID = displayID
        self.frame = frame
        width = max(1, Int((frame.width * scale).rounded()))
        height = max(1, Int((frame.height * scale).rounded()))
        queue = DispatchQueue(label: "com.boycelig.color-dropper.display-\(displayID)")
        super.init()
    }

    func start(filter: SCContentFilter, completion: @escaping (Error?) -> Void) {
        let configuration = SCStreamConfiguration()
        configuration.width = width
        configuration.height = height
        configuration.pixelFormat = kCVPixelFormatType_32BGRA
        configuration.colorSpaceName = CGColorSpace.sRGB
        configuration.showsCursor = false
        configuration.queueDepth = 3
        configuration.minimumFrameInterval = CMTime(value: 1, timescale: 30)
        let stream = SCStream(filter: filter, configuration: configuration, delegate: self)
        self.stream = stream
        do {
            try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
            stream.startCapture(completionHandler: completion)
        } catch { completion(error) }
    }

    func pixels() -> FramePixels? {
        lock.lock()
        let snapshot = buffer
        lock.unlock()
        guard let snapshot = snapshot else { return nil }
        return FramePixels(buffer: snapshot, frame: frame)
    }

    func stop(completion: @escaping () -> Void) {
        guard let stream = stream else { completion(); return }
        stream.stopCapture { _ in completion() }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer,
                of outputType: SCStreamOutputType) {
        guard outputType == .screen, sampleBuffer.isValid,
              let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false)
                  as? [[SCStreamFrameInfo: Any]],
              let status = attachments.first?[.status] as? Int,
              status == SCFrameStatus.complete.rawValue,
              let image = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        lock.lock()
        buffer = image
        lock.unlock()
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) { onFailure?(error) }
}

@MainActor
private final class InputPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

@MainActor
private final class InputView: NSView {
    weak var picker: PickerController?
    private var tracking: NSTrackingArea?
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        // Keep the input surface in WindowServer hit testing while capture excludes this application.
        NSColor(calibratedWhite: 0, alpha: 0.01).setFill()
        dirtyRect.fill()
    }

    override func resetCursorRects() {
        if let cursor = picker?.cursor { addCursorRect(bounds, cursor: cursor) }
    }

    override func updateTrackingAreas() {
        if let tracking = tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: .zero, options: [.activeAlways, .inVisibleRect, .cursorUpdate, .mouseMoved],
                                  owner: self, userInfo: nil)
        tracking = area
        addTrackingArea(area)
        super.updateTrackingAreas()
    }

    override func cursorUpdate(with event: NSEvent) { picker?.cursor.set() }
    override func mouseMoved(with event: NSEvent) { picker?.cursor.set() }
    override func mouseDragged(with event: NSEvent) { picker?.cursor.set() }
    override func rightMouseDragged(with event: NSEvent) { picker?.cursor.set() }
    override func mouseDown(with event: NSEvent) { picker?.leftDown() }
    override func mouseUp(with event: NSEvent) {
        guard let window = window else { return }
        picker?.leftUp(at: window.convertPoint(toScreen: event.locationInWindow))
    }
    override func rightMouseDown(with event: NSEvent) { picker?.rightDown() }
    override func rightMouseUp(with event: NSEvent) { picker?.rightUp() }
    override func otherMouseDown(with event: NSEvent) {}
    override func otherMouseUp(with event: NSEvent) {}
    override func scrollWheel(with event: NSEvent) {}
    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53 { picker?.finish() }
    }
    override func keyUp(with event: NSEvent) {}
}

@MainActor
private final class LensView: NSView {
    var image: CGImage? { didSet { needsDisplay = true } }
    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(ovalIn: bounds).addClip()
        NSColor.black.setFill()
        bounds.fill()
        if let image = image {
            NSGraphicsContext.current?.imageInterpolation = .none
            NSImage(cgImage: image, size: NSSize(width: CGFloat(sampleSize), height: CGFloat(sampleSize)))
                .draw(in: bounds, from: .zero, operation: .sourceOver, fraction: 1,
                      respectFlipped: true, hints: nil)
        }
        NSGraphicsContext.restoreGraphicsState()
        let outline = NSBezierPath(ovalIn: bounds.insetBy(dx: 1, dy: 1))
        NSColor.red.setStroke()
        outline.lineWidth = 2
        outline.stroke()
        let dot = NSBezierPath(ovalIn: NSRect(x: bounds.midX - 3, y: bounds.midY - 3, width: 6, height: 6))
        NSColor.white.setFill()
        dot.fill()
        NSColor.red.setStroke()
        dot.lineWidth = 1
        dot.stroke()
    }
}

@MainActor
@available(macOS 12.3, *)
private final class PickerController: NSObject, NSApplicationDelegate {
    let cursor: NSCursor = {
        let image = NSImage(size: NSSize(width: 32, height: 32), flipped: true) { _ in
            let points = [NSPoint(x: 4, y: 27), NSPoint(x: 5, y: 21), NSPoint(x: 15, y: 11),
                          NSPoint(x: 13, y: 9), NSPoint(x: 15, y: 7), NSPoint(x: 17, y: 9),
                          NSPoint(x: 21, y: 5), NSPoint(x: 24, y: 5), NSPoint(x: 27, y: 8),
                          NSPoint(x: 27, y: 11), NSPoint(x: 23, y: 15), NSPoint(x: 25, y: 17),
                          NSPoint(x: 23, y: 19), NSPoint(x: 21, y: 17), NSPoint(x: 11, y: 27),
                          NSPoint(x: 4, y: 28)]
            let outline = NSBezierPath()
            outline.move(to: points[0])
            for point in points.dropFirst() { outline.line(to: point) }
            outline.close()
            NSColor.white.setFill()
            outline.fill()
            NSColor.black.setStroke()
            outline.lineWidth = 1
            outline.stroke()
            let line = NSBezierPath()
            line.move(to: NSPoint(x: 16, y: 10))
            line.line(to: NSPoint(x: 22, y: 16))
            line.stroke()
            return true
        }
        return NSCursor(image: image, hotSpot: NSPoint(x: 4, y: 28))
    }()

    private var panels: [InputPanel] = []
    private var lens: NSPanel?
    private let lensView = LensView(frame: NSRect(x: 0, y: 0, width: lensDiameter, height: lensDiameter))
    private var captures: [DisplayCapture] = []
    private var pendingStarts = 0
    private var previewTimer: Timer?
    private var timeout: Timer?
    private var signals: [DispatchSourceSignal] = []
    private var screenObserver: NSObjectProtocol?
    private var previousApp: NSRunningApplication?
    private var previousCursor: NSCursor?
    private var lockDescriptor: Int32 = -1
    private var started = Date()
    private var ready = false
    private var leftPressed = false
    private var rightPressed = false
    private var finished = false
    private var completed = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        previousApp = NSWorkspace.shared.frontmostApplication
        previousCursor = NSCursor.current
        do {
            try acquireSession()
            for number in [SIGTERM, SIGINT] {
                Darwin.signal(number, SIG_IGN)
                let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
                source.setEventHandler { [weak self] in
                    DispatchQueue.main.async { self?.finish() }
                }
                source.resume()
                signals.append(source)
            }
            // Custom desktop capture requires screen-recording permission; do not silently fall back after denial.
            if !CGPreflightScreenCaptureAccess() && !CGRequestScreenCaptureAccess() {
                throw PickerFailure("请在系统设置的屏幕录制权限中允许取色程序或启动它的 Cocos Creator，然后按系统提示重新打开应用并取色")
            }
            try createWindows()
            started = Date()
            screenObserver = NotificationCenter.default.addObserver(
                forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main
            ) { [weak self] _ in
                DispatchQueue.main.async { self?.finish(error: "显示器配置已改变，请重新取色") }
            }
            previewTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
                DispatchQueue.main.async { self?.updatePreview() }
            }
            timeout = Timer.scheduledTimer(withTimeInterval: 120, repeats: false) { [weak self] _ in
                DispatchQueue.main.async { self?.finish() }
            }
            SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { [weak self] content, error in
                DispatchQueue.main.async {
                    guard let self = self, !self.finished else { return }
                    guard let content = content, error == nil else {
                        self.finish(error: "无法访问桌面，请检查屏幕录制权限：\(error?.localizedDescription ?? "没有可用的桌面画面")")
                        return
                    }
                    self.startCaptures(content)
                }
            }
        } catch { finish(error: error.localizedDescription) }
    }

    private func acquireSession() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("com.boycelig.color-dropper.lock").path
        lockDescriptor = Darwin.open(file, O_CREAT | O_RDWR | O_CLOEXEC, S_IRUSR | S_IWUSR)
        guard lockDescriptor >= 0 else { throw PickerFailure("无法创建取色会话锁") }
        var lock = Darwin.flock()
        lock.l_type = Int16(F_WRLCK)
        lock.l_whence = Int16(SEEK_SET)
        lock.l_start = 0
        lock.l_len = 0
        guard Darwin.fcntl(lockDescriptor, F_SETLK, &lock) == 0 else {
            let busy = errno == EACCES || errno == EAGAIN
            Darwin.close(lockDescriptor)
            lockDescriptor = -1
            throw PickerFailure(busy ? "已有取色操作" : "无法锁定取色会话")
        }
    }

    private func configure(_ window: NSWindow, level: NSWindow.Level) {
        window.level = level
        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = false
        window.isReleasedWhenClosed = false
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        window.hidesOnDeactivate = false
    }

    private func createWindows() throws {
        guard !NSScreen.screens.isEmpty else { throw PickerFailure("没有可用的显示器") }
        for screen in NSScreen.screens {
            let panel = InputPanel(contentRect: screen.frame, styleMask: [.borderless], backing: .buffered, defer: false)
            configure(panel, level: NSWindow.Level(rawValue: NSWindow.Level.screenSaver.rawValue - 1))
            panel.acceptsMouseMovedEvents = true
            let view = InputView(frame: NSRect(origin: .zero, size: screen.frame.size))
            view.picker = self
            panel.contentView = view
            panel.makeFirstResponder(view)
            panels.append(panel)
            panel.orderFrontRegardless()
        }
        let lens = NSPanel(contentRect: lensBounds(at: NSEvent.mouseLocation, screen: screenAt(NSEvent.mouseLocation)),
                           styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        configure(lens, level: .screenSaver)
        lens.ignoresMouseEvents = true
        lens.contentView = lensView
        self.lens = lens
        lens.orderFrontRegardless()
        NSApp.activate(ignoringOtherApps: true)
        panels.first?.makeKey()
        cursor.set()
    }

    private func startCaptures(_ content: SCShareableContent) {
        let ownApplications = content.applications.filter { $0.processID == getpid() }
        guard !ownApplications.isEmpty else {
            finish(error: "无法排除取色器自己的窗口，请重新启动取色器")
            return
        }
        for screen in NSScreen.screens {
            guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber,
                  let display = content.displays.first(where: { $0.displayID == number.uint32Value }) else {
                finish(error: "无法捕获当前显示器，请检查屏幕录制权限")
                return
            }
            captures.append(DisplayCapture(displayID: display.displayID, frame: screen.frame, scale: screen.backingScaleFactor))
        }
        pendingStarts = captures.count
        for capture in captures {
            guard let display = content.displays.first(where: { $0.displayID == capture.displayID }) else { continue }
            let filter = SCContentFilter(display: display, excludingApplications: ownApplications, exceptingWindows: [])
            capture.onFailure = { [weak self] error in
                DispatchQueue.main.async { self?.finish(error: "桌面捕获已中断：\(error.localizedDescription)") }
            }
            capture.start(filter: filter) { [weak self] error in
                DispatchQueue.main.async {
                    guard let self = self, !self.finished else { return }
                    if let error = error {
                        self.finish(error: "无法启动桌面捕获：\(error.localizedDescription)")
                        return
                    }
                    self.pendingStarts -= 1
                    self.updatePreview()
                }
            }
        }
    }

    private func screenAt(_ point: CGPoint) -> CGRect {
        let screens = NSScreen.screens
        return screens.first(where: { $0.frame.contains(point) })?.frame
            ?? screens.first(where: { $0.frame.insetBy(dx: -0.5, dy: -0.5).contains(point) })?.frame
            ?? screens.first?.frame ?? .zero
    }

    private func lensBounds(at point: CGPoint, screen: CGRect) -> CGRect {
        var x = point.x + lensGap
        var y = point.y - lensGap - lensDiameter
        if x + lensDiameter > screen.maxX { x = point.x - lensGap - lensDiameter }
        if y < screen.minY { y = point.y + lensGap }
        x = max(screen.minX, min(x, screen.maxX - lensDiameter))
        y = max(screen.minY, min(y, screen.maxY - lensDiameter))
        return CGRect(x: x, y: y, width: lensDiameter, height: lensDiameter)
    }

    private func sample(at point: CGPoint) -> (CGImage, String)? {
        let frames = captures.compactMap { $0.pixels() }
        guard let center = frames.first(where: { $0.frame.contains(point) })
                ?? frames.first(where: { $0.frame.insetBy(dx: -0.5, dy: -0.5).contains(point) }) else { return nil }
        let x = min(center.width - 1, max(0, Int((point.x - center.frame.minX) * CGFloat(center.width) / center.frame.width)))
        let y = min(center.height - 1, max(0, Int((center.frame.maxY - point.y) * CGFloat(center.height) / center.frame.height)))
        var pixels = [UInt8](repeating: 0, count: sampleSize * sampleSize * 4)
        // Map captured pixels through each display's point coordinates, including mixed Retina scales.
        for row in 0..<sampleSize {
            for column in 0..<sampleSize {
                let location = CGPoint(
                    x: center.frame.minX + (CGFloat(x + column - sampleRadius) + 0.5) * center.frame.width / CGFloat(center.width),
                    y: center.frame.maxY - (CGFloat(y + row - sampleRadius) + 0.5) * center.frame.height / CGFloat(center.height))
                let rgb = frames.first(where: { $0.frame.contains(location) })?.rgb(at: location) ?? (0, 0, 0)
                let offset = (row * sampleSize + column) * 4
                pixels[offset] = rgb.0
                pixels[offset + 1] = rgb.1
                pixels[offset + 2] = rgb.2
                pixels[offset + 3] = 255
            }
        }
        let offset = (sampleRadius * sampleSize + sampleRadius) * 4
        let color = String(format: "#%02X%02X%02X", Int(pixels[offset]), Int(pixels[offset + 1]), Int(pixels[offset + 2]))
        guard let provider = CGDataProvider(data: Data(pixels) as CFData),
              let space = CGColorSpace(name: CGColorSpace.sRGB),
              let image = CGImage(width: sampleSize, height: sampleSize, bitsPerComponent: 8, bitsPerPixel: 32,
                                  bytesPerRow: sampleSize * 4, space: space,
                                  bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue).union(.byteOrder32Big),
                                  provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent) else { return nil }
        return (image, color)
    }

    private func updatePreview() {
        guard !finished else { return }
        let point = NSEvent.mouseLocation
        lens?.setFrame(lensBounds(at: point, screen: screenAt(point)), display: false)
        if pendingStarts == 0, let sampled = sample(at: point) {
            lensView.image = sampled.0
            ready = true
        } else if !ready && Date().timeIntervalSince(started) > 10 {
            finish(error: "等待桌面画面超时，请检查屏幕录制权限后重新取色")
        }
    }

    func leftDown() { leftPressed = ready && !finished }
    func leftUp(at point: CGPoint) {
        guard leftPressed, ready, !finished else { return }
        leftPressed = false
        guard let sampled = sample(at: point) else {
            finish(error: "尚未收到当前显示器的画面，请重新取色")
            return
        }
        finish(color: sampled.1)
    }
    func rightDown() { rightPressed = !finished }
    func rightUp() {
        guard rightPressed else { return }
        rightPressed = false
        finish()
    }

    func applicationDidResignActive(_ notification: Notification) {
        if ready { finish() }
    }

    func finish(color: String? = nil, error: String? = nil) {
        guard !finished else { return }
        finished = true
        ready = false
        previewTimer?.invalidate()
        timeout?.invalidate()
        if let screenObserver = screenObserver { NotificationCenter.default.removeObserver(screenObserver) }
        let stopped = DispatchGroup()
        for capture in captures {
            stopped.enter()
            capture.stop { stopped.leave() }
        }
        stopped.notify(queue: .main) { [self] in complete(color: color, error: error) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [self] in complete(color: color, error: error) }
    }

    private func complete(color: String?, error: String?) {
        guard !completed else { return }
        completed = true
        let wasActive = NSWorkspace.shared.frontmostApplication?.processIdentifier == getpid()
        lens?.close()
        for panel in panels { panel.close() }
        if wasActive {
            previousCursor?.set()
            previousApp?.activate(options: [.activateIgnoringOtherApps])
        }
        if lockDescriptor >= 0 { Darwin.close(lockDescriptor); lockDescriptor = -1 }
        if let error = error {
            FileHandle.standardError.write(Data((error + "\n").utf8))
        } else if let color = color {
            FileHandle.standardOutput.write(Data((color + "\n").utf8))
        }
        Darwin.exit(error == nil ? 0 : 1)
    }
}

@main
private enum DesktopPicker {
    @MainActor
    static func main() {
        if #available(macOS 12.3, *) {
            let application = NSApplication.shared
            application.setActivationPolicy(.accessory)
            let picker = PickerController()
            application.delegate = picker
            withExtendedLifetime(picker) { application.run() }
        } else {
            FileHandle.standardError.write(Data("Mac 原生取色器需要 macOS 12.3 或以上版本\n".utf8))
            Darwin.exit(1)
        }
    }
}
