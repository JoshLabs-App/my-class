import XCTest

final class BackgroundPlaybackTests: XCTestCase {
    /// 正常页面起播线上音频，切到桌面两分钟再回来核对真实进度。
    /// 模拟器后台验证不等于物理 iPhone 锁屏 / Wi-Fi 省电验证。
    @MainActor func testStreamingContinuesForTwoMinutesInBackground() throws {
        let app = XCUIApplication()
        app.launch()
        let start = app.buttons["▶︎ 从第 1 课开始"]
        let resume = app.buttons["hero-resume-button"]
        let legacyResume = app.buttons["▶︎ 继续播放"]
        XCTAssertTrue(start.waitForExistence(timeout: 15) || resume.waitForExistence(timeout: 5) || legacyResume.waitForExistence(timeout: 2))
        if start.exists { start.tap() } else if resume.exists { resume.tap() } else { legacyResume.tap() }
        let progress = app.staticTexts["mini-player-progress"]
        XCTAssertTrue(progress.waitForExistence(timeout: 30))
        func seconds(_ label: String) -> Double {
            let parts = label.components(separatedBy: " / ")[0].split(separator: ":")
            return parts.reduce(0) { $0 * 60 + (Double($1) ?? 0) }
        }
        let playing = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            progress.exists && seconds(progress.label) > 4
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [playing], timeout: 30), .completed)
        #if targetEnvironment(simulator)
        let backgroundSeconds: Double = 120
        #else
        let backgroundSeconds: Double = 300
        #endif
        let before = seconds(progress.label)
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
        let wait = expectation(description: "后台持续播放 \(backgroundSeconds) 秒")
        DispatchQueue.main.asyncAfter(deadline: .now() + backgroundSeconds) { wait.fulfill() }
        waitForExpectations(timeout: backgroundSeconds + 5)
        app.activate()
        XCTAssertTrue(progress.waitForExistence(timeout: 10))
        let after = seconds(progress.label)
        XCTAssertGreaterThan(after - before, backgroundSeconds - 10, "后台播放进度应持续前进：\(before) → \(after)")
        let evidence = XCTAttachment(string: "background seconds=\(backgroundSeconds); position before=\(before), after=\(after)")
        evidence.lifetime = .keepAlways
        add(evidence)
        app.terminate()
    }
}
