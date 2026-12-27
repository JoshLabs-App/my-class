// 用途：听到（Tingdao）Android 终极不死壳宿主（PackStore 0ms 离线秒开 + 6 秒看门狗熔断 + 切后台安全热切 + 通用安全深链 + 无感更新）
package app.joshlabs.tingdao

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.File
import kotlin.math.max

class MainActivity : ComponentActivity() {
    companion object {
        private const val ORIGIN_HOST = "td.askbible.me"
        private const val ENTRY_URL = "https://td.askbible.me/app-shell.html"
        private const val COLOR_LIGHT_BG = "#FEF8E9"
        private const val COLOR_DARK_BG = "#16100B"
        private const val AUTH_PREFS = "tingdao_auth_session"
        private const val KEY_SESSION_JSON = "session_v1"
        private val INTERNAL_HOSTS = setOf("td.askbible.me")
        private val STATIC_SUBSITE_PREFIXES = listOf("/MEN-LIFE", "/MEN-PORTRAITS", "/MEN", "/JOHN", "/WOMEN-V2", "/WOMEN-V4", "/WOMEN", "/METHODOLOGY", "/strong-home", "/about", "/legal")
    }

    private lateinit var packStore: PackStore
    private lateinit var assetLoader: WebViewAssetLoader
    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private val mainHandler = Handler(Looper.getMainLooper())
    private var watchdogRunnable: Runnable? = null
    private var docStartScriptHandler: ScriptHandler? = null
    private var isDarkTheme = false
    private var userDarkOverride: Boolean? = null
    private var pendingReloadOnStart = false
    private var pendingMediaAction: String? = null
    private var pendingDeepLinkUri: Uri? = null
    private var isWebBootReady = false
    private var lastRequestedUrl: String = ENTRY_URL

    private fun isMainShellUrl(url: String?): Boolean = url != null && url.startsWith(ENTRY_URL)

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        val systemDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        isDarkTheme = systemDark
        val initColor = Color.parseColor(if (systemDark) COLOR_DARK_BG else COLOR_LIGHT_BG)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { systemDark },
            navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { systemDark },
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        window.decorView.setBackgroundColor(initColor)

        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }

        packStore = PackStore(applicationContext).apply {
            onSwapped = { newId ->
                if (::webView.isInitialized) {
                    refreshDocumentStartBridge()
                    val q = JSONObject.quote(newId)
                    webView.evaluateJavascript("if(window.__TINGDAO_NATIVE__){window.__TINGDAO_NATIVE__.bundleId=$q;}", null)
                }
            }
        }
        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(ORIGIN_HOST)
            .addPathHandler("/", packStore)
            .build()

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(initColor)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
        attachFreshWebView(initColor)
        applySystemChromeTheme(systemDark)
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { v, insets ->
            val safe = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
            v.setPadding(safe.left, safe.top, safe.right, max(safe.bottom, ime.bottom))
            if (::webView.isInitialized) {
                webView.evaluateJavascript(
                    "if(document.documentElement)document.documentElement.classList.toggle('ime-open',${imeVisible});",
                    null,
                )
            }
            WindowInsetsCompat.CONSUMED
        }

        PlaybackService.setActionListener { action, seekTime ->
            mainHandler.post {
                if (!::webView.isInitialized) return@post
                val qAct = JSONObject.quote(action)
                val seekField = seekTime?.let { ",seekTime:$it" }.orEmpty()
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('tingdao:media-action',{detail:{action:$qAct$seekField}}));",
                    null,
                )
            }
        }

        setContentView(rootContainer)
        ViewCompat.requestApplyInsets(rootContainer)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (::webView.isInitialized && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        pendingMediaAction = intent?.getStringExtra("tingdao_media_action")?.takeIf { it.isNotBlank() }
        loadFreshEntry(resolveEntryUrl(intent))
        triggerSilentPackCheck(manual = false)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun attachFreshWebView(bgColor: Int) {
        if (::webView.isInitialized) {
            rootContainer.removeView(webView)
            runCatching { webView.destroy() }
        }
        webView = WebView(this).apply {
            setBackgroundColor(bgColor)
            overScrollMode = WebView.OVER_SCROLL_NEVER
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_NO_CACHE
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                userAgentString = "$userAgentString Tingdao/Android"
            }
            addJavascriptInterface(NativeBridge(), "TingdaoAndroid")
            refreshDocumentStartBridge(this)
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? {
                    val uri = request.url ?: return null
                    if (request.method.equals("GET", ignoreCase = true) && uri.host == ORIGIN_HOST) {
                        val p = uri.path ?: "/"
                        if (!p.startsWith("/api/") && p != "/mcp" && !p.startsWith("/mcp/")) {
                            assetLoader.shouldInterceptRequest(uri)?.let { return it }
                        }
                    }
                    return super.shouldInterceptRequest(view, request)
                }

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url ?: return false
                    val scheme = uri.scheme?.lowercase().orEmpty()
                    if (!request.isForMainFrame) {
                        val subHost = uri.host?.lowercase().orEmpty()
                        val okSub = scheme == "about" ||
                            subHost in INTERNAL_HOSTS ||
                            subHost == "youtube-nocookie.com" || subHost.endsWith(".youtube-nocookie.com") ||
                            subHost == "youtube.com" || subHost.endsWith(".youtube.com")
                        return !okSub
                    }
                    if (scheme == "tingdao") {
                        dispatchDeepLink(uri)
                        return true
                    }
                    if (scheme == "mailto" || scheme == "tel" || scheme == "askbible") {
                        openExternal(uri)
                        return true
                    }
                    val host = uri.host?.lowercase().orEmpty()
                    if (host.isNotEmpty() && host !in INTERNAL_HOSTS) {
                        openExternal(uri)
                        return true
                    }
                    if ((uri.path ?: "").endsWith(".pdf", ignoreCase = true)) {
                        openExternal(uri)
                        return true
                    }
                    val reqPath = uri.path ?: ""
                    if (host == ORIGIN_HOST && (reqPath == "/web" || reqPath == "/web/" || reqPath == "/" || reqPath == "/index.html")) {
                        val frag = uri.encodedFragment?.takeIf { it.isNotBlank() }?.let { "#$it" }.orEmpty()
                        loadFreshEntry("$ENTRY_URL$frag", countBootAttempt = false)
                        return true
                    }
                    return false
                }

                override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    if (!url.isNullOrBlank()) {
                        lastRequestedUrl = url
                        if (!isMainShellUrl(url)) {
                            isWebBootReady = false
                            disarmBootWatchdog()
                        }
                    }
                    injectNativeBridge(view)
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    super.onPageFinished(view, url)
                    injectNativeBridge(view)
                    pendingMediaAction?.let { act ->
                        pendingMediaAction = null
                        val qAct = JSONObject.quote(act)
                        view.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('tingdao:media-action',{detail:{action:$qAct}}));",
                            null,
                        )
                    }
                }

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    isWebBootReady = false
                    disarmBootWatchdog()
                    packStore.recordRenderCrash()
                    val bg = Color.parseColor(if (isDarkTheme) COLOR_DARK_BG else COLOR_LIGHT_BG)
                    attachFreshWebView(bg)
                    loadFreshEntry(ENTRY_URL)
                    return true
                }
            }
        }
        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
    }

    private fun refreshDocumentStartBridge(target: WebView = webView) {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            runCatching {
                docStartScriptHandler?.remove()
                docStartScriptHandler = WebViewCompat.addDocumentStartJavaScript(
                    target,
                    buildBridgeInitScript(),
                    setOf("https://$ORIGIN_HOST"),
                )
            }
        }
    }

    private fun loadFreshEntry(url: String, countBootAttempt: Boolean = true) {
        isWebBootReady = false
        lastRequestedUrl = url
        val isMainShell = isMainShellUrl(url)
        if (countBootAttempt && isMainShell) packStore.beginBootAttempt()
        if (isMainShell) armBootWatchdog() else disarmBootWatchdog()
        refreshDocumentStartBridge()
        webView.clearCache(true)
        webView.loadUrl(url)
    }

    private fun armBootWatchdog() {
        disarmBootWatchdog()
        if (!packStore.isUsingUnverifiedActiveBundle) return
        val r = Runnable {
            packStore.rollbackUnhealthyActiveBundle("watchdog_6s_timeout")
            loadFreshEntry(ENTRY_URL)
        }
        watchdogRunnable = r
        mainHandler.postDelayed(r, 6_000L)
    }

    private fun disarmBootWatchdog() {
        watchdogRunnable?.let { mainHandler.removeCallbacks(it) }
        watchdogRunnable = null
    }

    override fun onStart() {
        super.onStart()
        val curUrl = if (::webView.isInitialized) webView.url ?: lastRequestedUrl else lastRequestedUrl
        if (pendingReloadOnStart) {
            pendingReloadOnStart = false
            val pendingUri = pendingDeepLinkUri
            pendingDeepLinkUri = null
            val nextUrl = if (pendingUri != null) resolveEntryUrl(Intent().setData(pendingUri)) else ENTRY_URL
            loadFreshEntry(nextUrl)
        } else if (packStore.isUsingUnverifiedActiveBundle && isMainShellUrl(curUrl)) {
            armBootWatchdog()
        }
    }

    override fun onStop() {
        super.onStop()
        disarmBootWatchdog()
        if (!::webView.isInitialized) return
        val playCheckJs = "Boolean((window.__TINGDAO_IS_PLAYING__ && window.__TINGDAO_IS_PLAYING__()) || Array.from(document.querySelectorAll('audio,video')).some(function(m){return !m.paused && !m.ended;}))"
        webView.evaluateJavascript(playCheckJs) { raw ->
            val isPlaying = raw == "true"
            if (!isPlaying && packStore.promoteStagedIfReady() != null) {
                pendingReloadOnStart = true
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val mediaAct = intent.getStringExtra("tingdao_media_action")
        if (!mediaAct.isNullOrBlank() && ::webView.isInitialized) {
            val qAct = JSONObject.quote(mediaAct)
            webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('tingdao:media-action',{detail:{action:$qAct}}));", null)
        }
        dispatchDeepLink(intent.data ?: intent.getStringExtra("tingdao_deep_url")?.let { runCatching { Uri.parse(it) }.getOrNull() })
    }

    private fun dispatchDeepLink(uri: Uri?) {
        if (uri == null || !::webView.isInitialized) return
        if (pendingReloadOnStart) {
            pendingDeepLinkUri = uri
            return
        }
        if (!isMainShellUrl(webView.url ?: lastRequestedUrl)) {
            loadFreshEntry(resolveEntryUrl(Intent().setData(uri)), countBootAttempt = false)
            return
        }
        if (!isWebBootReady) {
            pendingDeepLinkUri = uri
            return
        }
        val safeRoute = extractSafeRoute(uri) ?: return
        val q = JSONObject.quote(safeRoute)
        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('tingdao:navigate',{detail:{route:$q}}));", null)
    }

    private fun extractSafeRoute(uri: Uri): String? {
        val scheme = uri.scheme?.lowercase().orEmpty()
        if (scheme == "tingdao") {
            val r = uri.getQueryParameter("route")
            if (!r.isNullOrBlank()) return PackStoreRules.sanitizeDeepLinkRoute(r)
            val l = uri.getQueryParameter("l")
            if (!l.isNullOrBlank()) return "#/lesson/${Uri.encode(l)}"
            val b = uri.getQueryParameter("b")
            if (!b.isNullOrBlank()) return "#/book/${Uri.encode(b)}"
            return null
        }
        val path = uri.encodedPath ?: "/"
        val q = uri.encodedQuery?.takeIf { it.isNotBlank() }?.let { "?$it" }.orEmpty()
        val f = uri.encodedFragment?.takeIf { it.isNotBlank() }?.let { "#$it" }.orEmpty()
        return PackStoreRules.sanitizeDeepLinkRoute("$path$q$f")
    }

    private fun resolveEntryUrl(intent: Intent?): String {
        val rawExtra = intent?.getStringExtra("tingdao_deep_url")?.takeIf { it.isNotBlank() }
        val uri = intent?.data ?: rawExtra?.let { runCatching { Uri.parse(it) }.getOrNull() } ?: return ENTRY_URL
        val route = extractSafeRoute(uri) ?: return ENTRY_URL
        if (route == "/" || route == "/web" || route == "/web/" || route == "/app-shell.html" || route == "/index.html") {
            return ENTRY_URL
        }
        if (route.startsWith("#/")) return "$ENTRY_URL$route"
        if (STATIC_SUBSITE_PREFIXES.any { route.startsWith(it, ignoreCase = true) }) {
            return "https://$ORIGIN_HOST$route"
        }
        return "$ENTRY_URL?route=${Uri.encode(route)}"
    }

    override fun onResume() {
        super.onResume()
        triggerSilentPackCheck(manual = false)
        // 自愈：若壳在后台错过了系统深浅色切换（状态卡在深/浅），回前台时按当前系统配置校正
        if (userDarkOverride == null && isDarkTheme != systemDarkNow()) {
            applySystemChromeTheme(systemDarkNow())
        }
        pushSystemDarkToWeb()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (userDarkOverride != null) return
        val systemDark = (newConfig.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        applySystemChromeTheme(systemDark)
        pushSystemDarkToWeb()
    }

    override fun onDestroy() {
        PlaybackService.setActionListener(null)
        super.onDestroy()
    }

    private fun systemDarkNow(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    /// Android WebView 不透传系统深色（prefers-color-scheme 跟随 App 主题而非系统），
    /// 把真实系统状态注入桥接脚本，并在切换时派发 tingdao:system-theme 让网页重新套主题
    private fun pushSystemDarkToWeb() {
        if (!::webView.isInitialized) return
        val dark = systemDarkNow()
        val lit = if (dark) "true" else "false"
        webView.evaluateJavascript(
            "try{if(window.__TINGDAO_NATIVE__)window.__TINGDAO_NATIVE__.systemDark=$lit;}catch(e){}" +
                "window.dispatchEvent(new CustomEvent('tingdao:system-theme',{detail:{dark:$lit}}));",
            null,
        )
    }

    private fun applySystemChromeTheme(dark: Boolean) {
        isDarkTheme = dark
        val bg = Color.parseColor(if (dark) COLOR_DARK_BG else COLOR_LIGHT_BG)
        window.decorView.setBackgroundColor(bg)
        rootContainer.setBackgroundColor(bg)
        if (::webView.isInitialized) webView.setBackgroundColor(bg)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    private fun buildBridgeInitScript(): String {
        val bid = JSONObject.quote(packStore.currentBundleId)
        val ch = JSONObject.quote(packStore.getChannel())
        val sess = getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).getString(KEY_SESSION_JSON, null)
        val sessLit = if (sess.isNullOrEmpty()) "null" else JSONObject.quote(sess)
        return """
        (function(){
          try {
            var applyAttrs = function() {
              var r = document.documentElement;
              if (!r) return;
              r.setAttribute('data-native-shell', '1');
              r.setAttribute('data-pure-web-shell', '1');
            };
            applyAttrs();
            if (!document.documentElement) document.addEventListener('DOMContentLoaded', applyAttrs, { once: true });
            localStorage.setItem('tingdao-install-dismissed-v1', String(Date.now() + 315360000000));
            localStorage.setItem('sermon-install-dismiss-v2', String(Date.now() + 315360000000));
            window.__TINGDAO_NATIVE__ = {
              platform: 'android',
              hostProtocol: ${PackStore.SUPPORTED_HOST_PROTOCOL},
              shellProtocolVersion: ${PackStore.SUPPORTED_SHELL_PROTOCOL},
              packStore: true,
              systemDark: ${systemDarkNow()},
              capabilities: ['packStore','session','haptic','theme','shareText','shareImage','openExternal','mediaControl','jsDialogs'],
              bundleId: $bid,
              channel: $ch,
              endpoints: {
                audio: 'https://td-audio.askbible.me/',
                media: 'https://td-media.askbible.me/',
                api: 'https://td.askbible.me/api/'
              },
              bootHealthy: function() { try { window.TingdaoAndroid.bootHealthy(); } catch (e) {} },
              bootFailed: function(reason) { try { window.TingdaoAndroid.bootFailed(String(reason || '')); } catch (e) {} },
              checkPackUpdate: function(manual) { try { window.TingdaoAndroid.checkPackUpdate(!!manual); } catch (e) {} },
              getChannel: function() { try { return window.TingdaoAndroid.getChannel(); } catch (e) { return 'stable'; } },
              setChannel: function(c) { try { window.TingdaoAndroid.setChannel(String(c || 'stable')); } catch (e) {} },
              haptic: function(kind) { try { window.TingdaoAndroid.haptic(kind || 'light'); } catch (e) {} },
              shareText: function(text) { try { window.TingdaoAndroid.shareText(String(text || '')); } catch (e) {} },
              shareImage: function(dataUrl, filename) {
                try { window.TingdaoAndroid.shareImage(String(dataUrl || ''), String(filename || 'tingdao-share.png')); } catch (e) {}
              },
              syncMediaState: function(json) {
                try { window.TingdaoAndroid.syncMediaState(typeof json === 'string' ? json : JSON.stringify(json || {})); } catch (e) {}
              },
              setTheme: function(dark, mode) { try { if (window.TingdaoAndroid.setThemeMode) window.TingdaoAndroid.setThemeMode(String(mode || (dark ? 'dark' : 'light'))); else window.TingdaoAndroid.setTheme(!!dark); } catch (e) {} },
              getSession: function() { try { return window.TingdaoAndroid.getSession(); } catch (e) { return $sessLit; } },
              setSession: function(json) { try { window.TingdaoAndroid.setSession(String(json || '')); } catch (e) {} },
              clearSession: function() { try { window.TingdaoAndroid.clearSession(); } catch (e) {} }
            };
          } catch (e) {}
        })();
        """.trimIndent()
    }

    private fun injectNativeBridge(view: WebView) {
        view.evaluateJavascript(buildBridgeInitScript(), null)
    }

    private fun triggerSilentPackCheck(manual: Boolean) {
        val cb: (JSONObject) -> Unit = { res ->
            val st = res.optString("status")
            if (manual && st != "staged") {
                UpdateChecker.check(this@MainActivity, manual = true)
            }
            if (manual || st == "staged" || st == "applied") {
                val payload = res.toString()
                if (::webView.isInitialized) {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('tingdao:pack-update', { detail: $payload }));",
                        null,
                    )
                }
            }
        }
        if (manual) packStore.check(manual = true, onResult = cb)
        else packStore.maybeCheck(onResult = cb)
    }

    private fun openExternal(uri: Uri) {
        val scheme = uri.scheme?.lowercase().orEmpty()
        if (scheme !in setOf("http", "https", "mailto", "tel", "askbible")) return
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
    }

    inner class NativeBridge {
        @JavascriptInterface
        fun bootHealthy() {
            runOnUiThread {
                disarmBootWatchdog()
                packStore.markBootHealthy()
                isWebBootReady = true
                pendingDeepLinkUri?.let { uri ->
                    pendingDeepLinkUri = null
                    dispatchDeepLink(uri)
                }
            }
        }

        @JavascriptInterface
        fun bootFailed(reason: String?) {
            runOnUiThread {
                disarmBootWatchdog()
                packStore.rollbackUnhealthyActiveBundle(reason ?: "js_boot_failed")
                loadFreshEntry(ENTRY_URL)
            }
        }

        @JavascriptInterface
        fun checkPackUpdate(manual: Boolean) {
            runOnUiThread { triggerSilentPackCheck(manual) }
        }

        @JavascriptInterface
        fun getChannel(): String = packStore.getChannel()

        @JavascriptInterface
        fun setChannel(channel: String?) {
            packStore.setChannel(channel ?: "stable")
            runOnUiThread { if (::webView.isInitialized) refreshDocumentStartBridge() }
        }

        @JavascriptInterface
        fun haptic(kind: String?) {
            runOnUiThread {
                val code = if (kind == "heavy") HapticFeedbackConstants.LONG_PRESS else HapticFeedbackConstants.KEYBOARD_TAP
                webView.performHapticFeedback(code)
            }
        }

        @JavascriptInterface
        fun getBundleId(): String = packStore.currentBundleId

        @JavascriptInterface
        fun shareText(text: String?) {
            if (text.isNullOrBlank()) return
            runOnUiThread {
                val intent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, text)
                }
                startActivity(Intent.createChooser(intent, "分享讲道"))
            }
        }

        @JavascriptInterface
        fun shareImage(dataUrl: String?, filename: String?) {
            if (dataUrl.isNullOrBlank()) return
            val b64 = dataUrl.substringAfter(',', dataUrl)
            val bytes = runCatching { Base64.decode(b64, Base64.DEFAULT) }.getOrNull() ?: return
            val safeName = (filename ?: "tingdao-share.png").replace(Regex("[^A-Za-z0-9._-]"), "_")
                .let { if (it.endsWith(".png", ignoreCase = true)) it else "$it.png" }
            val dir = File(cacheDir, "share").apply { mkdirs() }
            dir.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 3600_000L }?.forEach { it.delete() }
            val outFile = File(dir, safeName)
            runCatching { outFile.writeBytes(bytes) }.onFailure { return }
            runOnUiThread {
                val uri = runCatching {
                    FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", outFile)
                }.getOrNull() ?: return@runOnUiThread
                val intent = Intent(Intent.ACTION_SEND).apply {
                    type = "image/png"
                    putExtra(Intent.EXTRA_STREAM, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                startActivity(Intent.createChooser(intent, "保存或分享图片"))
            }
        }

        @JavascriptInterface
        fun syncMediaState(json: String?) {
            if (json.isNullOrBlank()) return
            val obj = runCatching { JSONObject(json) }.getOrNull() ?: return
            val playing = obj.optBoolean("playing", false)
            val title = obj.optString("title", "听到")
            val artist = obj.optString("artist", "圣经讲道")
            val posMs = (obj.optDouble("position", 0.0) * 1000.0).toLong()
            val durMs = (obj.optDouble("duration", 0.0) * 1000.0).toLong()
            val rate = obj.optDouble("rate", 1.0).toFloat()
            PlaybackService.syncState(applicationContext, playing, title, artist, posMs, durMs, rate)
        }

        @JavascriptInterface
        fun setTheme(dark: Boolean) {
            runOnUiThread {
                userDarkOverride = dark
                applySystemChromeTheme(dark)
            }
        }

        @JavascriptInterface
        fun setThemeMode(mode: String?) {
            runOnUiThread {
                when (mode) {
                    "system" -> {
                        userDarkOverride = null
                        val sysDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
                        applySystemChromeTheme(sysDark)
                    }
                    "dark" -> {
                        userDarkOverride = true
                        applySystemChromeTheme(true)
                    }
                    else -> {
                        userDarkOverride = false
                        applySystemChromeTheme(false)
                    }
                }
            }
        }

        @JavascriptInterface
        fun getSession(): String? =
            getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).getString(KEY_SESSION_JSON, null)

        @JavascriptInterface
        fun setSession(json: String?) {
            if (json.isNullOrBlank()) return
            getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).edit().putString(KEY_SESSION_JSON, json).apply()
            runOnUiThread { if (::webView.isInitialized) refreshDocumentStartBridge() }
        }

        @JavascriptInterface
        fun clearSession() {
            getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).edit().remove(KEY_SESSION_JSON).apply()
            runOnUiThread { if (::webView.isInitialized) refreshDocumentStartBridge() }
        }
    }
}
