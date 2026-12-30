import SwiftUI
import UIKit

struct TouchSurface: UIViewRepresentable {
    let sensitivity: CGFloat
    let send: (String, [String:Any]) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UIView {
        let surface = UIView()
        surface.isMultipleTouchEnabled = true
        let gestures = context.coordinator
        let pan = UIPanGestureRecognizer(target: gestures, action: #selector(Coordinator.pan(_:)))
        pan.maximumNumberOfTouches = 2
        surface.addGestureRecognizer(pan)
        for fingers in 1...2 {
            let tap = UITapGestureRecognizer(target: gestures, action: #selector(Coordinator.tap(_:)))
            tap.numberOfTouchesRequired = fingers
            tap.require(toFail: pan)
            surface.addGestureRecognizer(tap)
        }
        return surface
    }

    func updateUIView(_ view: UIView, context: Context) {
        context.coordinator.surface = self
    }

    final class Coordinator: NSObject {
        var surface: TouchSurface
        private var fingers = 0
        private var lastUpdate: TimeInterval = 0

        init(_ surface: TouchSurface) { self.surface = surface }

        @objc func tap(_ gesture: UITapGestureRecognizer) {
            guard gesture.state == .ended else { return }
            surface.send(gesture.numberOfTouchesRequired == 2 ? "right" : "tap", [:])
        }

        @objc func pan(_ gesture: UIPanGestureRecognizer) {
            if gesture.state == .began {
                fingers = gesture.numberOfTouches
                lastUpdate = 0
            } else if gesture.state == .changed && gesture.numberOfTouches != fingers {
                fingers = gesture.numberOfTouches
                gesture.setTranslation(.zero, in: gesture.view)
                return
            }
            guard gesture.state == .began || gesture.state == .changed || gesture.state == .ended else { return }
            let now = ProcessInfo.processInfo.systemUptime
            guard now - lastUpdate >= 0.035 || gesture.state == .ended else { return }
            let delta = gesture.translation(in: gesture.view)
            if fingers == 2 {
                guard abs(delta.y) >= 14 else { return }
                surface.send("scroll", ["y": delta.y < 0 ? -120 : 120])
            } else {
                let deltaX = Int((delta.x * surface.sensitivity).rounded())
                let deltaY = Int((delta.y * surface.sensitivity).rounded())
                guard deltaX != 0 || deltaY != 0 else { return }
                surface.send("move", ["x": max(-500,min(500,deltaX)), "y": max(-500,min(500,deltaY))])
            }
            lastUpdate = now
            gesture.setTranslation(.zero, in: gesture.view)
        }
    }
}
