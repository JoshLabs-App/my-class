#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod pack_store;

use pack_store::{now_millis, PackStoreV2, PROD_BASES, SUPPORTED_SHELL_PROTOCOL};
use std::borrow::Cow;
use std::fs;
use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::{Icon, Theme, WindowBuilder};
use wry::http::{header, Response, StatusCode};
use wry::{WebContext, WebViewBuilder};

const ICON_RGBA: &[u8] = include_bytes!("../icon-64.rgba");
const COLOR_LIGHT_BG: (u8, u8, u8, u8) = (0xFE, 0xF8, 0xE9, 0xFF);
const COLOR_DARK_BG: (u8, u8, u8, u8) = (0x16, 0x10, 0x0B, 0xFF);
const PRIMARY_WEB_URL: &str = "https://td.askbible.me/app-shell.html";
#[cfg(target_os = "windows")]
const PRIMARY_LOCAL_URL: &str = "http://tingdao-pack.app/app-shell.html";
#[cfg(not(target_os = "windows"))]
const PRIMARY_LOCAL_URL: &str = "tingdao-pack://app/app-shell.html";

#[derive(Debug)]
enum UserEvent {
    ReloadEntry,
    LoadUrl(String),
    EvalJs(String),
    SetTheme(Option<bool>),
    MaybeAutoPromote,
}

fn json_quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn build_init_js(pack: &PackStoreV2) -> String {
    let bid = json_quote(&pack.current_bundle_id());
    let ch = json_quote(&pack.channel());
    let sess = pack.read_session().map(|s| json_quote(&s)).unwrap_or_else(|| "null".into());
    format!(
        r#"(function(){{
  try {{
    var applyAttrs = function() {{
      var r = document.documentElement;
      if (!r) return;
      r.setAttribute('data-native-shell', '1');
      r.setAttribute('data-pure-web-shell', '1');
    }};
    applyAttrs();
    if (!document.documentElement) document.addEventListener('DOMContentLoaded', applyAttrs, {{ once: true }});
    localStorage.setItem('tingdao-install-dismissed-v1', String(Date.now() + 315360000000));
    localStorage.setItem('sermon-install-dismiss-v2', String(Date.now() + 315360000000));
    var liveBid = {bid};
    var liveCh = {ch};
    var initialSess = {sess};
    if (location.protocol === 'tingdao-pack:' || location.hostname.indexOf('tingdao-pack.') === 0) {{
      try {{
        var xhr = new XMLHttpRequest();
        xhr.open('GET', '/__native_bridge_state.json', false);
        xhr.send(null);
        if (xhr.status === 200 && xhr.responseText) {{
          var st = JSON.parse(xhr.responseText);
          if (st.bundleId) liveBid = st.bundleId;
          if (st.channel) liveCh = st.channel;
          initialSess = st.session || null;
        }}
      }} catch (e) {{}}
    }}
    var post = function(msg) {{ try {{ window.ipc && window.ipc.postMessage(msg); }} catch (e) {{}} }};
    window.__TINGDAO_NATIVE__ = {{
      platform: 'windows',
      hostProtocol: {proto},
      shellProtocolVersion: {proto},
      packStore: true,
      capabilities: ['packStore','session','theme','shareText','shareImage','openExternal','jsDialogs'],
      bundleId: liveBid,
      channel: liveCh,
      endpoints: {{
        audio: 'https://td-audio.askbible.me/',
        media: 'https://td-media.askbible.me/',
        api: 'https://td.askbible.me/api/'
      }},
      bootHealthy: function() {{ try {{ document.documentElement.dataset.tdBooted = '1'; }} catch (e) {{}} post('bootHealthy'); }},
      bootFailed: function(reason) {{ post('bootFailed:' + String(reason || '')); }},
      checkPackUpdate: function(manual) {{ post('checkPackUpdate:' + (manual ? '1' : '0')); }},
      getChannel: function() {{ return window.__TINGDAO_NATIVE__.channel; }},
      setChannel: function(c) {{
        var norm = c === 'preview' ? 'preview' : 'stable';
        window.__TINGDAO_NATIVE__.channel = norm;
        post('setChannel:' + norm);
      }},
      haptic: function() {{}},
      shareText: function(text) {{ post('shareText:' + String(text || '')); }},
      shareImage: function(dataUrl, filename) {{ post('shareImage:' + String(filename || 'tingdao-share.png') + '|' + String(dataUrl || '')); }},
      setTheme: function(dark, mode) {{ post('setTheme:' + (mode === 'system' ? 'system' : (dark ? '1' : '0'))); }},
      getSession: function() {{ return initialSess; }},
      setSession: function(json) {{ initialSess = json; post('setSession:' + String(json || '')); }},
      clearSession: function() {{ initialSess = null; post('clearSession'); }},
      openExternal: function(url) {{ post('openExternal:' + String(url || '')); }}
    }};
    window.addEventListener('error', function(ev) {{
      if (document.documentElement && !document.documentElement.dataset.tdBooted && !window.__TINGDAO_BOOT_HEALTHY__) {{
        post('renderCrash:' + String((ev && ev.message) || 'window_error'));
      }}
    }});
  }} catch (e) {{}}
}})();"#,
        proto = SUPPORTED_SHELL_PROTOCOL
    )
}

fn is_internal_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    if lower.ends_with(".pdf") || lower.starts_with("mailto:") || lower.starts_with("tel:") {
        return false;
    }
    lower.starts_with("tingdao-pack://")
        || lower.starts_with("http://tingdao-pack.")
        || lower == "https://td.askbible.me"
        || lower.starts_with("https://td.askbible.me/")
        || lower.starts_with("https://td.askbible.me?")
        || lower.starts_with("https://td.askbible.me#")
        || lower.starts_with("about:")
}

fn is_safe_external_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("mailto:")
        || lower.starts_with("tel:")
}

fn open_external(url: &str) {
    if !is_safe_external_url(url) {
        return;
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .creation_flags(0x08000000)
            .spawn();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = Command::new("open").arg(url).spawn();
    }
}

fn decode_base64(input: &str) -> Option<Vec<u8>> {
    let mut val = 0u32;
    let mut valb = -8i32;
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    for b in input.bytes() {
        if b.is_ascii_whitespace() || b == b'=' {
            continue;
        }
        let d = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        val = (val << 6) | (d as u32);
        valb += 6;
        if valb >= 0 {
            out.push(((val >> valb) & 0xFF) as u8);
            valb -= 8;
        }
    }
    Some(out)
}

fn save_share_image(payload: &str, fallback_dir: &std::path::Path) {
    let (raw_name, raw_data) = payload.split_once('|').unwrap_or(("tingdao-share.png", payload));
    let b64 = raw_data.split_once(',').map(|(_, s)| s).unwrap_or(raw_data);
    let Some(bytes) = decode_base64(b64) else { return };
    if bytes.is_empty() {
        return;
    }
    let clean: String = raw_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '_' })
        .collect();
    let name = if clean.trim_matches('.').is_empty() { "tingdao-share.png" } else { clean.as_str() };
    let dir = dirs::download_dir().unwrap_or_else(|| fallback_dir.to_path_buf());
    let _ = fs::create_dir_all(&dir);
    let dst = dir.join(name);
    if fs::write(&dst, bytes).is_err() {
        return;
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("explorer.exe")
            .arg(format!("/select,{}", dst.display()))
            .creation_flags(0x08000000)
            .spawn();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = Command::new("open").arg("-R").arg(&dst).spawn();
    }
}

fn map_home_to_shell(url: &str, base: &str) -> Option<String> {
    let lower = url.to_ascii_lowercase();
    let rest = if lower.starts_with("https://td.askbible.me") {
        &url["https://td.askbible.me".len()..]
    } else if lower.starts_with("http://tingdao-pack.app") {
        &url["http://tingdao-pack.app".len()..]
    } else {
        return None;
    };
    let (path_q, frag) = rest.split_once('#').map(|(a, b)| (a, Some(b))).unwrap_or((rest, None));
    let path = path_q.split('?').next().unwrap_or(path_q);
    if matches!(path, "" | "/" | "/index.html" | "/web" | "/web/") {
        return Some(match frag.filter(|s| !s.is_empty()) {
            Some(f) => format!("{base}#{f}"),
            None => base.to_string(),
        });
    }
    None
}

fn copy_clipboard(text: &str) {
    let mut cmd = if cfg!(windows) {
        #[allow(unused_mut)]
        let mut c = Command::new("powershell.exe");
        c.args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            "[Console]::InputEncoding=[System.Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())",
        ]);
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x08000000);
        }
        c
    } else {
        Command::new("pbcopy")
    };
    if let Ok(mut child) = cmd.stdin(Stdio::piped()).spawn() {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(text.as_bytes());
        }
        let _ = child.wait();
    }
}

fn arm_watchdog(pack: PackStoreV2, armed_flag: Arc<AtomicBool>, proxy: EventLoopProxy<UserEvent>) {
    if !pack.is_using_unverified_active_bundle() {
        armed_flag.store(false, Ordering::SeqCst);
        return;
    }
    armed_flag.store(true, Ordering::SeqCst);
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(6));
        if armed_flag.swap(false, Ordering::SeqCst) && pack.is_using_unverified_active_bundle() {
            pack.rollback_unhealthy("watchdog_6s_timeout");
            let _ = proxy.send_event(UserEvent::ReloadEntry);
        }
    });
}

fn spawn_pack_check(pack: PackStoreV2, manual: bool, proxy: EventLoopProxy<UserEvent>) {
    thread::spawn(move || {
        let had_local = pack.has_local_entry();
        let res_json = pack.check_for_update(manual);
        let _ = proxy.send_event(UserEvent::EvalJs(format!(
            "window.dispatchEvent(new CustomEvent('tingdao:pack-update',{{detail:{res_json}}}));"
        )));
        if !had_local && res_json.contains("\"status\":\"staged\"") {
            let _ = proxy.send_event(UserEvent::MaybeAutoPromote);
        }
    });
}

fn main() {
    let _bases = PROD_BASES;
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let win_icon = Icon::from_rgba(ICON_RGBA.to_vec(), 64, 64).ok();
    let window = WindowBuilder::new()
        .with_title("听到 · 信道是从听道来的")
        .with_window_icon(win_icon)
        .with_inner_size(LogicalSize::new(480.0, 840.0))
        .with_min_inner_size(LogicalSize::new(380.0, 620.0))
        .build(&event_loop)
        .expect("无法创建听到主窗口");

    let base_dir = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("JoshLabs")
        .join("Tingdao");
    let data_dir = base_dir.join("WebView2");
    let _ = fs::create_dir_all(&data_dir);

    let pack = PackStoreV2::new(base_dir);
    let initial_theme: Option<bool> = match fs::read_to_string(pack.store_root().join("theme.txt"))
        .ok()
        .as_deref()
        .map(str::trim)
    {
        Some("1") => Some(true),
        Some("0") => Some(false),
        _ => None,
    };
    window.set_theme(initial_theme.map(|d| if d { Theme::Dark } else { Theme::Light }));
    let eff_dark = initial_theme.unwrap_or_else(|| matches!(window.theme(), Theme::Dark));
    let init_bg = if eff_dark { COLOR_DARK_BG } else { COLOR_LIGHT_BG };
    let _ = window.set_background_color(Some(init_bg));
    let _ = pack.begin_boot_attempt();
    let watchdog_flag = Arc::new(AtomicBool::new(false));
    arm_watchdog(pack.clone(), watchdog_flag.clone(), proxy.clone());

    let entry_url = if pack.has_local_entry() { PRIMARY_LOCAL_URL } else { PRIMARY_WEB_URL };
    let init_js = build_init_js(&pack);
    let mut web_context = WebContext::new(Some(data_dir));

    let pack_proto = pack.clone();
    let pack_ipc = pack.clone();
    let pack_nav = pack.clone();
    let wd_ipc = watchdog_flag.clone();
    let wd_nav = watchdog_flag.clone();
    let proxy_ipc = proxy.clone();
    let proxy_nav = proxy.clone();
    let on_main_shell = Arc::new(AtomicBool::new(true));
    let on_main_nav = on_main_shell.clone();
    let pending_reload = Arc::new(Mutex::new(false));

    let webview = WebViewBuilder::with_web_context(&mut web_context)
        .with_custom_protocol("tingdao-pack".to_string(), move |_id, req| {
            let path = req.uri().path();
            if path == "/__native_bridge_state.json" {
                let bid = json_quote(&pack_proto.current_bundle_id());
                let ch = json_quote(&pack_proto.channel());
                let sess = pack_proto.read_session().map(|s| json_quote(&s)).unwrap_or_else(|| "null".into());
                let json = format!(r#"{{"bundleId":{bid},"channel":{ch},"session":{sess}}}"#);
                return Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
                    .header(header::CACHE_CONTROL, "no-store, no-cache")
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .body(Cow::Owned(json.into_bytes()))
                    .unwrap();
            }
            if let Some((body, mime)) = pack_proto.resolve_file(path) {
                Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, mime)
                    .header(header::CACHE_CONTROL, "no-store, no-cache")
                    .header(header::PRAGMA, "no-cache")
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .body(Cow::Owned(body))
                    .unwrap()
            } else {
                Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
                    .header(header::CACHE_CONTROL, "no-store, no-cache")
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .body(Cow::Borrowed(b"Not Found" as &[u8]))
                    .unwrap()
            }
        })
        .with_url(entry_url)
        .with_user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0 Tingdao/Windows")
        .with_initialization_script(&init_js)
        .with_background_color(init_bg)
        .with_ipc_handler(move |req| {
            let msg = req.body();
            if msg == "bootHealthy" {
                wd_ipc.store(false, Ordering::SeqCst);
                pack_ipc.mark_boot_healthy();
            } else if let Some(_crash) = msg.strip_prefix("renderCrash:") {
                if pack_ipc.record_crash_and_check_rollback(now_millis()) {
                    wd_ipc.store(false, Ordering::SeqCst);
                    let _ = proxy_ipc.send_event(UserEvent::ReloadEntry);
                }
            } else if let Some(reason) = msg.strip_prefix("bootFailed:") {
                wd_ipc.store(false, Ordering::SeqCst);
                pack_ipc.rollback_unhealthy(reason);
                let _ = proxy_ipc.send_event(UserEvent::ReloadEntry);
            } else if let Some(ch) = msg.strip_prefix("setChannel:") {
                pack_ipc.set_channel(ch);
            } else if let Some(flag) = msg.strip_prefix("checkPackUpdate:") {
                spawn_pack_check(pack_ipc.clone(), flag == "1", proxy_ipc.clone());
            } else if let Some(text) = msg.strip_prefix("shareText:") {
                copy_clipboard(text);
            } else if let Some(payload) = msg.strip_prefix("shareImage:") {
                save_share_image(payload, &pack_ipc.store_root());
            } else if let Some(json) = msg.strip_prefix("setSession:") {
                pack_ipc.write_session(json);
            } else if msg == "clearSession" {
                pack_ipc.clear_session();
            } else if let Some(url) = msg.strip_prefix("openExternal:") {
                open_external(url);
            } else if let Some(val) = msg.strip_prefix("setTheme:") {
                if val == "system" {
                    let _ = fs::remove_file(pack_ipc.store_root().join("theme.txt"));
                    let _ = proxy_ipc.send_event(UserEvent::SetTheme(None));
                } else {
                    let _ = fs::write(pack_ipc.store_root().join("theme.txt"), val);
                    let _ = proxy_ipc.send_event(UserEvent::SetTheme(Some(val == "1")));
                }
            }
        })
        .with_new_window_req_handler(|url: String| {
            open_external(&url);
            false
        })
        .with_navigation_handler(move |url: String| {
            let lower = url.to_ascii_lowercase();
            let base = if pack_nav.has_local_entry() { PRIMARY_LOCAL_URL } else { PRIMARY_WEB_URL };
            if let Some(mapped) = map_home_to_shell(&url, base) {
                on_main_nav.store(true, Ordering::SeqCst);
                let _ = proxy_nav.send_event(UserEvent::LoadUrl(mapped));
                return false;
            }
            let ok_embed = lower.starts_with("https://www.youtube-nocookie.com/embed/")
                || lower.starts_with("https://youtube-nocookie.com/embed/")
                || lower.starts_with("https://www.youtube.com/embed/")
                || lower.starts_with("https://youtube.com/embed/");
            if is_internal_url(&url) || ok_embed {
                if !ok_embed {
                    let is_main = lower.contains("/app-shell.html");
                    on_main_nav.store(is_main, Ordering::SeqCst);
                    if !is_main {
                        wd_nav.store(false, Ordering::SeqCst);
                    }
                }
                true
            } else {
                open_external(&url);
                false
            }
        })
        .build(&window)
        .expect("无法初始化 WebView，请确认系统已安装 Edge WebView2 Runtime");

    spawn_pack_check(pack.clone(), false, proxy.clone());

    let pack_loop = pack.clone();
    let wd_loop = watchdog_flag.clone();
    let proxy_loop = proxy.clone();
    let on_main_loop = on_main_shell.clone();
    let pending_loop = pending_reload.clone();

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                *control_flow = ControlFlow::Exit;
            }
            Event::WindowEvent { event: WindowEvent::Focused(false), .. } => {
                wd_loop.store(false, Ordering::SeqCst);
                let pack_bg = pack_loop.clone();
                let pending_bg = pending_loop.clone();
                let _ = webview.evaluate_script_with_callback(
                    "Boolean((window.__TINGDAO_IS_PLAYING__ && window.__TINGDAO_IS_PLAYING__()) || Array.from(document.querySelectorAll('audio,video')).some(function(m){return !m.paused && !m.ended;}))",
                    move |raw| {
                        let is_playing = raw.trim() == "true";
                        if !is_playing && pack_bg.promote_staged_if_ready().is_some() {
                            *pending_bg.lock().unwrap() = true;
                        }
                    },
                );
            }
            Event::WindowEvent { event: WindowEvent::Focused(true), .. } => {
                let need_reload = {
                    let mut p = pending_loop.lock().unwrap();
                    let v = *p;
                    *p = false;
                    v
                };
                if need_reload {
                    let _ = proxy_loop.send_event(UserEvent::ReloadEntry);
                } else if pack_loop.is_using_unverified_active_bundle() && on_main_loop.load(Ordering::SeqCst) {
                    arm_watchdog(pack_loop.clone(), wd_loop.clone(), proxy_loop.clone());
                }
            }
            Event::UserEvent(UserEvent::ReloadEntry) => {
                on_main_loop.store(true, Ordering::SeqCst);
                let _ = pack_loop.begin_boot_attempt();
                arm_watchdog(pack_loop.clone(), wd_loop.clone(), proxy_loop.clone());
                let target = if pack_loop.has_local_entry() { PRIMARY_LOCAL_URL } else { PRIMARY_WEB_URL };
                let _ = webview.load_url(target);
            }
            Event::UserEvent(UserEvent::LoadUrl(target)) => {
                on_main_loop.store(target.to_ascii_lowercase().contains("/app-shell.html"), Ordering::SeqCst);
                let _ = webview.load_url(&target);
            }
            Event::UserEvent(UserEvent::EvalJs(script)) => {
                let _ = webview.evaluate_script(&script);
            }
            Event::UserEvent(UserEvent::SetTheme(opt)) => {
                window.set_theme(opt.map(|d| if d { Theme::Dark } else { Theme::Light }));
                let eff_dark = opt.unwrap_or_else(|| matches!(window.theme(), Theme::Dark));
                let bg = if eff_dark { COLOR_DARK_BG } else { COLOR_LIGHT_BG };
                let _ = window.set_background_color(Some(bg));
                let _ = webview.set_background_color(bg);
            }
            Event::UserEvent(UserEvent::MaybeAutoPromote) => {
                let pack_ap = pack_loop.clone();
                let proxy_ap = proxy_loop.clone();
                let _ = webview.evaluate_script_with_callback(
                    "Boolean((window.__TINGDAO_IS_PLAYING__ && window.__TINGDAO_IS_PLAYING__()) || Array.from(document.querySelectorAll('audio,video')).some(function(m){return !m.paused && !m.ended;}))",
                    move |raw| {
                        let is_playing = raw.trim() == "true";
                        if !is_playing && pack_ap.promote_staged_if_ready().is_some() {
                            let _ = proxy_ap.send_event(UserEvent::ReloadEntry);
                        }
                    },
                );
            }
            _ => {
                let _ = now_millis();
            }
        }
    });
}
