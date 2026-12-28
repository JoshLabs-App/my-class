// 用途：听到（Tingdao）iOS A1 零业务 UI 不死壳入口（0 业务 SwiftUI 界面，全屏挂载同源 AppPackWebView）

import SwiftUI

@main
struct TingdaoApp: App {
    @StateObject private var shell = AppPackShellController.shared
    @Environment(\.scenePhase) private var phase
    @Environment(\.colorScheme) private var systemScheme

    private var effectiveDark: Bool {
        shell.preferredDark ?? (systemScheme == .dark)
    }

    var body: some Scene {
        WindowGroup {
            AppPackWebView(controller: shell)
                .ignoresSafeArea()
                .background(effectiveDark ? ShellColors.darkSwiftUI : ShellColors.lightSwiftUI)
                .preferredColorScheme(shell.preferredDark.map { $0 ? .dark : .light })
                .onOpenURL { url in
                    shell.handleDeepLink(url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL {
                        shell.handleDeepLink(url)
                    }
                }
                .onChange(of: phase) { _, newPhase in
                    shell.handleScenePhase(newPhase)
                }
        }
    }
}
