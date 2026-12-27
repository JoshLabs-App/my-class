import XCTest
import TingdaoPackStore
@testable import Tingdao

@MainActor
final class ShellSmokeTests: XCTestCase {
    func testShellConstantsAndProtocol() {
        XCTAssertEqual(PackStore.supportedShellProtocol, 1)
        XCTAssertEqual(AppPackShellController.entryURL.absoluteString, "tingdao-pack://app/app-shell.html")
        XCTAssertEqual(PackStore.sanitizeDeepLinkRoute("/52/1"), "/52/1")
        XCTAssertNil(PackStore.sanitizeDeepLinkRoute("//evil.com"))
    }
}
