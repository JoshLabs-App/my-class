use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

pub const SUPPORTED_SHELL_PROTOCOL: u32 = 1;
pub const PROD_BASES: [&str; 3] = [
    "https://td.askbible.me/v2/app-pack/",
    "https://td-media.askbible.me/v2/app-pack/",
    "https://pub-50301db842e946c68ba1a93f46a1fbe7.r2.dev/v2/app-pack/",
];
pub const CORE_SHELL_FILES: [&str; 7] = [
    "app-shell.html",
    "index.html",
    "app.js",
    "styles.css",
    "install.js",
    "base-path.js",
    "api-static/shell-tabs.json",
];

pub fn mime_for_path(rel: &str) -> (&'static str, bool) {
    let ext = rel.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "html" => ("text/html; charset=utf-8", true),
        "js" | "mjs" => ("text/javascript; charset=utf-8", true),
        "css" => ("text/css; charset=utf-8", true),
        "json" => ("application/json; charset=utf-8", true),
        "webmanifest" => ("application/manifest+json; charset=utf-8", true),
        "svg" => ("image/svg+xml; charset=utf-8", true),
        "txt" => ("text/plain; charset=utf-8", true),
        "png" => ("image/png", false),
        "webp" => ("image/webp", false),
        "jpg" | "jpeg" => ("image/jpeg", false),
        "ico" => ("image/x-icon", false),
        "ttf" => ("font/ttf", false),
        "woff2" => ("font/woff2", false),
        "m4a" => ("audio/mp4", false),
        "mp3" => ("audio/mpeg", false),
        _ => ("application/octet-stream", false),
    }
}

pub fn is_valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn is_safe_rel_path(rel: &str) -> bool {
    if rel.is_empty() || rel.starts_with('/') || rel.contains('\\') || rel.contains('\0') {
        return false;
    }
    let p = Path::new(rel);
    for c in p.components() {
        if matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)) {
            return false;
        }
    }
    true
}

pub fn sanitize_deep_link_route(raw: &str) -> Option<String> {
    let t = raw.trim();
    if t.is_empty() || t.contains('\\') || t.bytes().any(|b| b < 0x20 || b == 0x7F) {
        return None;
    }
    if t.starts_with("#/") || (t.starts_with('/') && !t.starts_with("//")) {
        Some(t.to_string())
    } else {
        None
    }
}

pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1);
            d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        let next = [a, b, c, d, e, f, g, hh];
        for i in 0..8 {
            h[i] = h[i].wrapping_add(next[i]);
        }
    }
    let mut out = String::with_capacity(64);
    for word in h {
        out.push_str(&format!("{word:08x}"));
    }
    out
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ManifestFileEntry {
    pub path: String,
    pub size: usize,
    pub sha256: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedManifest {
    pub schema_version: u32,
    pub shell_protocol: u32,
    pub bundle_id: String,
    pub object_prefix: String,
    pub files: Vec<ManifestFileEntry>,
}

fn json_find_u64(src: &str, key: &str) -> Option<u64> {
    let needle = format!("\"{key}\"");
    let pos = src.find(&needle)?;
    let rest = &src[pos + needle.len()..];
    let colon = rest.find(':')?;
    let after = rest[colon + 1..].trim_start();
    let end = after.find(|c: char| !c.is_ascii_digit()).unwrap_or(after.len());
    after[..end].parse::<u64>().ok()
}

fn json_find_str(src: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\"");
    let pos = src.find(&needle)?;
    let rest = &src[pos + needle.len()..];
    let colon = rest.find(':')?;
    let after = rest[colon + 1..].trim_start();
    if !after.starts_with('"') {
        return None;
    }
    let bytes = after.as_bytes();
    let mut i = 1;
    let mut out = String::new();
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' && i + 1 < bytes.len() {
            out.push(bytes[i + 1] as char);
            i += 2;
            continue;
        }
        if b == b'"' {
            return Some(out);
        }
        out.push(b as char);
        i += 1;
    }
    None
}

pub fn parse_manifest(raw: &str) -> Option<ParsedManifest> {
    let schema_version = json_find_u64(raw, "schemaVersion")? as u32;
    let shell_protocol = json_find_u64(raw, "shellProtocolVersion")
        .or_else(|| json_find_u64(raw, "hostProtocol"))
        .unwrap_or(1) as u32;
    let bundle_id = json_find_str(raw, "bundleId")?;
    if schema_version != 1 || !is_valid_id(&bundle_id) {
        return None;
    }
    let object_prefix = json_find_str(raw, "objectPrefix").unwrap_or_default();
    let files_pos = raw.find("\"files\"")?;
    let arr_start = raw[files_pos..].find('[')? + files_pos;
    let mut depth = 0usize;
    let mut arr_end = None;
    let bytes = raw.as_bytes();
    let mut in_str = false;
    let mut idx = arr_start;
    while idx < bytes.len() {
        let ch = bytes[idx];
        if in_str {
            if ch == b'\\' {
                idx += 2;
                continue;
            }
            if ch == b'"' {
                in_str = false;
            }
        } else if ch == b'"' {
            in_str = true;
        } else if ch == b'[' {
            depth += 1;
        } else if ch == b']' {
            depth -= 1;
            if depth == 0 {
                arr_end = Some(idx);
                break;
            }
        }
        idx += 1;
    }
    let arr_slice = &raw[arr_start + 1..arr_end?];
    let mut files = Vec::new();
    let mut cur = 0usize;
    while let Some(o_start) = arr_slice[cur..].find('{') {
        let abs_s = cur + o_start;
        let Some(o_end_rel) = arr_slice[abs_s..].find('}') else { break };
        let obj = &arr_slice[abs_s..=abs_s + o_end_rel];
        let (Some(path), Some(size), Some(sha)) = (
            json_find_str(obj, "path"),
            json_find_u64(obj, "size"),
            json_find_str(obj, "sha256"),
        ) else { return None; };
        if !is_safe_rel_path(&path) { return None; }
        files.push(ManifestFileEntry {
            path,
            size: size as usize,
            sha256: sha.to_ascii_lowercase(),
        });
        cur = abs_s + o_end_rel + 1;
    }
    if files.is_empty() {
        return None;
    }
    Some(ParsedManifest { schema_version, shell_protocol, bundle_id, object_prefix, files })
}

struct PackInner {
    store_root: PathBuf,
    bundles_root: PathBuf,
    staging_dir: PathBuf,
    channel: String,
    active_bundle_id: Option<String>,
    previous_bundle_id: Option<String>,
    pending_bundle_id: Option<String>,
    active_verified: bool,
    boot_attempts: u32,
    quarantined: HashSet<String>,
    crash_timestamps_ms: Vec<u128>,
}

#[derive(Clone)]
pub struct PackStoreV2 {
    inner: Arc<Mutex<PackInner>>,
}

impl PackStoreV2 {
    pub fn new(base_dir: PathBuf) -> Self {
        let store_root = base_dir.join("PackStoreV2");
        let bundles_root = store_root.join("bundles");
        let staging_dir = store_root.join("staging");
        let _ = fs::create_dir_all(&bundles_root);

        let channel = fs::read_to_string(store_root.join("channel.txt"))
            .map(|s| if s.trim() == "preview" { "preview".to_string() } else { "stable".to_string() })
            .unwrap_or_else(|_| "stable".to_string());
        let quarantined: HashSet<String> = fs::read_to_string(store_root.join("quarantine.txt"))
            .map(|s| s.lines().map(|l| l.trim().to_string()).filter(|l| is_valid_id(l)).collect())
            .unwrap_or_default();

        let active_bundle_id = fs::read_to_string(store_root.join("active-id.txt"))
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|id| is_valid_id(id) && has_valid_entry(&bundles_root.join(id)));
        let previous_bundle_id = fs::read_to_string(store_root.join("previous-id.txt"))
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|id| is_valid_id(id) && has_valid_entry(&bundles_root.join(id)));
        let active_verified = fs::read_to_string(store_root.join("verified-id.txt"))
            .ok()
            .map(|s| Some(s.trim().to_string()) == active_bundle_id)
            .unwrap_or(active_bundle_id.is_none());
        let boot_attempts = fs::read_to_string(store_root.join("boot-attempts.txt"))
            .ok()
            .and_then(|s| s.trim().parse::<u32>().ok())
            .unwrap_or(0);
        let pending_bundle_id = fs::read_to_string(store_root.join("staging-id.txt"))
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|id| is_valid_id(id) && has_valid_entry(&staging_dir));

        let store = Self {
            inner: Arc::new(Mutex::new(PackInner {
                store_root,
                bundles_root,
                staging_dir,
                channel,
                active_bundle_id,
                previous_bundle_id,
                pending_bundle_id,
                active_verified,
                boot_attempts,
                quarantined,
                crash_timestamps_ms: Vec::new(),
            })),
        };
        store.promote_staged_if_ready();
        store
    }

    pub fn store_root(&self) -> PathBuf {
        self.inner.lock().unwrap().store_root.clone()
    }

    pub fn current_bundle_id(&self) -> String {
        self.inner.lock().unwrap().active_bundle_id.clone().unwrap_or_else(|| "win-edge".to_string())
    }

    pub fn channel(&self) -> String {
        self.inner.lock().unwrap().channel.clone()
    }

    pub fn is_using_unverified_active_bundle(&self) -> bool {
        let g = self.inner.lock().unwrap();
        g.active_bundle_id.is_some() && !g.active_verified
    }

    pub fn has_local_entry(&self) -> bool {
        self.resolve_file("app-shell.html").is_some()
    }

    pub fn set_channel(&self, raw: &str) -> String {
        let norm = if raw.trim().eq_ignore_ascii_case("preview") { "preview" } else { "stable" }.to_string();
        let mut g = self.inner.lock().unwrap();
        g.channel = norm.clone();
        let _ = fs::write(g.store_root.join("channel.txt"), &norm);
        norm
    }

    pub fn begin_boot_attempt(&self) -> bool {
        let mut g = self.inner.lock().unwrap();
        if g.active_bundle_id.is_none() || g.active_verified {
            return false;
        }
        if g.boot_attempts + 1 > 2 {
            rollback_locked(&mut g, "max_boot_attempts");
            return true;
        }
        g.boot_attempts += 1;
        let _ = fs::write(g.store_root.join("boot-attempts.txt"), g.boot_attempts.to_string());
        false
    }

    pub fn mark_boot_healthy(&self) {
        let mut g = self.inner.lock().unwrap();
        if let Some(active) = g.active_bundle_id.clone() {
            g.active_verified = true;
            g.boot_attempts = 0;
            let _ = fs::write(g.store_root.join("verified-id.txt"), active);
            let _ = fs::write(g.store_root.join("boot-attempts.txt"), "0");
        }
    }

    pub fn rollback_unhealthy(&self, reason: &str) {
        let mut g = self.inner.lock().unwrap();
        rollback_locked(&mut g, reason);
    }

    pub fn record_crash_and_check_rollback(&self, now_ms: u128) -> bool {
        let mut g = self.inner.lock().unwrap();
        g.crash_timestamps_ms.retain(|ts| now_ms.saturating_sub(*ts) <= 30_000);
        g.crash_timestamps_ms.push(now_ms);
        if g.crash_timestamps_ms.len() >= 2 && g.active_bundle_id.is_some() {
            g.crash_timestamps_ms.clear();
            rollback_locked(&mut g, "crash_loop_30s");
            return true;
        }
        false
    }

    pub fn promote_staged_if_ready(&self) -> Option<String> {
        let mut g = self.inner.lock().unwrap();
        let target_id = g.pending_bundle_id.clone()?;
        if !is_valid_id(&target_id) || g.quarantined.contains(&target_id) || !has_valid_entry(&g.staging_dir) {
            trash_dir_async(&g.store_root, &g.staging_dir);
            let _ = fs::remove_file(g.store_root.join("staging-id.txt"));
            g.pending_bundle_id = None;
            return None;
        }
        let target_dir = g.bundles_root.join(&target_id);
        let backup_dir = if target_dir.exists() {
            let b = g.store_root.join(format!(".backup-{}", now_millis()));
            if fs::rename(&target_dir, &b).is_ok() { Some(b) } else { trash_dir_async(&g.store_root, &target_dir); None }
        } else {
            None
        };
        if fs::rename(&g.staging_dir, &target_dir).is_err() {
            if let Some(b) = backup_dir {
                let _ = fs::rename(&b, &target_dir);
            }
            return None;
        }
        if let Some(b) = backup_dir {
            trash_dir_async(&g.store_root, &b);
        }
        let _ = fs::remove_file(g.store_root.join("staging-id.txt"));
        g.pending_bundle_id = None;
        g.previous_bundle_id = g.active_bundle_id.clone();
        g.active_bundle_id = Some(target_id.clone());
        g.active_verified = false;
        g.boot_attempts = 0;

        persist_active_ids(&g);
        prune_unused_locked(&g);
        Some(target_id)
    }

    pub fn resolve_file(&self, raw_path: &str) -> Option<(Vec<u8>, &'static str)> {
        let mut rel = raw_path.split('?').next().unwrap_or(raw_path).trim_start_matches('/').to_string();
        if rel.is_empty() || rel == "index.html" || rel == "web" || rel == "web/" || rel == "web/index.html" || rel == "web/app-shell.html" {
            rel = "app-shell.html".to_string();
        }
        if rel.ends_with('/') {
            rel.push_str("index.html");
        }
        if !is_safe_rel_path(&rel) {
            return None;
        }
        let (act, prev) = {
            let g = self.inner.lock().unwrap();
            (g.active_bundle_id.clone(), g.previous_bundle_id.clone())
        };
        let act_dir = act.as_ref().map(|id| self.inner.lock().unwrap().bundles_root.join(id));
        let prev_dir = prev.as_ref().map(|id| self.inner.lock().unwrap().bundles_root.join(id));
        let is_core = CORE_SHELL_FILES.contains(&rel.as_str());

        if let Some(ref d) = act_dir {
            if let Ok(bytes) = fs::read(d.join(&rel)) {
                return Some((bytes, mime_for_path(&rel).0));
            }
            if is_core {
                if rel == "app-shell.html" {
                    if let Ok(bytes) = fs::read(d.join("index.html")) {
                        return Some((bytes, mime_for_path("index.html").0));
                    }
                }
                return None;
            }
        }
        if !is_core {
            if let Some(ref pd) = prev_dir {
                if let Ok(bytes) = fs::read(pd.join(&rel)) {
                    return Some((bytes, mime_for_path(&rel).0));
                }
            }
        }
        if !rel.contains('.') {
            let html_cand = format!("{rel}.html");
            for dir_opt in [&act_dir, &prev_dir] {
                if let Some(ref d) = dir_opt {
                    if let Ok(bytes) = fs::read(d.join(&html_cand)) {
                        return Some((bytes, mime_for_path(&html_cand).0));
                    }
                }
            }
            let sub = format!("{rel}/index.html");
            for dir_opt in [&act_dir, &prev_dir] {
                if let Some(ref d) = dir_opt {
                    if let Ok(bytes) = fs::read(d.join(&sub)) {
                        return Some((bytes, mime_for_path(&sub).0));
                    }
                }
            }
        }
        None
    }

    pub fn check_for_update(&self, _manual: bool) -> String {
        static CHECKING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        struct CheckGuard;
        impl Drop for CheckGuard { fn drop(&mut self) { CHECKING.store(false, std::sync::atomic::Ordering::Release); } }
        if CHECKING.swap(true, std::sync::atomic::Ordering::AcqRel) {
            return r#"{"type":"update","channel":"pack","status":"busy"}"#.to_string();
        }
        let _guard = CheckGuard;
        let (channel, cur_id, pending_id, has_staging, quarantined, act_dir, prev_dir, store_root, bundles_root) = {
            let g = self.inner.lock().unwrap();
            (
                g.channel.clone(),
                g.active_bundle_id.clone(),
                g.pending_bundle_id.clone(),
                has_valid_entry(&g.staging_dir),
                g.quarantined.clone(),
                g.active_bundle_id.as_ref().map(|id| g.bundles_root.join(id)),
                g.previous_bundle_id.as_ref().map(|id| g.bundles_root.join(id)),
                g.store_root.clone(),
                g.bundles_root.clone(),
            )
        };
        let manifest_name = if channel == "preview" { "pack-manifest-preview.json" } else { "pack-manifest.json" };
        let mut chosen_base = None;
        let mut manifest_bytes = None;
        for base in PROD_BASES {
            let url = format!("{base}{manifest_name}?t={}", now_millis());
            if let Some(bytes) = http_get(&url) {
                chosen_base = Some(base);
                manifest_bytes = Some(bytes);
                break;
            }
        }
        let (Some(base), Some(m_bytes)) = (chosen_base, manifest_bytes) else {
            return r#"{"type":"update","channel":"pack","status":"error","message":"network"}"#.to_string();
        };
        let Ok(m_str) = std::str::from_utf8(&m_bytes) else {
            return r#"{"type":"update","channel":"pack","status":"error","message":"utf8"}"#.to_string();
        };
        let Some(manifest) = parse_manifest(m_str) else {
            return r#"{"type":"update","channel":"pack","status":"error","message":"invalid_manifest"}"#.to_string();
        };
        if manifest.shell_protocol > SUPPORTED_SHELL_PROTOCOL {
            return format!(
                r#"{{"type":"update","channel":"pack","status":"latest","bundleId":"{}","hostUpgradeNeeded":true}}"#,
                cur_id.as_deref().unwrap_or("win-edge")
            );
        }
        if quarantined.contains(&manifest.bundle_id) {
            return r#"{"type":"update","channel":"pack","status":"latest"}"#.to_string();
        }
        if Some(&manifest.bundle_id) == cur_id.as_ref() {
            return format!(r#"{{"type":"update","channel":"pack","status":"latest","bundleId":"{}"}}"#, manifest.bundle_id);
        }
        if Some(&manifest.bundle_id) == pending_id.as_ref() && has_staging {
            return format!(r#"{{"type":"update","channel":"pack","status":"staged","bundleId":"{}"}}"#, manifest.bundle_id);
        }

        let tmp = store_root.join(format!("tmp-{}", now_millis()));
        if fs::create_dir_all(&tmp).is_err() {
            return r#"{"type":"update","channel":"pack","status":"error","message":"mkdir"}"#.to_string();
        }
        let prefix = manifest.object_prefix.trim_matches('/');
        let obj_prefix = if prefix.is_empty() { String::new() } else { format!("{prefix}/") };
        for entry in &manifest.files {
            let dest = tmp.join(&entry.path);
            if let Some(parent) = dest.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if let Some(reused) = try_reuse(&entry.path, entry.size, &entry.sha256, act_dir.as_deref(), prev_dir.as_deref()) {
                let _ = fs::write(&dest, reused);
                continue;
            }
            let short = &entry.sha256[..8.min(entry.sha256.len())];
            let mut ok = None;
            for cand in std::iter::once(base).chain(PROD_BASES.into_iter().filter(|b| *b != base)) {
                let url = format!("{cand}{obj_prefix}{}?v={short}", entry.path);
                if let Some(bytes) = http_get(&url) {
                    if bytes.len() == entry.size && sha256_hex(&bytes) == entry.sha256 {
                        ok = Some(bytes);
                        break;
                    }
                }
            }
            let Some(valid) = ok else {
                let _ = fs::remove_dir_all(&tmp);
                return r#"{"type":"update","channel":"pack","status":"error","message":"verify"}"#.to_string();
            };
            let _ = fs::write(&dest, valid);
        }
        if !has_valid_entry(&tmp) {
            let _ = fs::remove_dir_all(&tmp);
            return r#"{"type":"update","channel":"pack","status":"error","message":"missing_entry"}"#.to_string();
        }
        let _ = fs::write(tmp.join("pack-manifest.json"), &m_bytes);

        let mut g = self.inner.lock().unwrap();
        trash_dir_async(&g.store_root, &g.staging_dir);
        if fs::rename(&tmp, &g.staging_dir).is_err() {
            let _ = fs::remove_dir_all(&tmp);
            return r#"{"type":"update","channel":"pack","status":"error","message":"stage_rename"}"#.to_string();
        }
        let _ = fs::write(g.store_root.join("staging-id.txt"), &manifest.bundle_id);
        g.pending_bundle_id = Some(manifest.bundle_id.clone());
        let _ = bundles_root;
        format!(r#"{{"type":"update","channel":"pack","status":"staged","bundleId":"{}"}}"#, manifest.bundle_id)
    }

    pub fn read_session(&self) -> Option<String> {
        let g = self.inner.lock().unwrap();
        fs::read_to_string(g.store_root.join("session.json")).ok().filter(|s| !s.is_empty())
    }

    pub fn write_session(&self, raw: &str) {
        let g = self.inner.lock().unwrap();
        let _ = fs::write(g.store_root.join("session.json"), raw);
    }

    pub fn clear_session(&self) {
        let g = self.inner.lock().unwrap();
        let _ = fs::remove_file(g.store_root.join("session.json"));
    }
}

fn rollback_locked(g: &mut PackInner, reason: &str) {
    if let Some(bad) = g.active_bundle_id.take() {
        g.quarantined.insert(bad);
        let list: Vec<String> = g.quarantined.iter().cloned().collect();
        let _ = fs::write(g.store_root.join("quarantine.txt"), list.join("\n"));
    }
    let _ = fs::write(g.store_root.join("last-rollback.txt"), reason);
    let prev = g.previous_bundle_id.take();
    if let Some(p) = prev.filter(|id| !g.quarantined.contains(id) && has_valid_entry(&g.bundles_root.join(id))) {
        g.active_bundle_id = Some(p.clone());
        g.active_verified = true;
        g.boot_attempts = 0;
        let _ = fs::write(g.store_root.join("verified-id.txt"), &p);
    } else {
        g.active_verified = true;
        g.boot_attempts = 0;
    }
    persist_active_ids(g);
    prune_unused_locked(g);
}

fn persist_active_ids(g: &PackInner) {
    if let Some(ref id) = g.active_bundle_id {
        let _ = fs::write(g.store_root.join("active-id.txt"), id);
    } else {
        let _ = fs::remove_file(g.store_root.join("active-id.txt"));
    }
    if let Some(ref p) = g.previous_bundle_id {
        let _ = fs::write(g.store_root.join("previous-id.txt"), p);
    } else {
        let _ = fs::remove_file(g.store_root.join("previous-id.txt"));
    }
    let _ = fs::write(g.store_root.join("boot-attempts.txt"), g.boot_attempts.to_string());
}

fn prune_unused_locked(g: &PackInner) {
    let Ok(entries) = fs::read_dir(&g.bundles_root) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let keep = g.active_bundle_id.as_deref() == Some(name.as_str())
            || g.previous_bundle_id.as_deref() == Some(name.as_str());
        if !keep {
            trash_dir_async(&g.store_root, &entry.path());
        }
    }
}

static TRASH_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn trash_dir_async(store_root: &Path, dir: &Path) {
    if !dir.exists() {
        return;
    }
    let seq = TRASH_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let trash = store_root.join(format!(".trash-{}-{}", now_millis(), seq));
    let target = if fs::rename(dir, &trash).is_ok() { trash } else { dir.to_path_buf() };
    thread::spawn(move || {
        let _ = fs::remove_dir_all(target);
    });
}

fn has_valid_entry(dir: &Path) -> bool {
    (dir.join("app-shell.html").is_file() || dir.join("index.html").is_file()) && dir.join("app.js").is_file()
}

fn try_reuse(rel: &str, size: usize, sha: &str, act: Option<&Path>, prev: Option<&Path>) -> Option<Vec<u8>> {
    for dir in [act, prev].into_iter().flatten() {
        if let Ok(bytes) = fs::read(dir.join(rel)) {
            if bytes.len() == size && sha256_hex(&bytes) == sha {
                return Some(bytes);
            }
        }
    }
    None
}

fn http_get(url: &str) -> Option<Vec<u8>> {
    let mut cmd = Command::new(if cfg!(windows) { "curl.exe" } else { "curl" });
    cmd.args(["-fsSL", "--max-time", "15", "-H", "Cache-Control: no-cache", url]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let out = cmd.output().ok()?;
    if out.status.success() { Some(out.stdout) } else { None }
}

pub fn now_millis() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_vector_matches() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn deep_link_and_path_safety() {
        assert_eq!(sanitize_deep_link_route("/52/1"), Some("/52/1".into()));
        assert_eq!(sanitize_deep_link_route("#/books"), Some("#/books".into()));
        assert_eq!(sanitize_deep_link_route("//evil.com"), None);
        assert_eq!(sanitize_deep_link_route(r"\bad"), None);
        assert!(!is_safe_rel_path("../a"));
        assert!(!is_safe_rel_path(r"a\b"));
    }

    #[test]
    fn core_files_do_not_fallback_to_previous() {
        let base = std::env::temp_dir().join(format!("td_win_test_{}", now_millis()));
        let store = PackStoreV2::new(base.clone());
        {
            let g = store.inner.lock().unwrap();
            let b1 = g.bundles_root.join("b1");
            let b2 = g.bundles_root.join("b2");
            let _ = fs::create_dir_all(&b1);
            let _ = fs::create_dir_all(&b2);
            let _ = fs::write(b1.join("app-shell.html"), "b1");
            let _ = fs::write(b1.join("app.js"), "b1");
            let _ = fs::write(b1.join("install.js"), "old-install");
            let _ = fs::write(b2.join("app-shell.html"), "b2");
            let _ = fs::write(b2.join("app.js"), "b2");
        }
        {
            let mut g = store.inner.lock().unwrap();
            g.active_bundle_id = Some("b2".into());
            g.previous_bundle_id = Some("b1".into());
        }
        assert!(store.resolve_file("install.js").is_none());
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn watchdog_attempts_and_rollback_quarantine() {
        let base = std::env::temp_dir().join(format!("td_win_rb_{}", now_millis()));
        let store = PackStoreV2::new(base.clone());
        {
            let g = store.inner.lock().unwrap();
            let b2 = g.bundles_root.join("b2_bad");
            let _ = fs::create_dir_all(&b2);
            let _ = fs::write(b2.join("app-shell.html"), "bad");
            let _ = fs::write(b2.join("app.js"), "bad");
        }
        {
            let mut g = store.inner.lock().unwrap();
            g.active_bundle_id = Some("b2_bad".into());
            g.active_verified = false;
        }
        assert!(!store.begin_boot_attempt());
        assert!(!store.begin_boot_attempt());
        assert!(store.begin_boot_attempt());
        assert!(store.inner.lock().unwrap().quarantined.contains("b2_bad"));
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn html_extensionless_and_web_entry_resolve() {
        let base = std::env::temp_dir().join(format!("td_win_ext_{}", now_millis()));
        let store = PackStoreV2::new(base.clone());
        {
            let g = store.inner.lock().unwrap();
            let b1 = g.bundles_root.join("b1");
            let _ = fs::create_dir_all(b1.join("legal"));
            let _ = fs::write(b1.join("app-shell.html"), "shell");
            let _ = fs::write(b1.join("app.js"), "js");
            let _ = fs::write(b1.join("about.html"), "about-page");
            let _ = fs::write(b1.join("legal/privacy.html"), "privacy-page");
        }
        {
            let mut g = store.inner.lock().unwrap();
            g.active_bundle_id = Some("b1".into());
        }
        assert_eq!(store.resolve_file("/about").unwrap().0, b"about-page");
        assert_eq!(store.resolve_file("/legal/privacy").unwrap().0, b"privacy-page");
        assert_eq!(store.resolve_file("/web/").unwrap().0, b"shell");
        let _ = fs::remove_dir_all(base);
    }
}
